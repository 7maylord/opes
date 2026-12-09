import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  DatabaseService,
  TenantDatabase,
} from '../../core/database/database.service';
import { TenantContext } from '../../core/database/tenant-context';
import { PaymentExecutionService } from './payment-execution.service';

const approvalRoles = ['OWNER', 'ADMIN', 'APPROVER'] as const;
type ApprovalRole = (typeof approvalRoles)[number];

interface DecisionRow {
  id: string;
  decision_version: number;
  source_version_id: string;
  amount_atomic: string;
  destination_address: string;
  context_hash: string;
  policy_snapshot_hash: string;
  derived_action: string;
  payment_mode: string;
  route_environment: string;
  route_chain_id: number;
  route_asset_symbol: string;
  expires_at: Date;
  has_block: boolean;
  has_execution: boolean;
  has_active_run: boolean;
}

interface RuleRow {
  id: string;
  required_approvals: number;
  approver_roles: string[];
  exclude_preparer: boolean;
}

interface RunRow {
  id: string;
  status: string;
  run_hash: string | null;
  total_amount_atomic: string;
  asset_symbol: string;
  route_environment: string;
  route_chain_id: number;
  required_approvals: number;
  approver_roles: string[];
  exclude_preparer: boolean;
  approval_rule_id: string | null;
  prepared_by_membership_id: string;
  submitted_at: Date | null;
  approved_at: Date | null;
  cancelled_at: Date | null;
  rejected_reason: string | null;
  rejected_by_membership_id: string | null;
  rejected_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface RunSummaryRow extends RunRow {
  item_count: number;
  approval_count: number;
}

interface RunItemRow {
  id: string;
  decision_id: string;
  amount_atomic: string;
  status: string;
  execution_id: string | null;
  failure_reason: string | null;
  created_at: Date;
}

interface RunApprovalRow {
  id: string;
  approver_membership_id: string;
  role: string;
  approved_at: Date;
}

interface DecisionApprovalSourceRow {
  decision_id: string;
  decision_version: number;
  source_version_id: string;
  amount_atomic: string;
  destination_address: string;
  context_hash: string;
  policy_snapshot_hash: string;
  expires_at: Date;
  has_block: boolean;
  has_execution: boolean;
}

interface RunHashItemRow {
  decision_id: string;
  decision_version: number;
  source_version_id: string;
  amount_atomic: string;
  destination_address: string;
  context_hash: string;
  policy_snapshot_hash: string;
  decision_expires_at: Date;
}

export interface PaymentRunHashItem {
  decisionId: string;
  decisionVersion: number;
  sourceVersionId: string;
  amountAtomic: string;
  destinationAddress: string;
  contextHash: string;
  policySnapshotHash: string;
  expiresAt: string;
}

export interface PaymentRunHashInput {
  organizationId: string;
  runId: string;
  totalAmountAtomic: string;
  assetSymbol: string;
  routeEnvironment: string;
  routeChainId: number;
  preparedByMembershipId: string;
  approvalRuleId: string | null;
  requiredApprovals: number;
  approverRoles: string[];
  excludePreparer: boolean;
  items: PaymentRunHashItem[];
}

export interface CreatePaymentRunRequest {
  decisionIds: string[];
}

export interface RejectPaymentRunRequest {
  reason: string;
}

interface AuditEventRow {
  id: string;
  event_type: string;
  actor_user_id: string | null;
  actor_membership_id: string | null;
  payload: Record<string, unknown>;
  created_at: Date;
}

interface ExecutionAuditRow {
  id: string;
  decision_id: string;
  status: string;
  requested_by_membership_id: string;
  requested_at: Date;
  updated_at: Date;
  failure_reason: string | null;
}

export interface PaymentRunItemResponse {
  id: string;
  decisionId: string;
  amountAtomic: string;
  status: string;
  executionId: string | null;
  failureReason: string | null;
  createdAt: string;
}

export interface PaymentRunApprovalResponse {
  id: string;
  approverMembershipId: string;
  role: string;
  approvedAt: string;
}

export interface PaymentRunResponse {
  id: string;
  status: string;
  runHash: string | null;
  totalAmountAtomic: string;
  assetSymbol: string;
  routeEnvironment: string;
  routeChainId: number;
  requiredApprovals: number;
  approverRoles: string[];
  excludePreparer: boolean;
  approvalRuleId: string | null;
  preparedByMembershipId: string;
  submittedAt: string | null;
  approvedAt: string | null;
  cancelledAt: string | null;
  rejectedReason: string | null;
  rejectedByMembershipId: string | null;
  rejectedAt: string | null;
  createdAt: string;
  updatedAt: string;
  items: PaymentRunItemResponse[];
  approvals: PaymentRunApprovalResponse[];
}

export interface PaymentRunSummary {
  id: string;
  status: string;
  runHash: string | null;
  totalAmountAtomic: string;
  assetSymbol: string;
  routeEnvironment: string;
  routeChainId: number;
  requiredApprovals: number;
  itemCount: number;
  approvalCount: number;
  createdAt: string;
  updatedAt: string;
}

@Injectable()
export class PaymentRunService {
  constructor(
    private readonly database: DatabaseService,
    private readonly executions: PaymentExecutionService,
  ) {}

