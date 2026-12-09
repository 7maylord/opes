import { ConflictException, ForbiddenException } from '@nestjs/common';
import {
  DatabaseService,
  TenantDatabase,
} from '../../core/database/database.service';
import { TenantContext } from '../../core/database/tenant-context';
import { PayoutChangeService } from './payout-change.service';

const context: TenantContext = {
  organizationId: '11111111-1111-4111-8111-111111111111',
  userId: '22222222-2222-4222-8222-222222222222',
  membershipId: '33333333-3333-4333-8333-333333333333',
  role: 'APPROVER',
  agentId: '44444444-4444-4444-8444-444444444444',
  requestId: 'payout-change-test',
};

function serviceWithQuery(query: jest.Mock): PayoutChangeService {
  return new PayoutChangeService({
    withTenant: (
      _context: TenantContext,
      work: (db: TenantDatabase) => unknown,
    ) => work({ query }),
  } as unknown as DatabaseService);
}

function requestRow(overrides: Record<string, unknown> = {}) {
  return {
    id: '55555555-5555-4555-8555-555555555555',
    organization_id: context.organizationId,
    vendor_id: '66666666-6666-4666-8666-666666666666',
    vendor_name: 'Acme Supply',
    vendor_risk_category: 'STANDARD',
    previous_address_id: '77777777-7777-4777-8777-777777777777',
    new_address_id: '88888888-8888-4888-8888-888888888888',
    new_payout_address: '0x0000000000000000000000000000000000000008',
    requested_by_membership_id: '99999999-9999-4999-8999-999999999999',
    requested_by_vendor_portal_access_id: null,
    reason: 'Bank account changed',
    status: 'PENDING_VERIFICATION',
    callback_verified: false,
    known_contact_verified: false,
    signed_confirmation: false,
    verification_notes: null,
    verified_by_membership_id: null,
    verified_at: null,
    cooling_off_hours: 48,
    cooling_off_until: null,
    approved_at: null,
    exception_reason: null,
    exception_expires_at: null,
    exception_approved_by_membership_id: null,
    exception_approved_at: null,
    rejected_reason: null,
    rejected_by_membership_id: null,
    rejected_at: null,
    activated_by_membership_id: null,
    activated_at: null,
    approval_count: 0,
    created_at: new Date('2026-12-08T10:00:00Z'),
    updated_at: new Date('2026-12-08T10:00:00Z'),
    ...overrides,
  };
}

function approvalRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    approver_membership_id: context.membershipId,
    role: 'APPROVER',
    approved_at: new Date('2026-12-08T11:00:00Z'),
    ...overrides,
  };
}

