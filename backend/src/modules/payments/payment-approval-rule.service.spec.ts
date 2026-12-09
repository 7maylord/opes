import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service';
import { TenantContext } from '../../core/database/tenant-context';
import { PaymentApprovalRuleService } from './payment-approval-rule.service';

const context: TenantContext = {
  organizationId: '11111111-1111-4111-8111-111111111111',
  userId: '22222222-2222-4222-8222-222222222222',
  membershipId: '33333333-3333-4333-8333-333333333333',
  role: 'OWNER',
  agentId: '44444444-4444-4444-8444-444444444444',
  requestId: 'request-1',
};

function serviceWithQuery(query: jest.Mock): PaymentApprovalRuleService {
  return new PaymentApprovalRuleService({
    withTenant: (_context: TenantContext, work: (db: unknown) => unknown) =>
      work({ query }),
  } as unknown as DatabaseService);
}

function callArguments(query: jest.Mock, index: number): unknown[] {
  const call = (query.mock.calls as unknown[][])[index];
  return (call?.[1] as unknown[] | undefined) ?? [];
}

const input = {
  minAmountAtomic: '0',
  maxAmountAtomic: '1000000000',
  requiredApprovals: 2,
  approverRoles: ['OWNER', 'ADMIN'],
  excludePreparer: true,
};

describe('payment approval rules', () => {
  it('creates an amount-banded rule with distinct roles', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({
        rows: [
          {
            id: '55555555-5555-4555-8555-555555555555',
            min_amount_atomic: '0',
            max_amount_atomic: '1000000000',
            required_approvals: 2,
            approver_roles: ['OWNER', 'ADMIN'],
            exclude_preparer: true,
            vendor_risk_categories: ['LOW', 'STANDARD', 'HIGH'],
            legal_entities: [],
            departments: [],
            stages: null,
            created_at: new Date('2026-12-02T10:00:00Z'),
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] });

    const rule = await serviceWithQuery(query).create(context, input);

    expect(rule).toMatchObject({
      requiredApprovals: 2,
      approverRoles: ['OWNER', 'ADMIN'],
      excludePreparer: true,
      stages: [
        {
          order: 1,
          requiredApprovals: 2,
          approverRoles: ['OWNER', 'ADMIN'],
          excludePreparer: true,
        },
      ],
    });
    expect(callArguments(query, 0)).toEqual([
      context.organizationId,
      '0',
      '1000000000',
      2,
      ['OWNER', 'ADMIN'],
      true,
      ['LOW', 'STANDARD', 'HIGH'],
      [],
      [],
      context.membershipId,
    ]);
  });

  it('requires owner or admin configuration authority', async () => {
    await expect(
      serviceWithQuery(jest.fn()).create(
        { ...context, role: 'APPROVER' },
        input,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects empty or unsupported approver roles', async () => {
    await expect(
      serviceWithQuery(jest.fn()).create(context, {
        ...input,
        approverRoles: [],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      serviceWithQuery(jest.fn()).create(context, {
        ...input,
        approverRoles: ['OPERATOR_VIEWER'],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects overlapping minimum bands with a clear conflict', async () => {
    const query = jest
      .fn()
      .mockRejectedValueOnce(
        Object.assign(new Error('duplicate'), { code: '23505' }),
      );

    await expect(
      serviceWithQuery(query).create(context, input),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