  async create(
    context: TenantContext,
    input: CreatePaymentRunRequest,
  ): Promise<PaymentRunResponse> {
    requirePrepareRole(context);
    const decisionIds = normalizeDecisionIds(input.decisionIds);

    return this.database.withTenant(context, async (database) => {
      const decisions = await database.query<DecisionRow>(
        `
          SELECT decision.id, decision.decision_version,
            decision.source_version_id,
            decision.amount_atomic::text AS amount_atomic,
            decision.destination_address, decision.context_hash,
            decision.policy_snapshot_hash,
            decision.derived_action, decision.payment_mode,
            decision.route_environment, decision.route_chain_id,
            decision.route_asset_symbol, decision.expires_at,
            EXISTS (
              SELECT 1 FROM jsonb_array_elements(decision.checks) AS check_item
               WHERE check_item->>'status'='BLOCK'
            ) AS has_block,
            EXISTS (
              SELECT 1 FROM opes.payment_executions AS execution
               WHERE execution.organization_id=decision.organization_id
                 AND execution.decision_id=decision.id
            ) AS has_execution,
            EXISTS (
              SELECT 1
                FROM opes.payment_run_items AS item
                JOIN opes.payment_runs AS run
                  ON run.organization_id=item.organization_id
                 AND run.id=item.run_id
               WHERE item.organization_id=decision.organization_id
                 AND item.decision_id=decision.id
                 AND run.status IN ('DRAFT','PENDING_APPROVAL','APPROVED','EXECUTING','PARTIAL')
            ) AS has_active_run
          FROM opes.payment_decisions AS decision
          WHERE decision.organization_id=$1
            AND decision.id=ANY($2::uuid[])
          FOR UPDATE OF decision
        `,
        [context.organizationId, decisionIds],
      );
      if (decisions.rows.length !== decisionIds.length) {
        throw new NotFoundException(
          'One or more payment decisions were not found',
        );
      }

      const now = Date.now();
      for (const decision of decisions.rows) {
        if (
          decision.derived_action !== 'PAY' &&
          decision.derived_action !== 'ESCALATE'
        ) {
          throw new ConflictException(
            'Only payable decisions can be added to a payment run',
          );
        }
        if (decision.payment_mode !== 'DIRECT') {
          throw new ConflictException(
            'Payment runs currently support direct payments only',
          );
        }
        if (decision.expires_at.getTime() <= now) {
          throw new ConflictException(
            'Expired decisions cannot be added to a payment run',
          );
        }
        if (decision.has_block) {
          throw new ConflictException(
            'Blocked decisions cannot be added to a payment run',
          );
        }
        if (decision.has_execution) {
          throw new ConflictException(
            'A decision has already been submitted for execution',
          );
        }
        if (decision.has_active_run) {
          throw new ConflictException(
            'A decision already belongs to an active payment run',
          );
        }
      }

      const first = decisions.rows[0];
      if (first === undefined) {
        throw new BadRequestException(
          'decisionIds must include at least one decision',
        );
      }
      if (
        decisions.rows.some(
          (decision) =>
            decision.route_environment !== first.route_environment ||
            decision.route_chain_id !== first.route_chain_id ||
            decision.route_asset_symbol !== first.route_asset_symbol,
        )
      ) {
        throw new BadRequestException(
          'All decisions in a payment run must use one route',
        );
      }

      const total = decisions.rows.reduce(
        (sum, decision) => sum + BigInt(decision.amount_atomic),
        0n,
      );
      const inserted = await database.query<RunRow>(
        `
          INSERT INTO opes.payment_runs(
            organization_id,total_amount_atomic,asset_symbol,
            route_environment,route_chain_id,prepared_by_membership_id
          )
          VALUES($1,$2,$3,$4,$5,$6)
          RETURNING id,status,run_hash,
            total_amount_atomic::text AS total_amount_atomic,
            asset_symbol,route_environment,route_chain_id,required_approvals,
            approver_roles,exclude_preparer,approval_rule_id,
            prepared_by_membership_id,submitted_at,approved_at,cancelled_at,
            rejected_reason,rejected_by_membership_id,rejected_at,
            created_at,updated_at
        `,
        [
          context.organizationId,
          total.toString(),
          first.route_asset_symbol,
          first.route_environment,
          first.route_chain_id,
          context.membershipId,
        ],
      );
      const run = inserted.rows[0];
      if (run === undefined) {
        throw new ConflictException('Payment run was not created');
      }

      await database.query(
        `
          INSERT INTO opes.payment_run_items(
            organization_id,run_id,decision_id,amount_atomic,decision_version,
            source_version_id,destination_address,context_hash,
            policy_snapshot_hash,decision_expires_at
          )
          SELECT $1,$2,item.decision_id,item.amount_atomic,item.decision_version,
            item.source_version_id,item.destination_address,item.context_hash,
            item.policy_snapshot_hash,item.decision_expires_at
          FROM unnest(
            $3::uuid[],$4::bigint[],$5::integer[],$6::uuid[],$7::text[],
            $8::text[],$9::text[],$10::timestamptz[]
          ) AS item(
            decision_id,amount_atomic,decision_version,source_version_id,
            destination_address,context_hash,policy_snapshot_hash,
            decision_expires_at
          )
        `,
        [
          context.organizationId,
          run.id,
          decisions.rows.map((decision) => decision.id),
          decisions.rows.map((decision) => decision.amount_atomic),
          decisions.rows.map((decision) => decision.decision_version),
          decisions.rows.map((decision) => decision.source_version_id),
          decisions.rows.map((decision) => decision.destination_address),
          decisions.rows.map((decision) => decision.context_hash),
          decisions.rows.map((decision) => decision.policy_snapshot_hash),
          decisions.rows.map((decision) => decision.expires_at.toISOString()),
        ],
      );

      const response = await readRunDetail(
        database,
        context.organizationId,
        run.id,
      );
      await recordRunAudit(database, context, 'payment_run.created', run.id, {
        itemCount: decisions.rows.length,
        totalAmountAtomic: total.toString(),
      });
      return response;
    });
  }