describe('payout change dual control', () => {
  it('moves to approval only after callback and a second verification method', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({ rows: [requestRow()] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          requestRow({
            status: 'PENDING_APPROVAL',
            callback_verified: true,
            known_contact_verified: true,
            verified_by_membership_id: context.membershipId,
            verified_at: new Date(),
          }),
        ],
      })
      .mockResolvedValueOnce({ rows: [] });
    const service = serviceWithQuery(query);

    const result = await service.recordVerification(context, requestRow().id, {
      callbackVerified: true,
      knownContactVerified: true,
      notes: 'Called the number on file',
    });

    expect(result.status).toBe('PENDING_APPROVAL');
    expect(result.verificationComplete).toBe(true);
    expect((query.mock.calls as unknown[][])[1]?.[1]).toContain(
      'PENDING_APPROVAL',
    );
  });

  it('keeps the request unverified until the checklist is sufficient', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({ rows: [requestRow()] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [requestRow({ callback_verified: true })],
      })
      .mockResolvedValueOnce({ rows: [] });
    const service = serviceWithQuery(query);

    const result = await service.recordVerification(context, requestRow().id, {
      callbackVerified: true,
    });

    expect(result.status).toBe('PENDING_VERIFICATION');
    expect(result.verificationComplete).toBe(false);
  });

  it('prevents the requester from verifying their own change', async () => {
    const query = jest.fn().mockResolvedValueOnce({
      rows: [
        requestRow({
          requested_by_membership_id: context.membershipId,
        }),
      ],
    });

    await expect(
      serviceWithQuery(query).recordVerification(context, requestRow().id, {
        callbackVerified: true,
        knownContactVerified: true,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('requires two distinct approvals before cooling off', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({
        rows: [requestRow({ status: 'PENDING_APPROVAL' })],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ count: 1 }] })
      .mockResolvedValueOnce({
        rows: [
          requestRow({
            status: 'PENDING_APPROVAL',
            approval_count: 1,
          }),
        ],
      })
      .mockResolvedValueOnce({ rows: [approvalRow()] });
    const service = serviceWithQuery(query);

    const result = await service.approve(context, requestRow().id);

    expect(result.status).toBe('PENDING_APPROVAL');
    expect(result.approvalCount).toBe(1);
  });

  it('starts cooling-off after the second distinct approval', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({
        rows: [requestRow({ status: 'PENDING_APPROVAL' })],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ count: 2 }] })
      .mockResolvedValueOnce({ rows: [{ hours: 48 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          requestRow({
            status: 'COOLING_OFF',
            approval_count: 2,
            cooling_off_until: new Date(Date.now() + 48 * 3_600_000),
          }),
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          approvalRow(),
          approvalRow({
            id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            approver_membership_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          }),
        ],
      });
    const service = serviceWithQuery(query);

    const result = await service.approve(context, requestRow().id);

    expect(result.status).toBe('COOLING_OFF');
    expect(result.coolingOffUntil).not.toBeNull();
    expect((query.mock.calls as unknown[][])[4]?.[0]).toContain(
      'cooling_off_until',
    );
  });

  it('prevents the requester from approving their own change', async () => {
    const query = jest.fn().mockResolvedValueOnce({
      rows: [
        requestRow({
          status: 'PENDING_APPROVAL',
          requested_by_membership_id: context.membershipId,
        }),
      ],
    });

    await expect(
      serviceWithQuery(query).approve(context, requestRow().id),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('blocks activation until cooling-off elapses', async () => {
    const query = jest.fn().mockResolvedValueOnce({
      rows: [
        requestRow({
          status: 'COOLING_OFF',
          cooling_off_until: new Date(Date.now() + 3_600_000),
        }),
      ],
    });

    await expect(
      serviceWithQuery(query).activate(context, requestRow().id),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('activates the new destination after cooling-off and supersedes the old one', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({
        rows: [
          requestRow({
            status: 'COOLING_OFF',
            cooling_off_until: new Date(Date.now() - 3_600_000),
          }),
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            environment: 'arc-testnet',
            chain_id: 5042002,
            asset_address: '0x0000000000000000000000000000000000000001',
            status: 'PENDING_REVIEW',
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          requestRow({
            status: 'ACTIVATED',
            activated_by_membership_id: context.membershipId,
            activated_at: new Date(),
          }),
        ],
      })
      .mockResolvedValueOnce({ rows: [] });
    const service = serviceWithQuery(query);

    const result = await service.activate(context, requestRow().id);

    expect(result.status).toBe('ACTIVATED');
    expect((query.mock.calls as unknown[][])[2]?.[0]).toContain(
      "status='SUPERSEDED'",
    );
    expect((query.mock.calls as unknown[][])[3]?.[0]).toContain(
      "status='VERIFIED_ACTIVE'",
    );
  });

  it('allows activation during cooling-off with an active non-requester exception', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({
        rows: [
          requestRow({
            status: 'COOLING_OFF',
            cooling_off_until: new Date(Date.now() + 6 * 3_600_000),
            exception_reason: 'Emergency payroll correction',
            exception_expires_at: new Date(Date.now() + 3_600_000),
            exception_approved_by_membership_id:
              'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            exception_approved_at: new Date(),
          }),
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            environment: 'arc-testnet',
            chain_id: 5042002,
            asset_address: '0x0000000000000000000000000000000000000001',
            status: 'PENDING_REVIEW',
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [requestRow({ status: 'ACTIVATED', activated_at: new Date() })],
      })
      .mockResolvedValueOnce({ rows: [] });
    const service = serviceWithQuery(query);

    const result = await service.activate(context, requestRow().id);

    expect(result.status).toBe('ACTIVATED');
    const auditCall = (query.mock.calls as unknown[][]).find((call) =>
      Array.isArray(call[1])
        ? call[1].includes('vendor.payout_change_activated')
        : false,
    );
    expect(auditCall?.[1]).toEqual(
      expect.arrayContaining([expect.stringContaining('exceptionUsed')]),
    );
  });

  it('prevents the requester from approving a cooling-off exception', async () => {
    const query = jest.fn().mockResolvedValueOnce({
      rows: [
        requestRow({
          status: 'COOLING_OFF',
          cooling_off_until: new Date(Date.now() + 3_600_000),
          requested_by_membership_id: context.membershipId,
        }),
      ],
    });

    await expect(
      serviceWithQuery(query).approveException(context, requestRow().id, {
        reason: 'Emergency payroll correction',
        expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects the change and restores the vendor to its active-address state', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({
        rows: [requestRow({ status: 'PENDING_APPROVAL' })],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          requestRow({
            status: 'REJECTED',
            rejected_reason: 'Vendor could not confirm the account',
          }),
        ],
      })
      .mockResolvedValueOnce({ rows: [] });
    const service = serviceWithQuery(query);

    const result = await service.reject(context, requestRow().id, {
      reason: 'Vendor could not confirm the account',
    });

    expect(result.status).toBe('REJECTED');
    expect((query.mock.calls as unknown[][])[2]?.[0]).toContain(
      "status='REJECTED'",
    );
    expect((query.mock.calls as unknown[][])[3]?.[0]).toContain(
      "status='VERIFIED_ACTIVE'",
    );
  });

  it('cancels an in-flight change and releases the pending address', async () => {
    const cancelled = requestRow({
      status: 'CANCELLED',
      cancelled_reason: 'Vendor withdrew the request',
      cancelled_by_membership_id: context.membershipId,
      cancelled_at: new Date(),
    });
    const query = jest
      .fn()
      .mockResolvedValueOnce({
        rows: [requestRow({ status: 'PENDING_APPROVAL' })],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [cancelled] })
      .mockResolvedValueOnce({ rows: [] });
    const service = serviceWithQuery(query);

    const result = await service.cancel(context, requestRow().id, {
      reason: 'Vendor withdrew the request',
    });

    expect(result.status).toBe('CANCELLED');
    expect((query.mock.calls as unknown[][])[1]?.[0]).toContain(
      "status='CANCELLED'",
    );
    expect((query.mock.calls as unknown[][])[2]?.[0]).toContain(
      "status='REJECTED'",
    );
  });

  it('lists only cooling-off changes in expiry order for finance', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({
        rows: [
          requestRow({
            status: 'COOLING_OFF',
            cooling_off_until: new Date('2026-12-10T10:00:00Z'),
          }),
        ],
      })
      .mockResolvedValueOnce({ rows: [] });
    const service = serviceWithQuery(query);

    const result = await service.coolingOffQueue(context);

    expect(result[0]?.status).toBe('COOLING_OFF');
    expect((query.mock.calls as unknown[][])[0]?.[0]).toContain(
      "status='COOLING_OFF'",
    );
  });

  it('exports the request and its audit events', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({
        rows: [
          requestRow({
            status: 'REJECTED',
            rejected_reason: 'Vendor could not confirm the account',
          }),
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
            event_type: 'vendor.payout_change_rejected',
            actor_user_id: context.userId,
            actor_membership_id: context.membershipId,
            payload: { reason: 'Vendor could not confirm the account' },
            created_at: new Date('2026-12-08T12:00:00Z'),
          },
        ],
      });
    const service = serviceWithQuery(query);

    const result = await service.exportAudit(context, requestRow().id);

    expect(result.request.status).toBe('REJECTED');
    expect(result.events).toHaveLength(1);
    expect(result.events[0]?.eventType).toBe('vendor.payout_change_rejected');
  });
});
