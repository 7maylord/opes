import { createHash } from 'node:crypto';

export type AccountingProvider = 'ODOO' | 'ERPNEXT' | 'QUICKBOOKS' | 'XERO';
export type AccountingRecordType =
  'VENDOR' | 'PURCHASE_ORDER' | 'PURCHASE_RECEIPT' | 'VENDOR_BILL';

export type AccountingProviderCredentials =
  | OdooCredentials
  | ErpNextCredentials
  | QuickBooksCredentials
  | XeroCredentials;

export interface AccountingProviderConfig {
  provider: AccountingProvider;
  baseUrl: string;
  databaseName: string | null;
  credentials: AccountingProviderCredentials;
}

export interface OdooCredentials {
  apiKey: string;
}

export interface ErpNextCredentials {
  apiKey: string;
  apiSecret: string;
}

interface OAuthCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  accessToken?: string;
  accessTokenExpiresAt?: string;
}

export interface QuickBooksCredentials extends OAuthCredentials {
  realmId: string;
}

export interface XeroCredentials extends OAuthCredentials {
  tenantId: string;
}

export const QUICKBOOKS_BASE_URL = 'https://quickbooks.api.intuit.com';
export const QUICKBOOKS_SANDBOX_BASE_URL =
  'https://sandbox-quickbooks.api.intuit.com';
export const XERO_BASE_URL = 'https://api.xero.com';

export interface ImportedAccountingRecord {
  recordType: AccountingRecordType;
  externalId: string;
  providerUpdatedAt: string | null;
  normalizedData: Record<string, unknown>;
  rawData: Record<string, unknown>;
}

type Request = typeof fetch;

const ODOO_MODELS: ReadonlyArray<{
  recordType: AccountingRecordType;
  model: string;
  fields: string[];
  domain: unknown[];
}> = [
  {
    recordType: 'VENDOR',
    model: 'res.partner',
    fields: ['id', 'write_date', 'name', 'active', 'supplier_rank'],
    domain: [['supplier_rank', '>', 0]],
  },
  {
    recordType: 'PURCHASE_ORDER',
    model: 'purchase.order',
    fields: [
      'id',
      'write_date',
      'name',
      'state',
      'partner_id',
      'currency_id',
      'amount_total',
      'date_order',
      'order_line',
    ],
    domain: [],
  },
  {
    recordType: 'PURCHASE_RECEIPT',
    model: 'stock.picking',
    fields: [
      'id',
      'write_date',
      'name',
      'state',
      'partner_id',
      'origin',
      'scheduled_date',
      'date_done',
      'move_ids',
    ],
    domain: [['picking_type_code', '=', 'incoming']],
  },
  {
    recordType: 'VENDOR_BILL',
    model: 'account.move',
    fields: [
      'id',
      'write_date',
      'name',
      'state',
      'partner_id',
      'currency_id',
      'amount_total',
      'amount_residual',
      'invoice_date',
      'invoice_date_due',
      'invoice_origin',
      'payment_state',
      'invoice_line_ids',
    ],
    domain: [['move_type', '=', 'in_invoice']],
  },
];

const ERPNEXT_DOCTYPES: ReadonlyArray<{
  recordType: AccountingRecordType;
  doctype: string;
  fields: string[];
}> = [
  {
    recordType: 'VENDOR',
    doctype: 'Supplier',
    fields: ['name', 'modified', 'supplier_name', 'disabled'],
  },
  {
    recordType: 'PURCHASE_ORDER',
    doctype: 'Purchase Order',
    fields: [
      'name',
      'modified',
      'supplier',
      'status',
      'currency',
      'grand_total',
      'transaction_date',
    ],
  },
  {
    recordType: 'PURCHASE_RECEIPT',
    doctype: 'Purchase Receipt',
    fields: [
      'name',
      'modified',
      'supplier',
      'status',
      'currency',
      'grand_total',
      'posting_date',
    ],
  },
  {
    recordType: 'VENDOR_BILL',
    doctype: 'Purchase Invoice',
    fields: [
      'name',
      'modified',
      'supplier',
      'status',
      'currency',
      'grand_total',
      'outstanding_amount',
      'posting_date',
      'due_date',
      'bill_no',
    ],
  },
];