  async list(context: TenantContext): Promise<PaymentRunSummary[]> {
    return this.database.withTenant(context, async (database) => {
      const result = await database.query<RunSummaryRow>(
        `
          SELECT run.id,run.status,run.run_hash,
            run.total_amount_atomic::text AS total_amount_atomic,
            run.asset_symbol,run.route_environment,run.route_chain_id,
            run.required_approvals,run.approver_roles,run.exclude_preparer,
            run.approval_rule_id,run.prepared_by_membership_id,
            run.submitted_at,run.approved_at,run.cancelled_at,
            run.created_at,run.updated_at,
            (SELECT count(*)::int FROM opes.payment_run_items item
              WHERE item.organization_id=run.organization_id AND item.run_id=run.id) AS item_count,
            (SELECT count(*)::int FROM opes.payment_run_approvals approval
              WHERE approval.organization_id=run.organization_id AND approval.run_id=run.id) AS approval_count
          FROM opes.payment_runs run
          WHERE run.organization_id=$1
          ORDER BY run.created_at DESC
          LIMIT 100
        `,
        [context.organizationId],
      );
      return result.rows.map((row) => ({
        id: row.id,
        status: row.status,
        runHash: row.run_hash,
        totalAmountAtomic: row.total_amount_atomic,
        assetSymbol: row.asset_symbol,
        routeEnvironment: row.route_environment,
        routeChainId: row.route_chain_id,
        requiredApprovals: row.required_approvals,
        itemCount: row.item_count,
        approvalCount: row.approval_count,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
      }));
    });
  }

  async get(
    context: TenantContext,
    runId: string,
  ): Promise<PaymentRunResponse> {
    const id = requireUuid(runId, 'runId');
    return this.database.withTenant(context, (database) =>
      readRunDetail(database, context.organizationId, id),
    );
  }

