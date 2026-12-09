import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import {
  DatabaseService,
  TenantDatabase,
} from '../../core/database/database.service';
import { TenantContext } from '../../core/database/tenant-context';
import { PaymentExecutionService } from './payment-execution.service';
import {
  computePaymentRunHash,
  PaymentRunService,
} from './payment-run.service';

const context: TenantContext = {
  organizationId: '11111111-1111-4111-8111-111111111111',
  userId: '22222222-2222-4222-8222-222222222222',
  membershipId: '33333333-3333-4333-8333-333333333333',
  role: 'OWNER',
  agentId: '44444444-4444-4444-8444-444444444444',
  requestId: 'request-1',
};

function serviceWithQuery(
  query: TenantDatabase['query'],
  executions: Partial<PaymentExecutionService> = {},
): PaymentRunService {
  const withTenant = jest.fn(
    (_context: TenantContext, work: (database: TenantDatabase) => unknown) =>
      work({ query }),
  );
  return new PaymentRunService(
    { withTenant } as unknown as DatabaseService,
    {
      requestDecisionExecution: jest.fn(),
      ...executions,
    } as unknown as PaymentExecutionService,
  );
}

function callArguments(query: jest.Mock, index: number): unknown[] {
  const call = (query.mock.calls as unknown[][])[index];
  return (call?.[1] as unknown[] | undefined) ?? [];
}

function callSql(query: jest.Mock, index: number): string {
  const call = (query.mock.calls as unknown[][])[index];
  return (call?.[0] as string | undefined) ?? '';
}

function runRow(overrides: Record<string, unknown> = {}) {
  return {
    id: '55555555-5555-4555-8555-555555555555',
    status: 'DRAFT',
    run_hash: `0x${'a'.repeat(64)}`,
    total_amount_atomic: '250',
    asset_symbol: 'USDC',
    route_environment: 'arc-testnet',
    route_chain_id: 5042002,
    required_approvals: 1,
    approver_roles: ['OWNER', 'ADMIN', 'APPROVER'],
    exclude_preparer: false,
    approval_rule_id: null,
    prepared_by_membership_id: context.membershipId,
    submitted_at: null,
    approved_at: null,
    cancelled_at: null,
    created_at: new Date('2026-12-02T10:00:00Z'),
    updated_at: new Date('2026-12-02T10:00:00Z'),
    ...overrides,
  };
}

function itemRow(overrides: Record<string, unknown> = {}) {
  return {
    id: '66666666-6666-4666-8666-666666666666',
    decision_id: '77777777-7777-4777-8777-777777777777',
    amount_atomic: '250',
    status: 'PENDING',
    execution_id: null,
    failure_reason: null,
    created_at: new Date('2026-12-02T10:00:00Z'),
    ...overrides,
  };
}

function decisionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: '77777777-7777-4777-8777-777777777777',
    decision_version: 1,
    source_version_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    amount_atomic: '250',
    destination_address: '0x0000000000000000000000000000000000000002',
    context_hash: 'b'.repeat(64),
    policy_snapshot_hash: 'c'.repeat(64),
    derived_action: 'ESCALATE',
    payment_mode: 'DIRECT',
    route_environment: 'arc-testnet',
    route_chain_id: 5042002,
    route_asset_symbol: 'USDC',
    expires_at: new Date(Date.now() + 86_400_000),
    has_block: false,
    has_execution: false,
    has_active_run: false,
    ...overrides,
  };
}