const QUICKBOOKS_ENTITIES: ReadonlyArray<{
  recordType: AccountingRecordType;
  entity: string;
}> = [
  { recordType: 'VENDOR', entity: 'Vendor' },
  { recordType: 'PURCHASE_ORDER', entity: 'PurchaseOrder' },
  { recordType: 'VENDOR_BILL', entity: 'Bill' },
];

const XERO_ENTITIES: ReadonlyArray<{
  recordType: AccountingRecordType;
  path: string;
  responseKey: string;
  where?: string;
}> = [
  { recordType: 'VENDOR', path: 'Contacts', responseKey: 'Contacts' },
  {
    recordType: 'PURCHASE_ORDER',
    path: 'PurchaseOrders',
    responseKey: 'PurchaseOrders',
  },
  { recordType: 'PURCHASE_RECEIPT', path: 'Receipts', responseKey: 'Receipts' },
  {
    recordType: 'VENDOR_BILL',
    path: 'Invoices',
    responseKey: 'Invoices',
    where: 'Type=="ACCPAY"',
  },
];

export async function fetchAccountingRecords(
  config: AccountingProviderConfig,
  cursor: Date | null,
  request: Request = fetch,
): Promise<ImportedAccountingRecord[]> {
  if (config.provider === 'ODOO') return fetchOdoo(config, cursor, request);
  if (config.provider === 'ERPNEXT')
    return fetchErpNext(config, cursor, request);
  if (config.provider === 'QUICKBOOKS')
    return fetchQuickBooks(config, cursor, request);
  return fetchXero(config, cursor, request);
}

export async function writeSettlementNote(
  config: AccountingProviderConfig,
  externalBillId: string,
  note: string,
  request: Request = fetch,
): Promise<string> {
  if (config.provider === 'ODOO') {
    if (!/^\d+$/.test(externalBillId))
      throw new Error('Odoo bill id must be numeric');
    const result = await jsonRequest(
      request,
      `${config.baseUrl}/json/2/account.move/message_post`,
      {
        method: 'POST',
        headers: odooHeaders(config),
        body: JSON.stringify({ ids: [Number(externalBillId)], body: note }),
      },
    );
    return scalarReference((result as { id?: unknown }).id, externalBillId);
  }

  if (config.provider === 'ERPNEXT') {
    const result = await jsonRequest(
      request,
      `${config.baseUrl}/api/resource/Comment`,
      {
        method: 'POST',
        headers: erpNextHeaders(config),
        body: JSON.stringify({
          comment_type: 'Comment',
          reference_doctype: 'Purchase Invoice',
          reference_name: externalBillId,
          content: note,
        }),
      },
    );
    const data = (result as { data?: { name?: unknown } }).data;
    return scalarReference(data?.name, externalBillId);
  }

  if (config.provider === 'QUICKBOOKS')
    return writeQuickBooksSettlementNote(config, externalBillId, note, request);
  return writeXeroSettlementNote(config, externalBillId, note, request);
}

export async function refreshAccountingCredentials(
  config: AccountingProviderConfig,
  request: Request = fetch,
): Promise<{ config: AccountingProviderConfig; refreshed: boolean }> {
  if (config.provider !== 'QUICKBOOKS' && config.provider !== 'XERO')
    return { config, refreshed: false };

  const credentials = config.credentials as
    QuickBooksCredentials | XeroCredentials;
  if (credentials.accessToken && credentials.accessTokenExpiresAt) {
    const expiresAt = Date.parse(credentials.accessTokenExpiresAt);
    if (Number.isFinite(expiresAt) && expiresAt > Date.now() + 60_000)
      return { config, refreshed: false };
  }

  const tokenUrl =
    config.provider === 'QUICKBOOKS'
      ? 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer'
      : 'https://identity.xero.com/connect/token';
  const basic = Buffer.from(
    `${credentials.clientId}:${credentials.clientSecret}`,
  ).toString('base64');
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: credentials.refreshToken,
  });
  const token = await jsonRequest(request, tokenUrl, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
  const response = requireObject(token, 'OAuth token response');
  const accessToken = requireTextValue(
    response.access_token,
    'OAuth access token',
  );
  const expiresIn = Number(response.expires_in);
  if (!Number.isFinite(expiresIn) || expiresIn <= 0)
    throw new Error('OAuth access token expiry is invalid');
  const refreshToken =
    typeof response.refresh_token === 'string' && response.refresh_token.trim()
      ? response.refresh_token
      : credentials.refreshToken;

  return {
    config: {
      ...config,
      credentials: {
        ...credentials,
        accessToken,
        accessTokenExpiresAt: new Date(
          Date.now() + expiresIn * 1000,
        ).toISOString(),
        refreshToken,
      },
    },
    refreshed: true,
  };
}