  async submit(
    context: TenantContext,
    runId: string,
  ): Promise<PaymentRunResponse> {
    requirePrepareRole(context);
    const id = requireUuid(runId, 'runId');

    return this.database.withTenant(context, async (database) => {
      const run = await lockRun(database, context.organizationId, id);
      if (run.status !== 'DRAFT') {
        throw new ConflictException('Only draft payment runs can be submitted');
      }
      const rule = await findApprovalRule(
        database,
        context.organizationId,
        BigInt(run.total_amount_atomic),
      );
      const requiredApprovals = rule?.required_approvals ?? 1;
      const roles = rule?.approver_roles ?? [...approvalRoles];
      const excludePreparer = rule?.exclude_preparer ?? false;
      const eligible = await database.query<{ count: number }>(
        `
          SELECT count(*)::int AS count
          FROM opes.organization_memberships
          WHERE organization_id=$1 AND status='ACTIVE'
            AND role=ANY($2::text[])
            AND ($3=false OR id<>$4)
        `,
        [
          context.organizationId,
          roles,
          excludePreparer,
          run.prepared_by_membership_id,
        ],
      );
      if ((eligible.rows[0]?.count ?? 0) < requiredApprovals) {
        throw new ConflictException(
          'Not enough eligible approvers for the matching approval rule',
        );
      }

      const itemSnapshots = await database.query<RunHashItemRow>(
        `
          SELECT decision_id,decision_version,source_version_id,
            amount_atomic::text AS amount_atomic,destination_address,context_hash,
            policy_snapshot_hash,decision_expires_at
          FROM opes.payment_run_items
          WHERE organization_id=$1 AND run_id=$2
          ORDER BY decision_id ASC
        `,
        [context.organizationId, id],
      );
      if (itemSnapshots.rows.length === 0) {
        throw new ConflictException('Payment run has no items to approve');
      }
      const snapshotTotal = itemSnapshots.rows.reduce(
        (sum, item) => sum + BigInt(item.amount_atomic),
        0n,
      );
      if (snapshotTotal.toString() !== run.total_amount_atomic) {
        throw new ConflictException(
          'Payment run total does not match its item snapshots',
        );
      }
      const runHash = computePaymentRunHash({
        organizationId: context.organizationId,
        runId: run.id,
        totalAmountAtomic: run.total_amount_atomic,
        assetSymbol: run.asset_symbol,
        routeEnvironment: run.route_environment,
        routeChainId: run.route_chain_id,
        preparedByMembershipId: run.prepared_by_membership_id,
        approvalRuleId: rule?.id ?? null,
        requiredApprovals,
        approverRoles: roles,
        excludePreparer,
        items: itemSnapshots.rows.map((item) => ({
          decisionId: item.decision_id,
          decisionVersion: item.decision_version,
          sourceVersionId: item.source_version_id,
          amountAtomic: item.amount_atomic,
          destinationAddress: item.destination_address,
          contextHash: item.context_hash,
          policySnapshotHash: item.policy_snapshot_hash,
          expiresAt: item.decision_expires_at.toISOString(),
        })),
      });

      await database.query(
        `
          UPDATE opes.payment_runs
             SET status='PENDING_APPROVAL',approval_rule_id=$3,
                 required_approvals=$4,approver_roles=$5,exclude_preparer=$6,
                 run_hash=$7,submitted_at=now(),updated_at=now()
           WHERE organization_id=$1 AND id=$2
        `,
        [
          context.organizationId,
          id,
          rule?.id ?? null,
          requiredApprovals,
          roles,
          excludePreparer,
          runHash,
        ],
      );
      const response = await readRunDetail(
        database,
        context.organizationId,
        id,
      );
      await recordRunAudit(database, context, 'payment_run.submitted', id, {
        runHash,
        requiredApprovals,
        approverRoles: roles,
        excludePreparer,
        itemCount: itemSnapshots.rows.length,
        totalAmountAtomic: snapshotTotal.toString(),
      });
      return response;
    });
  }

  async approve(
    context: TenantContext,
    runId: string,
  ): Promise<PaymentRunResponse> {
    if (!approvalRoles.includes(context.role as ApprovalRole)) {
      throw new ForbiddenException(
        'Only owners, admins and approvers can approve payment runs',
      );
    }
    const id = requireUuid(runId, 'runId');

    return this.database.withTenant(context, async (database) => {
      const run = await lockRun(database, context.organizationId, id);
      if (run.status !== 'PENDING_APPROVAL') {
        throw new ConflictException(
          'Only submitted payment runs can be approved',
        );
      }
      if (run.run_hash === null) {
        throw new ConflictException('Payment run has no approval hash');
      }
      if (
        run.exclude_preparer &&
        run.prepared_by_membership_id === context.membershipId
      ) {
        throw new ForbiddenException(
          'The preparer cannot approve this payment run',
        );
      }
      if (!run.approver_roles.includes(context.role)) {
        throw new ForbiddenException(
          'This role cannot approve the payment run',
        );
      }

      await database.query(
        `
          INSERT INTO opes.payment_run_approvals(
            organization_id,run_id,approver_membership_id,role
          )
          VALUES($1,$2,$3,$4)
          ON CONFLICT(organization_id,run_id,approver_membership_id) DO NOTHING
        `,
        [context.organizationId, id, context.membershipId, context.role],
      );
      const count = await database.query<{ count: number }>(
        `
          SELECT count(*)::int AS count FROM opes.payment_run_approvals
          WHERE organization_id=$1 AND run_id=$2
        `,
        [context.organizationId, id],
      );

      if ((count.rows[0]?.count ?? 0) >= run.required_approvals) {
        await materializeDecisionApprovals(
          database,
          context,
          id,
          context.membershipId,
        );
        await database.query(
          `
            UPDATE opes.payment_runs
               SET status='APPROVED',approved_at=now(),updated_at=now()
             WHERE organization_id=$1 AND id=$2
          `,
          [context.organizationId, id],
        );
      }
      const response = await readRunDetail(
        database,
        context.organizationId,
        id,
      );
      await recordRunAudit(
        database,
        context,
        'payment_run.approval_recorded',
        id,
        {
          approvalCount: count.rows[0]?.count ?? 0,
          requiredApprovals: run.required_approvals,
          completed: response.status === 'APPROVED',
        },
      );
      return response;
    });
  }

