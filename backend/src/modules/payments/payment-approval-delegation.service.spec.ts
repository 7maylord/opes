import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service';
import { TenantContext } from '../../core/database/tenant-context';
import { PaymentApprovalDelegationService } from './payment-approval-delegation.service';

const context: TenantContext = {
  organizationId: '11111111-1111-4111-8111-111111111111',
  userId: '22222222-2222-4222-8222-222222222222',
  membershipId: '33333333-3333-4333-8333-333333333333',
  role: 'OWNER',
  agentId: '44444444-4444-4444-8444-444444444444',
  requestId: 'delegation-test',
};

const delegatorMembershipId = '44444444-4444-4444-8444-444444444444';
const delegateMembershipId = '55555555-5555-4555-8555-555555555555';

function serviceWithQuery(query: jest.Mock): PaymentApprovalDelegationService {
  return new PaymentApprovalDelegationService({
    withTenant: (_context: TenantContext, work: (db: unknown) => unknown) =>
      work({ query }),
  } as unknown as DatabaseService);
}

const input = {
  delegatorMembershipId,
  delegateMembershipId,
  startsAt: '2026-12-09T10:00:00.000Z',
  endsAt: '2026-12-12T10:00:00.000Z',
  reason: 'Out of office',
};

function delegationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: '66666666-6666-4666-8666-666666666666',
    delegator_membership_id: delegatorMembershipId,
    delegate_membership_id: delegateMembershipId,
    starts_at: new Date('2026-12-09T10:00:00Z'),
    ends_at: new Date('2026-12-12T10:00:00Z'),
    reason: 'Out of office',
    status: 'ACTIVE',
    created_by_membership_id: context.membershipId,
    created_at: new Date('2026-12-09T09:00:00Z'),
    updated_at: new Date('2026-12-09T09:00:00Z'),
    ...overrides,
  };
}

describe('payment approval delegations', () => {
  it('rejects delegation to the same membership', async () => {
    await expect(
      serviceWithQuery(jest.fn()).create(context, {
        ...input,
        delegateMembershipId: delegatorMembershipId,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('requires both memberships to hold an approval role', async () => {
    const query = jest.fn().mockResolvedValueOnce({
      rows: [
        { id: delegatorMembershipId, role: 'OWNER' },
        { id: delegateMembershipId, role: 'OPERATOR_VIEWER' },
      ],
    });

    await expect(
      serviceWithQuery(query).create(context, input),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('creates an expiring delegation and records an audit event', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({
        rows: [
          { id: delegatorMembershipId, role: 'OWNER' },
          { id: delegateMembershipId, role: 'APPROVER' },
        ],
      })
      .mockResolvedValueOnce({ rows: [delegationRow()] })
      .mockResolvedValueOnce({ rows: [] });

    const delegation = await serviceWithQuery(query).create(context, input);

    expect(delegation.delegatorMembershipId).toBe(delegatorMembershipId);
    expect(delegation.status).toBe('ACTIVE');
    const auditCall = (query.mock.calls as unknown[][])[2];
    expect(auditCall?.[1]).toEqual(
      expect.arrayContaining(['payment_approval_delegation.created']),
    );
  });

  it('rejects missing memberships', async () => {
    await expect(
      serviceWithQuery(jest.fn().mockResolvedValueOnce({ rows: [] })).create(
        context,
        input,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('allows the delegator to revoke their own delegation', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({
        rows: [
          delegationRow({
            delegator_membership_id: context.membershipId,
          }),
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          delegationRow({
            delegator_membership_id: context.membershipId,
            status: 'REVOKED',
          }),
        ],
      })
      .mockResolvedValueOnce({ rows: [] });

    const delegation = await serviceWithQuery(query).revoke(
      { ...context, role: 'APPROVER' },
      delegationRow().id,
    );

    expect(delegation.status).toBe('REVOKED');
  });

  it('blocks unrelated members from revoking a delegation', async () => {
    const query = jest.fn().mockResolvedValueOnce({
      rows: [
        delegationRow({
          delegator_membership_id: '99999999-9999-4999-8999-999999999999',
        }),
      ],
    });

    await expect(
      serviceWithQuery(query).revoke(
        { ...context, role: 'APPROVER' },
        delegationRow().id,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