async function fetchOdoo(
  config: AccountingProviderConfig,
  cursor: Date | null,
  request: Request,
): Promise<ImportedAccountingRecord[]> {
  const records: ImportedAccountingRecord[] = [];
  for (const definition of ODOO_MODELS) {
    for (let offset = 0; offset < 10_000; offset += 100) {
      const domain = [...definition.domain];
      if (cursor) domain.push(['write_date', '>=', toOdooDate(cursor)]);
      const page = await jsonRequest(
        request,
        `${config.baseUrl}/json/2/${definition.model}/search_read`,
        {
          method: 'POST',
          headers: odooHeaders(config),
          body: JSON.stringify({
            domain,
            fields: definition.fields,
            limit: 100,
            offset,
            order: 'write_date,id',
          }),
        },
      );
      if (!Array.isArray(page))
        throw new Error(`Odoo ${definition.model} returned invalid data`);
      for (const raw of page) {
        const object = requireObject(raw, `Odoo ${definition.model} record`);
        records.push(normalizeOdoo(definition.recordType, object));
      }
      if (page.length < 100) break;
      if (offset === 9_900)
        throw new Error(`Odoo ${definition.model} exceeded sync limit`);
    }
  }
  return records;
}

async function fetchErpNext(
  config: AccountingProviderConfig,
  cursor: Date | null,
  request: Request,
): Promise<ImportedAccountingRecord[]> {
  const records: ImportedAccountingRecord[] = [];
  for (const definition of ERPNEXT_DOCTYPES) {
    for (let offset = 0; offset < 10_000; offset += 100) {
      const params = new URLSearchParams({
        fields: JSON.stringify(definition.fields),
        order_by: 'modified asc',
        limit_start: String(offset),
        limit_page_length: '100',
      });
      if (cursor)
        params.set(
          'filters',
          JSON.stringify([['modified', '>=', cursor.toISOString()]]),
        );
      const response = await jsonRequest(
        request,
        `${config.baseUrl}/api/resource/${encodeURIComponent(definition.doctype)}?${params}`,
        { method: 'GET', headers: erpNextHeaders(config) },
      );
      const page = (response as { data?: unknown }).data;
      if (!Array.isArray(page))
        throw new Error(`ERPNext ${definition.doctype} returned invalid data`);
      for (const raw of page) {
        const object = requireObject(
          raw,
          `ERPNext ${definition.doctype} record`,
        );
        records.push(normalizeErpNext(definition.recordType, object));
      }
      if (page.length < 100) break;
      if (offset === 9_900)
        throw new Error(`ERPNext ${definition.doctype} exceeded sync limit`);
    }
  }
  return records;
}

async function fetchQuickBooks(
  config: AccountingProviderConfig,
  cursor: Date | null,
  request: Request,
): Promise<ImportedAccountingRecord[]> {
  const credentials = config.credentials as QuickBooksCredentials;
  const records: ImportedAccountingRecord[] = [];
  for (const definition of QUICKBOOKS_ENTITIES) {
    for (let offset = 0; offset < 10_000; offset += 100) {
      const where = cursor
        ? ` where MetaData.LastUpdatedTime >= '${quickBooksDate(cursor)}'`
        : '';
      const query = `select * from ${definition.entity}${where} orderby MetaData.LastUpdatedTime asc startposition ${offset + 1} maxresults 100`;
      const params = new URLSearchParams({ query, minorversion: '75' });
      const response = await jsonRequest(
        request,
        `${config.baseUrl}/v3/company/${encodeURIComponent(credentials.realmId)}/query?${params}`,
        { method: 'GET', headers: quickBooksHeaders(config) },
      );
      const object = requireObject(response, 'QuickBooks query response');
      const queryResponse = requireObject(
        object.QueryResponse,
        'QuickBooks QueryResponse',
      );
      const page = queryResponse[definition.entity] ?? [];
      if (!Array.isArray(page))
        throw new Error(
          `QuickBooks ${definition.entity} returned invalid data`,
        );
      for (const raw of page) {
        records.push(
          normalizeQuickBooks(
            definition.recordType,
            requireObject(raw, `QuickBooks ${definition.entity} record`),
          ),
        );
      }
      if (page.length < 100) break;
      if (offset === 9_900)
        throw new Error(`QuickBooks ${definition.entity} exceeded sync limit`);
    }
  }
  return records;
}