  async reject(
    context: TenantContext,
    runId: string,
    input: RejectPaymentRunRequest,
  ): Promise<PaymentRunResponse> {
    if (!approvalRoles.includes(context.role as ApprovalRole)) {
      throw new ForbiddenException(
        'Only owners, admins and approvers can reject payment runs',
      );
    }
    const id = requireUuid(runId, 'runId');
    const reason = requireText(input.reason, 'reason', 3, 500);

    return this.database.withTenant(context, async (database) => {
      const run = await lockRun(database, context.organizationId, id);
      if (run.status !== 'PENDING_APPROVAL') {
        throw new ConflictException(
          'Only submitted payment runs can be rejected',
        );
      }
      await database.query(
        `
          UPDATE opes.payment_runs
             SET status='REJECTED',rejected_reason=$3,
                 rejected_by_membership_id=$4,rejected_at=now(),updated_at=now()
           WHERE organization_id=$1 AND id=$2
        `,
        [context.organizationId, id, reason, context.membershipId],
      );
      const response = await readRunDetail(
        database,
        context.organizationId,
        id,
      );
      await recordRunAudit(database, context, 'payment_run.rejected', id, {
        reason,
        runHash: run.run_hash,
      });
      return response;
    });
  }

  async exportAudit(
    context: TenantContext,
    runId: string,
  ): Promise<{
    schemaVersion: number;
    exportedAt: string;
    run: PaymentRunResponse;
    executions: Array<{
      id: string;
      decisionId: string;
      status: string;
      requestedByMembershipId: string;
      requestedAt: string;
      updatedAt: string;
      failureReason: string | null;
    }>;
    events: Array<{
      id: string;
      eventType: string;
      actorUserId: string | null;
      actorMembershipId: string | null;
      payload: Record<string, unknown>;
      createdAt: string;
    }>;
  }> {
    if (!approvalRoles.includes(context.role as ApprovalRole)) {
      throw new ForbiddenException(
        'Only owners, admins and approvers can export payment-run audits',
      );
    }
    const id = requireUuid(runId, 'runId');

    return this.database.withTenant(context, async (database) => {
      const run = await readRunDetail(database, context.organizationId, id);
      const events = await database.query<AuditEventRow>(
        `
          SELECT id,event_type,actor_user_id,actor_membership_id,payload,
            created_at
          FROM opes.audit_events
          WHERE organization_id=$1 AND subject_type='PAYMENT_RUN'
            AND subject_id=$2
          ORDER BY created_at ASC,id ASC
        `,
        [context.organizationId, id],
      );
      const executions = await database.query<ExecutionAuditRow>(
        `
          SELECT execution.id,item.decision_id,execution.status,
            execution.requested_by_membership_id,execution.requested_at,
            execution.updated_at,execution.failure_reason
          FROM opes.payment_executions AS execution
          JOIN opes.payment_run_items AS item
            ON item.organization_id=execution.organization_id
           AND item.decision_id=execution.decision_id
          WHERE item.organization_id=$1 AND item.run_id=$2
          ORDER BY execution.requested_at ASC
        `,
        [context.organizationId, id],
      );
      return {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        run,
        executions: executions.rows.map((execution) => ({
          id: execution.id,
          decisionId: execution.decision_id,
          status: execution.status,
          requestedByMembershipId: execution.requested_by_membership_id,
          requestedAt: execution.requested_at.toISOString(),
          updatedAt: execution.updated_at.toISOString(),
          failureReason: execution.failure_reason,
        })),
        events: events.rows.map((event) => ({
          id: event.id,
          eventType: event.event_type,
          actorUserId: event.actor_user_id,
          actorMembershipId: event.actor_membership_id,
          payload: event.payload,
          createdAt: event.created_at.toISOString(),
        })),
      };
    });
  }

