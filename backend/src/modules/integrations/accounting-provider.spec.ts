import {
  AccountingProviderConfig,
  fetchAccountingRecords,
  refreshAccountingCredentials,
  writeSettlementNote,
} from './accounting-provider';

function response(body: unknown, status = 200): Response {
  return {
    ok: status < 400,
    status,
    json: () => Promise.resolve(body),
  } as Response;
}

function requestUrl(value: string | URL | Request): string {
  return typeof value === 'string'
    ? value
    : value instanceof URL
      ? value.toString()
      : value.url;
}

describe('accounting providers', () => {
  it('imports fixed Odoo 19 models with JSON-2 bearer authentication', async () => {
    const requestMock = jest.fn(
      (...args: [string | URL | Request, RequestInit?]) => {
        const text = requestUrl(args[0]);
        const id = text.includes('res.partner')
          ? 1
          : text.includes('purchase.order')
            ? 2
            : text.includes('stock.picking')
              ? 3
              : 4;
        return Promise.resolve(
          response([
            {
              id,
              write_date: '2026-10-14 09:00:00',
              name: `R${id}`,
              state: 'done',
            },
          ]),
        );
      },
    );
    const request = requestMock as unknown as typeof fetch;
    const config: AccountingProviderConfig = {
      provider: 'ODOO',
      baseUrl: 'https://odoo.example',
      databaseName: 'tenant-db',
      credentials: { apiKey: 'odoo-key' },
    };

    const records = await fetchAccountingRecords(
      config,
      new Date('2026-10-13T00:00:00Z'),
      request,
    );

    expect(records.map((record) => record.recordType)).toEqual([
      'VENDOR',
      'PURCHASE_ORDER',
      'PURCHASE_RECEIPT',
      'VENDOR_BILL',
    ]);
    expect(requestMock).toHaveBeenCalledTimes(4);
    const [, init] = requestMock.mock.calls[0];
    expect(init?.headers).toMatchObject({
      Authorization: 'bearer odoo-key',
      'X-Odoo-Database': 'tenant-db',
    });
    const body = JSON.parse(
      typeof init?.body === 'string' ? init.body : '',
    ) as { domain: unknown[] };
    expect(body).toMatchObject({
      limit: 100,
      offset: 0,
      order: 'write_date,id',
    });
    expect(body.domain).toContainEqual([
      'write_date',
      '>=',
      '2026-10-13 00:00:00',
    ]);
  });

  it('imports fixed ERPNext DocTypes with token auth and a cursor', async () => {
    const requestMock = jest.fn(() =>
      Promise.resolve(
        response({
          data: [
            {
              name: 'DOC-1',
              modified: '2026-10-14 09:00:00',
              status: 'Submitted',
            },
          ],
        }),
      ),
    );
    const request = requestMock as unknown as typeof fetch;
    const config: AccountingProviderConfig = {
      provider: 'ERPNEXT',
      baseUrl: 'https://erp.example',
      databaseName: null,
      credentials: { apiKey: 'key', apiSecret: 'secret' },
    };

    const records = await fetchAccountingRecords(
      config,
      new Date('2026-10-13T00:00:00Z'),
      request,
    );

    expect(records).toHaveLength(4);
    const [url, init] = requestMock.mock.calls[0];
    expect(requestUrl(url)).toContain('/api/resource/Supplier?');
    expect(requestUrl(url)).toContain('filters=');
    expect(init?.headers).toMatchObject({ Authorization: 'token key:secret' });
  });

  it('writes settlement evidence as provider document comments', async () => {
    const requestMock = jest.fn(() =>
      Promise.resolve(response({ data: { name: 'COMMENT-1' } })),
    );
    const request = requestMock as unknown as typeof fetch;
    const reference = await writeSettlementNote(
      {
        provider: 'ERPNEXT',
        baseUrl: 'https://erp.example',
        databaseName: null,
        credentials: { apiKey: 'key', apiSecret: 'secret' },
      },
      'PINV-1',
      'settled',
      request,
    );
    expect(reference).toBe('COMMENT-1');
    const [url, init] = requestMock.mock.calls[0];
    expect(requestUrl(url)).toBe('https://erp.example/api/resource/Comment');
    expect(JSON.parse(String(init?.body))).toMatchObject({
      reference_doctype: 'Purchase Invoice',
      reference_name: 'PINV-1',
    });
  });

  it('paginates without losing records at the cursor boundary', async () => {
    const requestMock = jest.fn(
      (...args: [string | URL | Request, RequestInit?]) => {
        const url = requestUrl(args[0]);
        const body: unknown =
          typeof args[1]?.body === 'string' ? JSON.parse(args[1].body) : {};
        if (!url.includes('res.partner')) return Promise.resolve(response([]));
        const offset = Number((body as { offset?: unknown }).offset ?? 0);
        const records =
          offset === 0
            ? Array.from({ length: 100 }, (_, id) => ({
                id: id + 1,
                write_date: '2026-10-14 09:00:00',
                name: `Vendor ${id + 1}`,
              }))
            : [
                {
                  id: 101,
                  write_date: '2026-10-14 09:00:00',
                  name: 'Vendor 101',
                },
              ];
        return Promise.resolve(response(records));
      },
    );
    const records = await fetchAccountingRecords(
      {
        provider: 'ODOO',
        baseUrl: 'https://odoo.example',
        databaseName: null,
        credentials: { apiKey: 'key' },
      },
      new Date('2026-10-14T09:00:00Z'),
      requestMock,
    );
    expect(records).toHaveLength(101);
    expect(requestMock).toHaveBeenCalledTimes(5);
  });

  it('preserves cancellation status and rejects provider schema drift', async () => {
    const cancelled = jest.fn(() =>
      Promise.resolve(
        response([
          {
            id: 1,
            write_date: '2026-10-14 09:00:00',
            state: 'cancel',
          },
        ]),
      ),
    );
    const records = await fetchAccountingRecords(
      {
        provider: 'ODOO',
        baseUrl: 'https://odoo.example',
        databaseName: null,
        credentials: { apiKey: 'key' },
      },
      null,
      cancelled,
    );
    expect(
      records.every((record) => record.normalizedData.status === 'cancel'),
    ).toBe(true);

    await expect(
      fetchAccountingRecords(
        {
          provider: 'ERPNEXT',
          baseUrl: 'https://erp.example',
          databaseName: null,
          credentials: { apiKey: 'key', apiSecret: 'secret' },
        },
        null,
        jest.fn(() => Promise.resolve(response({ changed: true }))),
      ),
    ).rejects.toThrow('returned invalid data');
  });

  it('imports QuickBooks vendors, purchase orders, and bills with a cursor', async () => {
    const requestMock = jest.fn(
      (...args: [string | URL | Request, RequestInit?]) => {
        const query =
          new URL(requestUrl(args[0])).searchParams.get('query') ?? '';
        if (query.includes('from Vendor')) {
          return Promise.resolve(
            response({
              QueryResponse: {
                Vendor: [
                  {
                    Id: 'vendor-1',
                    DisplayName: 'Acme',
                    Active: true,
                    MetaData: { LastUpdatedTime: '2026-10-14T09:00:00-07:00' },
                  },
                ],
                maxResults: 1,
                startPosition: 1,
                totalCount: 1,
              },
            }),
          );
        }
        if (query.includes('from PurchaseOrder')) {
          return Promise.resolve(
            response({
              QueryResponse: {
                PurchaseOrder: [
                  {
                    Id: 'po-1',
                    DocNumber: 'PO-1',
                    POStatus: 'Open',
                    TxnDate: '2026-10-14',
                    TotalAmt: 100,
                    VendorRef: { value: 'vendor-1', name: 'Acme' },
                    CurrencyRef: { value: 'USD' },
                  },
                ],
                maxResults: 1,
                startPosition: 1,
                totalCount: 1,
              },
            }),
          );
        }
        return Promise.resolve(
          response({
            QueryResponse: {
              Bill: [
                {
                  Id: 'bill-1',
                  DocNumber: 'B-1',
                  TxnDate: '2026-10-14',
                  DueDate: '2026-11-14',
                  TotalAmt: 125,
                  Balance: 125,
                  VendorRef: { value: 'vendor-1', name: 'Acme' },
                  CurrencyRef: { value: 'USD' },
                  Line: [
                    {
                      Id: 'line-1',
                      AccountBasedExpenseLineDetail: {
                        TaxCodeRef: { value: 'TAX' },
                      },
                    },
                  ],
                  MetaData: { LastUpdatedTime: '2026-10-14T09:00:00Z' },
                },
              ],
              maxResults: 1,
              startPosition: 1,
              totalCount: 1,
            },
          }),
        );
      },
    );
    const config: AccountingProviderConfig = {
      provider: 'QUICKBOOKS',
      baseUrl: 'https://quickbooks.api.intuit.com',
      databaseName: null,
      credentials: {
        clientId: 'client',
        clientSecret: 'secret',
        refreshToken: 'refresh',
        realmId: 'realm-1',
        accessToken: 'access',
      },
    };

    const records = await fetchAccountingRecords(
      config,
      new Date('2026-10-13T00:00:00Z'),
      requestMock,
    );

    expect(records.map((record) => record.recordType)).toEqual([
      'VENDOR',
      'PURCHASE_ORDER',
      'VENDOR_BILL',
    ]);
    const [url, init] = requestMock.mock.calls[0];
    expect(requestUrl(url)).toContain('/v3/company/realm-1/query?');
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer access' });
    expect(new URL(requestUrl(url)).searchParams.get('query')).toContain(
      "MetaData.LastUpdatedTime >= '2026-10-13T00:00:00Z'",
    );
    expect(records[0].normalizedData).toMatchObject({
      name: 'Acme',
      status: 'ACTIVE',
    });
    expect(records[2].normalizedData).toMatchObject({
      name: 'B-1',
      status: 'UNPAID',
      vendor: 'Acme',
      currency: 'USD',
      total: 125,
      taxCodes: ['TAX'],
    });
  });

  it('imports Xero suppliers, purchase orders, receipts, and bills', async () => {
    const requestMock = jest.fn(
      (...args: [string | URL | Request, RequestInit?]) => {
        const url = new URL(requestUrl(args[0]));
        if (url.pathname.endsWith('/Contacts')) {
          return Promise.resolve(
            response({
              Contacts: [
                {
                  ContactID: 'contact-1',
                  Name: 'Acme',
                  IsSupplier: true,
                  UpdatedDateUTC: '/Date(1760432400000+0000)/',
                },
                { ContactID: 'customer-1', Name: 'Buyer', IsSupplier: false },
              ],
            }),
          );
        }
        if (url.pathname.endsWith('/PurchaseOrders')) {
          return Promise.resolve(
            response({
              PurchaseOrders: [
                {
                  PurchaseOrderID: 'po-1',
                  PurchaseOrderNumber: 'PO-1',
                  Status: 'AUTHORISED',
                  Date: '2026-10-14',
                  Total: 100,
                  Contact: { Name: 'Acme' },
                  CurrencyCode: 'USD',
                },
              ],
            }),
          );
        }
        if (url.pathname.endsWith('/Receipts')) {
          return Promise.resolve(
            response({
              Receipts: [
                {
                  ReceiptID: 'receipt-1',
                  ReceiptNumber: 'R-1',
                  Status: 'AUTHORISED',
                  Date: '2026-10-14',
                  Total: 50,
                  Contact: { Name: 'Acme' },
                },
              ],
            }),
          );
        }
        return Promise.resolve(
          response({
            Invoices: [
              {
                InvoiceID: 'invoice-1',
                InvoiceNumber: 'B-1',
                Type: 'ACCPAY',
                Status: 'AUTHORISED',
                Date: '2026-10-14',
                DueDate: '2026-11-14',
                AmountDue: 125,
                Total: 125,
                Contact: { Name: 'Acme' },
                CurrencyCode: 'USD',
                LineItems: [{ LineItemID: 'line-1', TaxType: 'INPUT2' }],
              },
            ],
          }),
        );
      },
    );
    const config: AccountingProviderConfig = {
      provider: 'XERO',
      baseUrl: 'https://api.xero.com',
      databaseName: null,
      credentials: {
        clientId: 'client',
        clientSecret: 'secret',
        refreshToken: 'refresh',
        tenantId: 'tenant-1',
        accessToken: 'access',
      },
    };

    const records = await fetchAccountingRecords(
      config,
      new Date('2026-10-13T00:00:00Z'),
      requestMock,
    );

    expect(records.map((record) => record.recordType)).toEqual([
      'VENDOR',
      'PURCHASE_ORDER',
      'PURCHASE_RECEIPT',
      'VENDOR_BILL',
    ]);
    const [url, init] = requestMock.mock.calls[0];
    const parsed = new URL(requestUrl(url));
    expect(parsed.pathname).toBe('/api.xro/2.0/Contacts');
    expect(init?.headers).toMatchObject({
      Authorization: 'Bearer access',
      'xero-tenant-id': 'tenant-1',
      'If-Modified-Since': 'Tue, 13 Oct 2026 00:00:00 GMT',
    });
    expect(
      new URL(requestUrl(requestMock.mock.calls[3][0])).searchParams.get(
        'where',
      ),
    ).toBe('Type=="ACCPAY"');
    expect(records[3].normalizedData).toMatchObject({
      name: 'B-1',
      vendor: 'Acme',
      total: 125,
      outstanding: 125,
      paymentStatus: 'UNPAID',
      taxCodes: ['INPUT2'],
    });
  });

  it('accepts Xero not-modified responses without discarding the cursor', async () => {
    const requestMock = jest.fn(() => Promise.resolve(response(null, 304)));
    const records = await fetchAccountingRecords(
      {
        provider: 'XERO',
        baseUrl: 'https://api.xero.com',
        databaseName: null,
        credentials: {
          clientId: 'client',
          clientSecret: 'secret',
          refreshToken: 'refresh',
          tenantId: 'tenant-1',
          accessToken: 'access',
        },
      },
      new Date('2026-10-13T00:00:00Z'),
      requestMock,
    );
    expect(records).toEqual([]);
    expect(requestMock).toHaveBeenCalledTimes(4);
  });

  it('refreshes rotating OAuth tokens for hosted providers', async () => {
    const requestMock = jest.fn(() =>
      Promise.resolve(
        response({
          access_token: 'new-access',
          refresh_token: 'rotated-refresh',
          expires_in: 3600,
        }),
      ),
    );
    const config: AccountingProviderConfig = {
      provider: 'XERO',
      baseUrl: 'https://api.xero.com',
      databaseName: null,
      credentials: {
        clientId: 'client',
        clientSecret: 'secret',
        refreshToken: 'old-refresh',
        tenantId: 'tenant-1',
      },
    };

    const result = await refreshAccountingCredentials(config, requestMock);

    expect(result.refreshed).toBe(true);
    expect(result.config.credentials).toMatchObject({
      accessToken: 'new-access',
      refreshToken: 'rotated-refresh',
    });
    const [url, init] = requestMock.mock.calls[0];
    expect(requestUrl(url)).toBe('https://identity.xero.com/connect/token');
    expect(init?.headers).toMatchObject({
      Authorization: `Basic ${Buffer.from('client:secret').toString('base64')}`,
    });
    expect(String(init?.body)).toContain('grant_type=refresh_token');

    const cachedRequest = jest.fn();
    const cached = await refreshAccountingCredentials(
      {
        ...config,
        credentials: {
          ...result.config.credentials,
          accessTokenExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        },
      },
      cachedRequest,
    );
    expect(cached.refreshed).toBe(false);
    expect(cachedRequest).not.toHaveBeenCalled();
  });

  it('appends QuickBooks settlement notes without overwriting provider edits', async () => {
    const requestMock = jest.fn(
      (...args: [string | URL | Request, RequestInit?]) => {
        if (args[1]?.method === 'GET') {
          return Promise.resolve(
            response({
              Bill: { Id: '42', SyncToken: '3', PrivateNote: 'Existing note' },
            }),
          );
        }
        return Promise.resolve(
          response({ Bill: { Id: '42', SyncToken: '4' } }),
        );
      },
    );
    const reference = await writeSettlementNote(
      {
        provider: 'QUICKBOOKS',
        baseUrl: 'https://quickbooks.api.intuit.com',
        databaseName: null,
        credentials: {
          clientId: 'client',
          clientSecret: 'secret',
          refreshToken: 'refresh',
          realmId: 'realm-1',
          accessToken: 'access',
        },
      },
      '42',
      'OPES settled',
      requestMock,
    );
    expect(reference).toBe('bill:42');
    const [url, init] = requestMock.mock.calls[1];
    expect(requestUrl(url)).toContain('/bill?operation=update');
    const body = typeof init?.body === 'string' ? init.body : '';
    expect(JSON.parse(body)).toMatchObject({
      Id: '42',
      SyncToken: '3',
      sparse: true,
      PrivateNote: 'Existing note\nOPES settled',
    });
  });

  it('does not duplicate a QuickBooks note after a writeback retry', async () => {
    const requestMock = jest.fn(() =>
      Promise.resolve(
        response({
          Bill: {
            Id: '42',
            SyncToken: '3',
            PrivateNote: 'OPES settled',
          },
        }),
      ),
    );
    const reference = await writeSettlementNote(
      {
        provider: 'QUICKBOOKS',
        baseUrl: 'https://quickbooks.api.intuit.com',
        databaseName: null,
        credentials: {
          clientId: 'client',
          clientSecret: 'secret',
          refreshToken: 'refresh',
          realmId: 'realm-1',
          accessToken: 'access',
        },
      },
      '42',
      'OPES settled',
      requestMock,
    );
    expect(reference).toBe('bill:42');
    expect(requestMock).toHaveBeenCalledTimes(1);
  });

  it('writes Xero settlement evidence as an invoice history record', async () => {
    const requestMock = jest.fn(() =>
      Promise.resolve(
        response({ HistoryRecords: [{ Details: 'OPES settled' }] }),
      ),
    );
    const reference = await writeSettlementNote(
      {
        provider: 'XERO',
        baseUrl: 'https://api.xero.com',
        databaseName: null,
        credentials: {
          clientId: 'client',
          clientSecret: 'secret',
          refreshToken: 'refresh',
          tenantId: 'tenant-1',
          accessToken: 'access',
        },
      },
      'invoice-1',
      'OPES settled',
      requestMock,
    );
    expect(reference).toBe('invoice:invoice-1');
    const [url, init] = requestMock.mock.calls[0];
    expect(requestUrl(url)).toBe(
      'https://api.xero.com/api.xro/2.0/Invoices/invoice-1/History',
    );
    expect(init?.method).toBe('PUT');
    expect(init?.headers).toMatchObject({
      Authorization: 'Bearer access',
      'xero-tenant-id': 'tenant-1',
      'Idempotency-Key': expect.stringMatching(/^[0-9a-f]{64}$/) as string,
    });
    expect(init?.body).toBe(
      JSON.stringify({ HistoryRecords: [{ Details: 'OPES settled' }] }),
    );
  });
});