async function fetchXero(
  config: AccountingProviderConfig,
  cursor: Date | null,
  request: Request,
): Promise<ImportedAccountingRecord[]> {
  const records: ImportedAccountingRecord[] = [];
  for (const definition of XERO_ENTITIES) {
    for (let pageNumber = 1; pageNumber <= 100; pageNumber += 1) {
      const params = new URLSearchParams({
        page: String(pageNumber),
        pageSize: '100',
      });
      if (definition.where) params.set('where', definition.where);
      const headers = xeroHeaders(config);
      if (cursor) headers['If-Modified-Since'] = cursor.toUTCString();
      const response = await jsonRequest(
        request,
        `${config.baseUrl}/api.xro/2.0/${definition.path}?${params}`,
        { method: 'GET', headers },
      );
      if (response === null) break;
      const object = requireObject(response, `Xero ${definition.path}`);
      const page = object[definition.responseKey];
      if (!Array.isArray(page))
        throw new Error(`Xero ${definition.path} returned invalid data`);
      for (const raw of page) {
        const record = requireObject(raw, `Xero ${definition.path} record`);
        if (definition.recordType === 'VENDOR' && record.IsSupplier !== true)
          continue;
        records.push(normalizeXero(definition.recordType, record));
      }
      if (page.length < 100) break;
      if (pageNumber === 100)
        throw new Error(`Xero ${definition.path} exceeded sync limit`);
    }
  }
  return records;
}

function normalizeQuickBooks(
  recordType: AccountingRecordType,
  raw: Record<string, unknown>,
): ImportedAccountingRecord {
  const metadata = optionalObject(raw.MetaData);
  const paymentStatus =
    recordType === 'VENDOR_BILL'
      ? Number(raw.Balance ?? raw.TotalAmt ?? 0) > 0
        ? 'UNPAID'
        : 'PAID'
      : undefined;
  return {
    recordType,
    externalId: requireIdentifier(raw.Id),
    providerUpdatedAt: optionalDate(metadata?.LastUpdatedTime),
    normalizedData: compact({
      name: raw.DocNumber ?? raw.DisplayName ?? raw.Name,
      status:
        raw.Active === undefined
          ? (raw.POStatus ?? raw.status ?? paymentStatus)
          : raw.Active
            ? 'ACTIVE'
            : 'DISABLED',
      vendor: referenceName(raw.VendorRef),
      currency: referenceValue(raw.CurrencyRef),
      total: raw.TotalAmt,
      outstanding: raw.Balance,
      date: raw.TxnDate,
      dueDate: raw.DueDate,
      source: raw.DocNumber ?? raw.PrivateNote,
      paymentStatus,
      lineIds: lineIdentifiers(raw.Line),
      taxCodes: quickBooksTaxCodes(raw.Line),
    }),
    rawData: raw,
  };
}

function normalizeXero(
  recordType: AccountingRecordType,
  raw: Record<string, unknown>,
): ImportedAccountingRecord {
  const contact = optionalObject(raw.Contact);
  const lineItems = Array.isArray(raw.LineItems) ? raw.LineItems : [];
  const name =
    raw.InvoiceNumber ??
    raw.PurchaseOrderNumber ??
    raw.ReceiptNumber ??
    raw.Name;
  const paymentStatus =
    raw.AmountDue === undefined
      ? undefined
      : Number(raw.AmountDue) > 0
        ? 'UNPAID'
        : 'PAID';
  return {
    recordType,
    externalId: requireIdentifier(
      raw.InvoiceID ?? raw.PurchaseOrderID ?? raw.ReceiptID ?? raw.ContactID,
    ),
    providerUpdatedAt:
      xeroDate(raw.UpdatedDateUTC) ?? optionalDate(raw.UpdatedDateUTCString),
    normalizedData: compact({
      name,
      status: raw.Status ?? raw.ContactStatus,
      vendor: contact?.Name ?? raw.Name,
      currency: raw.CurrencyCode,
      total: raw.Total,
      outstanding: raw.AmountDue,
      date: raw.Date,
      dueDate: raw.DueDate,
      source: raw.Reference ?? name,
      paymentStatus,
      lineIds: lineIdentifiers(lineItems),
      taxCodes: lineItems
        .map((item) =>
          item && typeof item === 'object'
            ? (item as Record<string, unknown>).TaxType
            : undefined,
        )
        .filter((value): value is string => typeof value === 'string'),
    }),
    rawData: raw,
  };
}