  async execute(
    context: TenantContext,
    runId: string,
  ): Promise<PaymentRunResponse> {
    if (!approvalRoles.includes(context.role as ApprovalRole)) {
      throw new ForbiddenException(
        'Only owners, admins and approvers can execute payment runs',
      );
    }
    const id = requireUuid(runId, 'runId');
    const items = await this.database.withTenant(context, async (database) => {
      const run = await lockRun(database, context.organizationId, id);
      const retryable =
        run.status === 'PARTIAL' ||
        (run.status === 'EXECUTING' &&
          run.updated_at.getTime() < Date.now() - 5 * 60_000);
      if (run.status !== 'APPROVED' && !retryable) {
        throw new ConflictException(
          'Payment run is not approved for execution',
        );
      }
      const due = await database.query<RunItemRow>(
        `
            SELECT id,decision_id,amount_atomic::text AS amount_atomic,status,
              execution_id,failure_reason,created_at
            FROM opes.payment_run_items
            WHERE organization_id=$1 AND run_id=$2 AND status IN ('PENDING','FAILED')
            ORDER BY created_at ASC
          `,
        [context.organizationId, id],
      );
      if (due.rows.length === 0) {
        throw new ConflictException('Payment run has no items to execute');
      }
      await database.query(
        `
            UPDATE opes.payment_runs
               SET status='EXECUTING',updated_at=now()
             WHERE organization_id=$1 AND id=$2
          `,
        [context.organizationId, id],
      );
      return due.rows;
    });

    let queued = 0;
    let failed = 0;
    for (const item of items) {
      try {
        const execution = await this.executions.requestDecisionExecution(
          context,
          item.decision_id,
        );
        await this.database.withTenant(context, (database) =>
          database.query(
            `
              UPDATE opes.payment_run_items
                 SET status='QUEUED',execution_id=$3,failure_reason=NULL,updated_at=now()
               WHERE organization_id=$1 AND id=$2
            `,
            [context.organizationId, item.id, execution.id],
          ),
        );
        queued += 1;
      } catch (error) {
        await this.database.withTenant(context, (database) =>
          database.query(
            `
              UPDATE opes.payment_run_items
                 SET status='FAILED',failure_reason=$3,updated_at=now()
               WHERE organization_id=$1 AND id=$2
            `,
            [context.organizationId, item.id, failureMessage(error)],
          ),
        );
        failed += 1;
      }
    }

    await this.database.withTenant(context, (database) =>
      database.query(
        `
          UPDATE opes.payment_runs
             SET status=$3,updated_at=now()
           WHERE organization_id=$1 AND id=$2
        `,
        [
          context.organizationId,
          id,
          queued > 0 && failed === 0 ? 'QUEUED' : 'PARTIAL',
        ],
      ),
    );
    const response = await this.get(context, id);
    await this.database.withTenant(context, (database) =>
      recordRunAudit(database, context, 'payment_run.executed', id, {
        queued,
        failed,
      }),
    );
    return response;
  }

