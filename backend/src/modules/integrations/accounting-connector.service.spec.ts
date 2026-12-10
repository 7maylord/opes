import { ConflictException, ForbiddenException } from '@nestjs/common';
import { AccountingConnectorService } from './accounting-connector.service';
import {
  decryptConnectorCredentials,
  encryptConnectorCredentials,
} from './connector-credentials';
import {
  DatabaseService,
  TenantDatabase,
} from '../../core/database/database.service';
import { TenantContext } from '../../core/database/tenant-context';

const context: TenantContext = {
  organizationId: '00000000-0000-4000-8000-000000000001',
  userId: '00000000-0000-4000-8000-000000000002',
  membershipId: '00000000-0000-4000-8000-000000000003',
  agentId: '00000000-0000-4000-8000-000000000004',
  role: 'OWNER',
  requestId: 'request-1',
};

function serviceWithQuery(query: TenantDatabase['query']) {
  const withTenant = jest.fn(
    (_context: TenantContext, work: (database: TenantDatabase) => unknown) =>
      work({ query }),
  );
  return new AccountingConnectorService({
    withTenant,
  } as unknown as DatabaseService);
}

function response(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as Response;
}

describe('AccountingConnectorService', () => {
  beforeEach(() => {
    process.env.OPES_CONNECTOR_ENCRYPTION_KEY = '12'.repeat(32);
  });

  it('stores encrypted connector credentials and queues the first sync', async () => {
    const queries: Array<{ text: string; values?: readonly unknown[] }> = [];
    const query = jest.fn((text: string, values?: readonly unknown[]) => {
      queries.push({ text, values });
      if (text.includes('INSERT INTO opes.accounting_connector_bindings')) {
        return Promise.resolve({
          rows: [
            {
              id: values?.[0],
              organization_id: context.organizationId,
              provider: 'ERPNEXT',
              label: 'Finance',
              base_url: 'https://erp.example',
              database_name: null,
              encrypted_credentials: values?.[6],
              status: 'ACTIVE',
              sync_cursor: null,
              last_synced_at: null,
              last_error: null,
            },
          ],
          rowCount: 1,
        });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    }) as unknown as TenantDatabase['query'];

    const created = await serviceWithQuery(query).create(context, {
      provider: 'ERPNEXT',
      label: 'Finance',
      baseUrl: 'https://erp.example/',
      credentials: { apiKey: 'api-key', apiSecret: 'api-secret' },
    });

    expect(created.baseUrl).toBe('https://erp.example');
    const encrypted = String(queries[0].values?.[6]);
    expect(encrypted).toMatch(/^v1\./);
    expect(encrypted).not.toContain('api-secret');
    expect(
      queries.some((item) =>
        item.text.includes('INSERT INTO opes.outbox_events'),
      ),
    ).toBe(true);
  });

  it('accepts QuickBooks OAuth credentials with the hosted API default', async () => {
    const queries: Array<{ text: string; values?: readonly unknown[] }> = [];
    const query = jest.fn((text: string, values?: readonly unknown[]) => {
      queries.push({ text, values });
      if (text.includes('INSERT INTO opes.accounting_connector_bindings')) {
        return Promise.resolve({
          rows: [
            {
              id: values?.[0],
              organization_id: context.organizationId,
              provider: 'QUICKBOOKS',
              label: 'QuickBooks',
              base_url: values?.[4],
              database_name: null,
              encrypted_credentials: values?.[6],
              status: 'ACTIVE',
              sync_cursor: null,
              last_synced_at: null,
              last_error: null,
            },
          ],
          rowCount: 1,
        });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    }) as unknown as TenantDatabase['query'];

    const created = await serviceWithQuery(query).create(context, {
      provider: 'QUICKBOOKS',
      label: 'QuickBooks',
      credentials: {
        clientId: 'client-id',
        clientSecret: 'client-secret',
        refreshToken: 'refresh-token',
        realmId: 'realm-1',
      },
    });

    expect(created.baseUrl).toBe('https://quickbooks.api.intuit.com');
    const encrypted = String(queries[0].values?.[6]);
    expect(encrypted).toMatch(/^v1\./);
    expect(encrypted).not.toContain('refresh-token');
    expect(encrypted).not.toContain('client-secret');
  });

  it('rejects hosted connectors pointed at non-provider hosts', async () => {
    const service = serviceWithQuery(jest.fn());
    await expect(
      service.create(context, {
        provider: 'XERO',
        label: 'Xero',
        baseUrl: 'https://attacker.example',
        credentials: {
          clientId: 'client-id',
          clientSecret: 'client-secret',
          refreshToken: 'refresh-token',
          tenantId: 'tenant-1',
        },
      }),
    ).rejects.toThrow('Xero baseUrl must use api.xero.com');
  });

  it('allows only owners and admins to configure connectors', async () => {
    const service = serviceWithQuery(jest.fn());
    await expect(
      service.create(
        { ...context, role: 'AUDITOR' },
        {
          provider: 'ODOO',
          label: 'Odoo',
          baseUrl: 'https://odoo.example',
          credentials: { apiKey: 'key' },
        },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('persists rotated OAuth credentials after a connection test', async () => {
    const connectorId = '00000000-0000-4000-8000-000000000005';
    const encrypted = encryptConnectorCredentials(
      context.organizationId,
      connectorId,
      {
        clientId: 'client-id',
        clientSecret: 'client-secret',
        refreshToken: 'old-refresh',
        realmId: 'realm-1',
      },
    );
    const updates: string[] = [];
    const query = jest.fn((text: string, values?: readonly unknown[]) => {
      if (text.includes('SELECT * FROM opes.accounting_connector_bindings')) {
        return Promise.resolve({
          rows: [
            {
              id: connectorId,
              organization_id: context.organizationId,
              provider: 'QUICKBOOKS',
              label: 'QuickBooks',
              base_url: 'https://quickbooks.api.intuit.com',
              database_name: null,
              encrypted_credentials: encrypted,
              status: 'ACTIVE',
              sync_cursor: null,
              last_synced_at: null,
              last_error: null,
            },
          ],
          rowCount: 1,
        });
      }
      if (text.includes('SET encrypted_credentials=$3')) {
        updates.push(String(values?.[2]));
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    }) as unknown as TenantDatabase['query'];
    const requestMock = jest.fn((input: string | URL | Request) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url.includes('oauth.platform.intuit.com')) {
        return Promise.resolve(
          response({
            access_token: 'new-access',
            refresh_token: 'rotated-refresh',
            expires_in: 3_600,
          }),
        );
      }
      return Promise.resolve(response({ QueryResponse: {} }));
    });
    const originalFetch = global.fetch;
    global.fetch = requestMock;

    try {
      await expect(
        serviceWithQuery(query).testConnection(context, connectorId),
      ).resolves.toEqual({ ok: true, recordsByType: {} });
    } finally {
      global.fetch = originalFetch;
    }

    expect(updates).toHaveLength(1);
    expect(
      decryptConnectorCredentials(
        context.organizationId,
        connectorId,
        updates[0],
      ),
    ).toMatchObject({
      accessToken: 'new-access',
      refreshToken: 'rotated-refresh',
    });
  });

  it('disconnects a tenant connector and cancels pending sync work', async () => {
    const queries: string[] = [];
    const query = jest.fn((text: string) => {
      queries.push(text);
      return Promise.resolve({
        rows: text.includes('UPDATE opes.accounting_connector_bindings')
          ? [{ id: '00000000-0000-4000-8000-000000000005' }]
          : [],
        rowCount: 1,
      });
    }) as unknown as TenantDatabase['query'];

    await expect(
      serviceWithQuery(query).disconnect(
        context,
        '00000000-0000-4000-8000-000000000005',
      ),
    ).resolves.toEqual({ disconnected: true });
    expect(queries.some((text) => text.includes("status='DISABLED'"))).toBe(
      true,
    );
    expect(
      queries.some((text) => text.includes('Connector disconnected')),
    ).toBe(true);
  });

  it('rejects writeback without both imported bill and settlement ledger evidence', async () => {
    const query = jest.fn(() => Promise.resolve({ rows: [], rowCount: 0 }));
    const service = serviceWithQuery(query);
    await expect(
      service.requestSettlementWriteback(
        context,
        '00000000-0000-4000-8000-000000000005',
        {
          paymentExecutionId: '00000000-0000-4000-8000-000000000006',
          externalBillId: 'PINV-1',
        },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