function normalizeOdoo(
  recordType: AccountingRecordType,
  raw: Record<string, unknown>,
): ImportedAccountingRecord {
  return {
    recordType,
    externalId: requireIdentifier(raw.id),
    providerUpdatedAt: optionalDate(raw.write_date),
    normalizedData: compact({
      name: raw.name,
      status: raw.state ?? (raw.active === false ? 'DISABLED' : 'ACTIVE'),
      vendor: manyToOneName(raw.partner_id),
      currency: manyToOneName(raw.currency_id),
      total: raw.amount_total,
      outstanding: raw.amount_residual,
      date: raw.date_order ?? raw.date_done ?? raw.invoice_date,
      dueDate: raw.invoice_date_due,
      source: raw.origin ?? raw.invoice_origin,
      paymentStatus: raw.payment_state,
      lineIds: raw.order_line ?? raw.move_ids ?? raw.invoice_line_ids,
    }),
    rawData: raw,
  };
}

function normalizeErpNext(
  recordType: AccountingRecordType,
  raw: Record<string, unknown>,
): ImportedAccountingRecord {
  return {
    recordType,
    externalId: requireIdentifier(raw.name),
    providerUpdatedAt: optionalDate(raw.modified),
    normalizedData: compact({
      name: raw.supplier_name ?? raw.name,
      status: raw.status ?? (raw.disabled ? 'DISABLED' : 'ACTIVE'),
      vendor: raw.supplier,
      currency: raw.currency,
      total: raw.grand_total,
      outstanding: raw.outstanding_amount,
      date: raw.transaction_date ?? raw.posting_date,
      dueDate: raw.due_date,
      source: raw.bill_no,
    }),
    rawData: raw,
  };
}

function odooHeaders(config: AccountingProviderConfig): Record<string, string> {
  const credentials = config.credentials as OdooCredentials;
  return compactHeaders({
    Authorization: `bearer ${credentials.apiKey}`,
    'Content-Type': 'application/json',
    'X-Odoo-Database': config.databaseName ?? undefined,
  });
}

function erpNextHeaders(
  config: AccountingProviderConfig,
): Record<string, string> {
  const credentials = config.credentials as ErpNextCredentials;
  return {
    Authorization: `token ${credentials.apiKey}:${credentials.apiSecret}`,
    'Content-Type': 'application/json',
  };
}