  async cancel(
    context: TenantContext,
    runId: string,
  ): Promise<PaymentRunResponse> {
    requirePrepareRole(context);
    const id = requireUuid(runId, 'runId');

    return this.database.withTenant(context, async (database) => {
      const run = await lockRun(database, context.organizationId, id);
      if (!['DRAFT', 'PENDING_APPROVAL'].includes(run.status)) {
        throw new ConflictException(
          'Only draft or pending payment runs can be cancelled',
        );
      }
      await database.query(
        `
          UPDATE opes.payment_runs
             SET status='CANCELLED',cancelled_at=now(),updated_at=now()
           WHERE organization_id=$1 AND id=$2
        `,
        [context.organizationId, id],
      );
      const response = await readRunDetail(
        database,
        context.organizationId,
        id,
      );
      await recordRunAudit(database, context, 'payment_run.cancelled', id, {});
      return response;
    });
  }
}

async function lockRun(
  database: TenantDatabase,
  organizationId: string,
  runId: string,
): Promise<RunRow> {
  const result = await database.query<RunRow>(
    `
      SELECT id,status,run_hash,
        total_amount_atomic::text AS total_amount_atomic,
        asset_symbol,route_environment,route_chain_id,required_approvals,
        approver_roles,exclude_preparer,approval_rule_id,
        prepared_by_membership_id,submitted_at,approved_at,cancelled_at,
        rejected_reason,rejected_by_membership_id,rejected_at,
        created_at,updated_at
      FROM opes.payment_runs
      WHERE organization_id=$1 AND id=$2
      FOR UPDATE
    `,
    [organizationId, runId],
  );
  const run = result.rows[0];
  if (run === undefined) throw new NotFoundException('Payment run not found');
  return run;
}

async function findApprovalRule(
  database: TenantDatabase,
  organizationId: string,
  amount: bigint,
): Promise<RuleRow | undefined> {
  const result = await database.query<RuleRow>(
    `
      SELECT id,required_approvals,approver_roles,exclude_preparer
      FROM opes.payment_approval_rules
      WHERE organization_id=$1 AND min_amount_atomic<=$2
        AND (max_amount_atomic IS NULL OR max_amount_atomic>=$2)
      ORDER BY min_amount_atomic DESC
      LIMIT 1
    `,
    [organizationId, amount.toString()],
  );
  return result.rows[0];
}

async function materializeDecisionApprovals(
  database: TenantDatabase,
  context: TenantContext,
  runId: string,
  approverMembershipId: string,
): Promise<void> {
  const items = await database.query<DecisionApprovalSourceRow>(
    `
      SELECT item.decision_id,decision.decision_version,decision.source_version_id,
        decision.amount_atomic::text AS amount_atomic,decision.destination_address,
        decision.context_hash,decision.policy_snapshot_hash,decision.expires_at,
        EXISTS (
          SELECT 1 FROM jsonb_array_elements(decision.checks) AS check_item
           WHERE check_item->>'status'='BLOCK'
        ) AS has_block,
        EXISTS (
          SELECT 1 FROM opes.payment_executions AS execution
           WHERE execution.organization_id=decision.organization_id
             AND execution.decision_id=decision.id
        ) AS has_execution
      FROM opes.payment_run_items AS item
      JOIN opes.payment_decisions AS decision
        ON decision.organization_id=item.organization_id
       AND decision.id=item.decision_id
      WHERE item.organization_id=$1 AND item.run_id=$2
      ORDER BY item.created_at ASC
    `,
    [context.organizationId, runId],
  );
  const now = Date.now();
  for (const item of items.rows) {
    if (
      item.has_block ||
      item.has_execution ||
      item.expires_at.getTime() <= now
    ) {
      throw new ConflictException(
        'A payment decision is no longer eligible for approval',
      );
    }
  }
  for (const item of items.rows) {
    await database.query(
      `
        INSERT INTO opes.payment_decision_approvals(
          organization_id,decision_id,decision_version,source_version_id,
          amount_atomic,destination_address,context_hash,policy_snapshot_hash,
          approved_by_membership_id,expires_at
        )
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT(organization_id,decision_id,status) DO NOTHING
      `,
      [
        context.organizationId,
        item.decision_id,
        item.decision_version,
        item.source_version_id,
        item.amount_atomic,
        item.destination_address,
        item.context_hash,
        item.policy_snapshot_hash,
        approverMembershipId,
        item.expires_at.toISOString(),
      ],
    );
  }
}

async function readRunDetail(
  database: TenantDatabase,
  organizationId: string,
  runId: string,
): Promise<PaymentRunResponse> {
  const runResult = await database.query<RunRow>(
    `
      SELECT id,status,run_hash,
        total_amount_atomic::text AS total_amount_atomic,
        asset_symbol,route_environment,route_chain_id,required_approvals,
        approver_roles,exclude_preparer,approval_rule_id,
        prepared_by_membership_id,submitted_at,approved_at,cancelled_at,
        rejected_reason,rejected_by_membership_id,rejected_at,
        created_at,updated_at
      FROM opes.payment_runs
      WHERE organization_id=$1 AND id=$2
    `,
    [organizationId, runId],
  );
  const run = runResult.rows[0];
  if (run === undefined) throw new NotFoundException('Payment run not found');
  const items = await database.query<RunItemRow>(
    `
      SELECT id,decision_id,amount_atomic::text AS amount_atomic,status,
        execution_id,failure_reason,created_at
      FROM opes.payment_run_items
      WHERE organization_id=$1 AND run_id=$2
      ORDER BY created_at ASC
    `,
    [organizationId, runId],
  );
  const approvals = await database.query<RunApprovalRow>(
    `
      SELECT id,approver_membership_id,role,approved_at
      FROM opes.payment_run_approvals
      WHERE organization_id=$1 AND run_id=$2
      ORDER BY approved_at ASC
    `,
    [organizationId, runId],
  );
  return {
    id: run.id,
    status: run.status,
    runHash: run.run_hash,
    totalAmountAtomic: run.total_amount_atomic,
    assetSymbol: run.asset_symbol,
    routeEnvironment: run.route_environment,
    routeChainId: run.route_chain_id,
    requiredApprovals: run.required_approvals,
    approverRoles: run.approver_roles,
    excludePreparer: run.exclude_preparer,
    approvalRuleId: run.approval_rule_id,
    preparedByMembershipId: run.prepared_by_membership_id,
    submittedAt: run.submitted_at?.toISOString() ?? null,
    approvedAt: run.approved_at?.toISOString() ?? null,
    cancelledAt: run.cancelled_at?.toISOString() ?? null,
    rejectedReason: run.rejected_reason,
    rejectedByMembershipId: run.rejected_by_membership_id,
    rejectedAt: run.rejected_at?.toISOString() ?? null,
    createdAt: run.created_at.toISOString(),
    updatedAt: run.updated_at.toISOString(),
    items: items.rows.map((item) => ({
      id: item.id,
      decisionId: item.decision_id,
      amountAtomic: item.amount_atomic,
      status: item.status,
      executionId: item.execution_id,
      failureReason: item.failure_reason,
      createdAt: item.created_at.toISOString(),
    })),
    approvals: approvals.rows.map((approval) => ({
      id: approval.id,
      approverMembershipId: approval.approver_membership_id,
      role: approval.role,
      approvedAt: approval.approved_at.toISOString(),
    })),
  };
}

export function computePaymentRunHash(input: PaymentRunHashInput): string {
  const payload = {
    version: 1,
    organizationId: input.organizationId,
    runId: input.runId,
    totalAmountAtomic: input.totalAmountAtomic,
    assetSymbol: input.assetSymbol,
    routeEnvironment: input.routeEnvironment,
    routeChainId: input.routeChainId,
    preparedByMembershipId: input.preparedByMembershipId,
    approvalRuleId: input.approvalRuleId,
    requiredApprovals: input.requiredApprovals,
    approverRoles: [...input.approverRoles].sort(),
    excludePreparer: input.excludePreparer,
    items: input.items
      .map((item) => ({
        ...item,
        destinationAddress: item.destinationAddress.toLowerCase(),
      }))
      .sort((left, right) => left.decisionId.localeCompare(right.decisionId)),
  };
  return `0x${createHash('sha256')
    .update(stableStringify(payload))
    .digest('hex')}`;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(
    ([left], [right]) => left.localeCompare(right),
  );
  return `{${entries
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`)
    .join(',')}}`;
}

function normalizeDecisionIds(value: unknown): string[] {
  if (!Array.isArray(value)) {
    throw new BadRequestException('decisionIds must be an array');
  }
  const ids = Array.from(
    new Set(value.map((item) => requireUuid(item, 'decisionIds'))),
  );
  if (ids.length === 0 || ids.length > 100) {
    throw new BadRequestException(
      'decisionIds must include between 1 and 100 decisions',
    );
  }
  return ids;
}

function requireUuid(value: unknown, field: string): string {
  if (
    typeof value !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  ) {
    throw new BadRequestException(`${field} must be a UUID`);
  }
  return value.toLowerCase();
}

function requirePrepareRole(context: TenantContext): void {
  if (context.role !== 'OWNER' && context.role !== 'ADMIN') {
    throw new ForbiddenException(
      'Only owners and admins can prepare payment runs',
    );
  }
}

function requireText(
  value: string | undefined,
  field: string,
  minimum: number,
  maximum: number,
): string {
  const text = value?.trim();
  if (text === undefined || text.length < minimum || text.length > maximum) {
    throw new BadRequestException(
      `${field} must be between ${minimum} and ${maximum} characters`,
    );
  }
  return text;
}

async function recordRunAudit(
  database: TenantDatabase,
  context: TenantContext,
  eventType: string,
  subjectId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  await database.query(
    `
      INSERT INTO opes.audit_events(
        organization_id,actor_user_id,actor_membership_id,event_type,
        subject_type,subject_id,payload
      )
      VALUES($1,$2,$3,$4,'PAYMENT_RUN',$5,$6::jsonb)
    `,
    [
      context.organizationId,
      context.userId,
      context.membershipId,
      eventType,
      subjectId,
      JSON.stringify(payload),
    ],
  );
}

function failureMessage(error: unknown): string {
  const message =
    error instanceof Error ? error.message : 'Payment execution failed';
  return message.slice(0, 500);
}