describe('payment runs', () => {
  it('creates a draft from eligible decisions and records the batch total', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({ rows: [decisionRow()] })
      .mockResolvedValueOnce({ rows: [runRow()] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [runRow()] })
      .mockResolvedValueOnce({ rows: [itemRow()] })
      .mockResolvedValueOnce({ rows: [] });
    const service = serviceWithQuery(query);

    const run = await service.create(context, {
      decisionIds: ['77777777-7777-4777-8777-777777777777'],
    });

    expect(run).toMatchObject({
      status: 'DRAFT',
      totalAmountAtomic: '250',
      items: [{ decisionId: '77777777-7777-4777-8777-777777777777' }],
    });
    expect(callArguments(query, 1)).toContain('250');
  });

  it('rejects blocked decisions before creating a run', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({ rows: [decisionRow({ has_block: true })] });
    const service = serviceWithQuery(query);

    await expect(
      service.create(context, {
        decisionIds: ['77777777-7777-4777-8777-777777777777'],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('rejects mixed routes because execution is route-scoped', async () => {
    const query = jest.fn().mockResolvedValueOnce({
      rows: [
        decisionRow(),
        decisionRow({
          id: '88888888-8888-4888-8888-888888888888',
          route_chain_id: 1,
        }),
      ],
    });
    const service = serviceWithQuery(query);

    await expect(
      service.create(context, {
        decisionIds: [
          '77777777-7777-4777-8777-777777777777',
          '88888888-8888-4888-8888-888888888888',
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('submits against the most specific matching approval rule', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({ rows: [runRow()] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: '99999999-9999-4999-8999-999999999999',
            required_approvals: 2,
            approver_roles: ['OWNER', 'ADMIN'],
            exclude_preparer: true,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ count: 2 }] })
      .mockResolvedValueOnce({
        rows: [
          {
            decision_id: '77777777-7777-4777-8777-777777777777',
            decision_version: 1,
            source_version_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            amount_atomic: '250',
            destination_address: '0x0000000000000000000000000000000000000002',
            context_hash: 'b'.repeat(64),
            policy_snapshot_hash: 'c'.repeat(64),
            decision_expires_at: new Date('2026-12-10T10:00:00Z'),
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          runRow({
            status: 'PENDING_APPROVAL',
            required_approvals: 2,
            approver_roles: ['OWNER', 'ADMIN'],
            exclude_preparer: true,
            run_hash: `0x${'e'.repeat(64)}`,
          }),
        ],
      })
      .mockResolvedValueOnce({ rows: [itemRow()] })
      .mockResolvedValueOnce({ rows: [] });
    const service = serviceWithQuery(query);

    const run = await service.submit(context, runRow().id);

    expect(run.status).toBe('PENDING_APPROVAL');
    expect(run.requiredApprovals).toBe(2);
    expect(run.runHash).toBe(`0x${'e'.repeat(64)}`);
    const update = callArguments(query, 4);
    expect(update.slice(0, 6)).toEqual([
      context.organizationId,
      runRow().id,
      '99999999-9999-4999-8999-999999999999',
      2,
      ['OWNER', 'ADMIN'],
      true,
    ]);
    expect(update[6]).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it('rejects submission when item snapshots disagree with the run total', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({ rows: [runRow()] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ count: 1 }] })
      .mockResolvedValueOnce({
        rows: [
          {
            decision_id: '77777777-7777-4777-8777-777777777777',
            decision_version: 1,
            source_version_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            amount_atomic: '249',
            destination_address: '0x0000000000000000000000000000000000000002',
            context_hash: 'b'.repeat(64),
            policy_snapshot_hash: 'c'.repeat(64),
            decision_expires_at: new Date('2026-12-10T10:00:00Z'),
          },
        ],
      });
    const service = serviceWithQuery(query);

    await expect(service.submit(context, runRow().id)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('blocks submission when the rule cannot be satisfied', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({ rows: [runRow()] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ count: 0 }] });
    const service = serviceWithQuery(query);

    await expect(service.submit(context, runRow().id)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(query).toHaveBeenCalledTimes(3);
  });

  it('rejects approval when the run has no approval hash', async () => {
    const query = jest.fn().mockResolvedValueOnce({
      rows: [runRow({ status: 'PENDING_APPROVAL', run_hash: null })],
    });

    await expect(
      serviceWithQuery(query).approve(context, runRow().id),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('hashes item snapshots deterministically and changes with the destination', () => {
    const item = {
      decisionId: '77777777-7777-4777-8777-777777777777',
      decisionVersion: 1,
      sourceVersionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      amountAtomic: '250',
      destinationAddress: '0x0000000000000000000000000000000000000002',
      contextHash: 'b'.repeat(64),
      policySnapshotHash: 'c'.repeat(64),
      expiresAt: '2026-12-10T10:00:00.000Z',
    };
    const base = {
      organizationId: context.organizationId,
      runId: runRow().id,
      totalAmountAtomic: '250',
      assetSymbol: 'USDC',
      routeEnvironment: 'arc-testnet',
      routeChainId: 5042002,
      preparedByMembershipId: context.membershipId,
      approvalRuleId: null,
      requiredApprovals: 1,
      approverRoles: ['OWNER', 'ADMIN'],
      excludePreparer: false,
      items: [item],
    };

    const first = computePaymentRunHash(base);
    const reordered = computePaymentRunHash({
      ...base,
      approverRoles: ['ADMIN', 'OWNER'],
      items: [item],
    });
    const changed = computePaymentRunHash({
      ...base,
      items: [
        {
          ...item,
          destinationAddress: '0x0000000000000000000000000000000000000003',
        },
      ],
    });

    expect(first).toMatch(/^0x[0-9a-f]{64}$/);
    expect(reordered).toBe(first);
    expect(changed).not.toBe(first);
  });

  it('enforces preparer exclusion and configured approver roles', async () => {
    const preparedBySelf = jest.fn().mockResolvedValueOnce({
      rows: [runRow({ status: 'PENDING_APPROVAL', exclude_preparer: true })],
    });
    await expect(
      serviceWithQuery(preparedBySelf).approve(context, runRow().id),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const wrongRole = jest.fn().mockResolvedValueOnce({
      rows: [
        runRow({
          status: 'PENDING_APPROVAL',
          approver_roles: ['APPROVER'],
        }),
      ],
    });
    await expect(
      serviceWithQuery(wrongRole).approve(context, runRow().id),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('stays pending until the required number of distinct approvals is reached', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({
        rows: [runRow({ status: 'PENDING_APPROVAL', required_approvals: 2 })],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ count: 1 }] })
      .mockResolvedValueOnce({
        rows: [runRow({ status: 'PENDING_APPROVAL', required_approvals: 2 })],
      })
      .mockResolvedValueOnce({ rows: [itemRow()] })
      .mockResolvedValueOnce({ rows: [] });
    const service = serviceWithQuery(query);

    const run = await service.approve(context, runRow().id);

    expect(run.status).toBe('PENDING_APPROVAL');
  });

  it('materializes decision approvals when the run threshold is reached', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({
        rows: [runRow({ status: 'PENDING_APPROVAL' })],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ count: 1 }] })
      .mockResolvedValueOnce({
        rows: [
          {
            decision_id: '77777777-7777-4777-8777-777777777777',
            decision_version: 1,
            source_version_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            amount_atomic: '250',
            destination_address: '0x0000000000000000000000000000000000000002',
            context_hash: 'b'.repeat(64),
            policy_snapshot_hash: 'c'.repeat(64),
            expires_at: new Date(Date.now() + 86_400_000),
            has_block: false,
            has_execution: false,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [runRow({ status: 'APPROVED', approved_at: new Date() })],
      })
      .mockResolvedValueOnce({ rows: [itemRow()] })
      .mockResolvedValueOnce({ rows: [] });
    const service = serviceWithQuery(query);

    const run = await service.approve(context, runRow().id);

    expect(run.status).toBe('APPROVED');
    expect(callSql(query, 4)).toContain(
      'INSERT INTO opes.payment_decision_approvals',
    );
  });

  it('queues approved decisions and marks the run queued', async () => {
    const requestDecisionExecution = jest
      .fn()
      .mockResolvedValue({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
    const query = jest
      .fn()
      .mockResolvedValueOnce({ rows: [runRow({ status: 'APPROVED' })] })
      .mockResolvedValueOnce({ rows: [itemRow()] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [runRow({ status: 'QUEUED' })] })
      .mockResolvedValueOnce({ rows: [itemRow({ status: 'QUEUED' })] })
      .mockResolvedValueOnce({ rows: [] });
    const service = serviceWithQuery(query, { requestDecisionExecution });

    const run = await service.execute(context, runRow().id);

    expect(run.status).toBe('QUEUED');
    expect(requestDecisionExecution).toHaveBeenCalledWith(
      context,
      itemRow().decision_id,
    );
  });

  it('records a partial run when one item fails and leaves it retryable', async () => {
    const requestDecisionExecution = jest
      .fn()
      .mockRejectedValue(new Error('treasury unavailable'));
    const query = jest
      .fn()
      .mockResolvedValueOnce({ rows: [runRow({ status: 'APPROVED' })] })
      .mockResolvedValueOnce({ rows: [itemRow()] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [runRow({ status: 'PARTIAL' })] })
      .mockResolvedValueOnce({
        rows: [
          itemRow({ status: 'FAILED', failure_reason: 'treasury unavailable' }),
        ],
      })
      .mockResolvedValueOnce({ rows: [] });
    const service = serviceWithQuery(query, { requestDecisionExecution });

    const run = await service.execute(context, runRow().id);

    expect(run.status).toBe('PARTIAL');
    expect(run.items[0]?.failureReason).toBe('treasury unavailable');
  });

  it('rejects a submitted run and preserves the rejection reason', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({
        rows: [runRow({ status: 'PENDING_APPROVAL' })],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          runRow({
            status: 'REJECTED',
            rejected_reason: 'Duplicate vendor invoice',
            rejected_by_membership_id: context.membershipId,
            rejected_at: new Date('2026-12-09T10:00:00Z'),
          }),
        ],
      })
      .mockResolvedValueOnce({ rows: [itemRow()] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const service = serviceWithQuery(query);

    const run = await service.reject(context, runRow().id, {
      reason: 'Duplicate vendor invoice',
    });

    expect(run.status).toBe('REJECTED');
    expect(run.rejectedReason).toBe('Duplicate vendor invoice');
    expect(callSql(query, 1)).toContain("status='REJECTED'");
    expect(callArguments(query, 5)[3]).toBe('payment_run.rejected');
  });

  it('exports the run lifecycle with approvals and execution actors', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({ rows: [runRow({ status: 'QUEUED' })] })
      .mockResolvedValueOnce({
        rows: [
          itemRow({
            status: 'QUEUED',
            execution_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
          }),
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
            approver_membership_id: context.membershipId,
            role: 'OWNER',
            approved_at: new Date('2026-12-09T10:00:00Z'),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            event_type: 'payment_run.submitted',
            actor_user_id: context.userId,
            actor_membership_id: context.membershipId,
            payload: { runHash: `0x${'a'.repeat(64)}` },
            created_at: new Date('2026-12-09T09:59:00Z'),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
            decision_id: '77777777-7777-4777-8777-777777777777',
            status: 'PENDING',
            requested_by_membership_id: context.membershipId,
            requested_at: new Date('2026-12-09T10:01:00Z'),
            updated_at: new Date('2026-12-09T10:01:00Z'),
            failure_reason: null,
          },
        ],
      });
    const service = serviceWithQuery(query);

    const audit = await service.exportAudit(context, runRow().id);

    expect(audit.run.status).toBe('QUEUED');
    expect(audit.run.approvals).toHaveLength(1);
    expect(audit.events[0]?.eventType).toBe('payment_run.submitted');
    expect(audit.executions[0]?.requestedByMembershipId).toBe(
      context.membershipId,
    );
  });
});