function quickBooksHeaders(
  config: AccountingProviderConfig,
): Record<string, string> {
  const credentials = config.credentials as QuickBooksCredentials;
  return {
    Authorization: `Bearer ${requireTextValue(credentials.accessToken, 'QuickBooks access token')}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
}

function xeroHeaders(config: AccountingProviderConfig): Record<string, string> {
  const credentials = config.credentials as XeroCredentials;
  return {
    Authorization: `Bearer ${requireTextValue(credentials.accessToken, 'Xero access token')}`,
    Accept: 'application/json',
    'xero-tenant-id': credentials.tenantId,
    'Content-Type': 'application/json',
  };
}

async function writeQuickBooksSettlementNote(
  config: AccountingProviderConfig,
  externalBillId: string,
  note: string,
  request: Request,
): Promise<string> {
  const credentials = config.credentials as QuickBooksCredentials;
  const billUrl = `${config.baseUrl}/v3/company/${encodeURIComponent(credentials.realmId)}/bill/${encodeURIComponent(externalBillId)}`;
  const response = await jsonRequest(request, billUrl, {
    method: 'GET',
    headers: quickBooksHeaders(config),
  });
  const bill = requireObject(
    requireObject(response, 'QuickBooks bill response').Bill,
    'QuickBooks bill',
  );
  const existing =
    typeof bill.PrivateNote === 'string' ? bill.PrivateNote.trim() : '';
  const marker = note.trim();
  if (existing.includes(marker))
    return `bill:${requireIdentifier(bill.Id ?? externalBillId)}`;
  const privateNote = existing ? `${existing}\n${note}` : note;
  if (privateNote.length > 4_000)
    throw new Error('QuickBooks bill private note is full');
  const updated = await jsonRequest(
    request,
    `${config.baseUrl}/v3/company/${encodeURIComponent(credentials.realmId)}/bill?operation=update`,
    {
      method: 'POST',
      headers: quickBooksHeaders(config),
      body: JSON.stringify({
        Id: requireIdentifier(bill.Id ?? externalBillId),
        SyncToken: requireIdentifier(bill.SyncToken),
        sparse: true,
        PrivateNote: privateNote,
      }),
    },
  );
  const result = requireObject(
    requireObject(updated, 'QuickBooks bill update response').Bill,
    'QuickBooks bill update',
  );
  return `bill:${requireIdentifier(result.Id ?? externalBillId)}`;
}

async function writeXeroSettlementNote(
  config: AccountingProviderConfig,
  externalBillId: string,
  note: string,
  request: Request,
): Promise<string> {
  await jsonRequest(
    request,
    `${config.baseUrl}/api.xro/2.0/Invoices/${encodeURIComponent(externalBillId)}/History`,
    {
      method: 'PUT',
      headers: {
        ...xeroHeaders(config),
        'Idempotency-Key': createHash('sha256').update(note).digest('hex'),
      },
      body: JSON.stringify({ HistoryRecords: [{ Details: note }] }),
    },
  );
  return `invoice:${externalBillId}`;
}

async function jsonRequest(
  request: Request,
  url: string,
  init: RequestInit,
): Promise<unknown> {
  const response = await request(url, {
    ...init,
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 304 || response.status === 204) return null;
  const body = (await response.json().catch(() => null)) as unknown;
  if (!response.ok)
    throw new Error(`Accounting provider returned HTTP ${response.status}`);
  if (body === null)
    throw new Error('Accounting provider returned invalid JSON');
  return body;
}

function requireObject(value: unknown, name: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${name} is invalid`);
  }
  return value as Record<string, unknown>;
}

function requireIdentifier(value: unknown): string {
  if (
    (typeof value !== 'string' && typeof value !== 'number') ||
    String(value).trim() === ''
  ) {
    throw new Error('Accounting record identifier is missing');
  }
  return String(value);
}

function optionalDate(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const text = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value)
    ? `${value.replace(' ', 'T')}Z`
    : value;
  const date = new Date(text);
  if (Number.isNaN(date.getTime()))
    throw new Error('Accounting record modified date is invalid');
  return date.toISOString();
}

function xeroDate(value: unknown): string | null {
  if (typeof value === 'number') return new Date(value).toISOString();
  if (typeof value !== 'string') return null;
  const match = value.match(/^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/);
  if (match) return new Date(Number(match[1])).toISOString();
  return optionalDate(value);
}

function optionalObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function referenceName(value: unknown): unknown {
  const reference = optionalObject(value);
  return reference?.name ?? reference?.value;
}

function referenceValue(value: unknown): unknown {
  return optionalObject(value)?.value;
}

function lineIdentifiers(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      const line = optionalObject(item);
      const id = line?.Id ?? line?.LineItemID;
      return typeof id === 'string' || typeof id === 'number'
        ? String(id)
        : null;
    })
    .filter((id): id is string => id !== null);
}

function quickBooksTaxCodes(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const codes: string[] = [];
  for (const item of value) {
    const line = optionalObject(item);
    const references = [
      line?.TaxCodeRef,
      optionalObject(line?.SalesItemLineDetail)?.TaxCodeRef,
      optionalObject(line?.ItemBasedExpenseLineDetail)?.TaxCodeRef,
      optionalObject(line?.AccountBasedExpenseLineDetail)?.TaxCodeRef,
    ];
    for (const reference of references) {
      const code = optionalObject(reference)?.value;
      if (typeof code === 'string') codes.push(code);
    }
  }
  return [...new Set(codes)];
}

function quickBooksDate(value: Date): string {
  return value.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function requireTextValue(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '')
    throw new Error(`${name} is missing`);
  return value;
}

function manyToOneName(value: unknown): unknown {
  return Array.isArray(value) ? value[1] : value;
}

function compact(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).filter(
      ([, item]) => item !== undefined && item !== false,
    ),
  );
}

function compactHeaders(
  value: Record<string, string | undefined>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
}

function toOdooDate(value: Date): string {
  return value
    .toISOString()
    .replace('T', ' ')
    .replace(/\.\d{3}Z$/, '');
}

function scalarReference(value: unknown, fallback: string): string {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : fallback;
}
