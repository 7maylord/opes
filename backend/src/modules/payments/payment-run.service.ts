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
import { LiquidityService } from '../treasury/liquidity.service';

const approvalRoles = ['OWNER', 'ADMIN', 'APPROVER'] as const;
type ApprovalRole = (typeof approvalRoles)[number];

interface DecisionRow {
  id: string;
  source_id: string;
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
  vendor_id: string;
  vendor_risk_category: string;
  expires_at: Date;
  has_block: boolean;
  has_execution: boolean;
  has_active_run: boolean;
}

interface PreviewDecisionRow extends DecisionRow {
  vendor_name: string;
  invoice_number: string;
  address_status: string;
}

interface RemittanceRow {
  item_id: string;
  decision_id: string;
  invoice_number: string;
  vendor_id: string;
  vendor_name: string;
  amount_atomic: string;
  asset_symbol: string;
  destination_address: string;
  item_status: string;
  execution_id: string | null;
  execution_status: string | null;
  transaction_hash: string | null;
  advice_delivery_id: string | null;
  advice_status: string | null;
  advice_recipient_email: string | null;
  advice_sent_at: Date | null;
  advice_failure_reason: string | null;
}

interface RuleRow {
  id: string;
  required_approvals: number;
  approver_roles: string[];
  exclude_preparer: boolean;
  vendor_risk_categories: string[];
  legal_entities: string[];
  departments: string[];
}

interface RuleStageRow {
  stage_order: number;
  required_approvals: number;
  approver_roles: string[];
  exclude_preparer: boolean;
}

interface ApprovalStageSnapshot {
  order: number;
  requiredApprovals: number;
  approverRoles: string[];
  excludePreparer: boolean;
}

interface RunRow {
  id: string;
  status: string;
  run_hash: string | null;
  total_amount_atomic: string;
  asset_symbol: string;
  route_environment: string;
  route_chain_id: number;
  legal_entity: string | null;
  department: string | null;
  vendor_risk_category: string;
  required_approvals: number;
  approver_roles: string[];
  exclude_preparer: boolean;
  approval_rule_id: string | null;
  approval_stages: ApprovalStageSnapshot[];
  current_approval_stage: number;
  approval_expires_at: Date | null;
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
  stage_order: number;
  delegated_to_membership_id: string | null;
  delegation_id: string | null;
  approved_at: Date;
}

interface DelegationLookupRow {
  id: string;
  approver_membership_id: string;
  role: string;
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
  legalEntity?: string | null;
  department?: string | null;
  vendorRiskCategory?: string;
  approvalStages?: ApprovalStageSnapshot[];
  items: PaymentRunHashItem[];
}

export interface CreatePaymentRunRequest {
  decisionIds: string[];
  legalEntity?: string | null;
  department?: string | null;
}

export interface PaymentRunPreviewRequest {
  decisionIds: string[];
  legalEntity?: string | null;
  department?: string | null;
}

export interface PaymentRunPreviewBlocker {
  code: string;
  message: string;
}

export interface PaymentRunPreviewItem {
  decisionId: string;
  sourceId: string;
  invoiceNumber: string;
  vendorId: string;
  vendorName: string;
  amountAtomic: string;
  destinationAddress: string;
  vendorRiskCategory: string;
  blockers: PaymentRunPreviewBlocker[];
  warnings: PaymentRunPreviewBlocker[];
}

export interface PaymentRunPreviewResponse {
  ready: boolean;
  totalAmountAtomic: string;
  assetSymbol: string;
  routeEnvironment: string;
  routeChainId: number;
  legalEntity: string | null;
  department: string | null;
  vendorRiskCategory: string;
  matchingRuleId: string | null;
  approvalStages: ApprovalStageSnapshot[];
  availableLiquidityAtomic: string;
  liquiditySufficient: boolean;
  items: PaymentRunPreviewItem[];
  blockers: PaymentRunPreviewBlocker[];
}

export interface PaymentRunRemittanceItem {
  itemId: string;
  decisionId: string;
  invoiceNumber: string;
  vendorId: string;
  vendorName: string;
  amountAtomic: string;
  assetSymbol: string;
  destinationAddress: string;
  itemStatus: string;
  executionId: string | null;
  executionStatus: string | null;
  transactionHash: string | null;
  adviceDeliveryId: string | null;
  adviceStatus: string | null;
  adviceRecipientEmail: string | null;
  adviceSentAt: string | null;
  adviceFailureReason: string | null;
}

export interface PaymentRunRemittanceResponse {
  runId: string;
  status: string;
  generatedAt: string;
  totalAmountAtomic: string;
  assetSymbol: string;
  remittanceReference: string;
  items: PaymentRunRemittanceItem[];
}

export interface PaymentRunRemittanceResendResponse {
  runId: string;
  queuedDeliveries: number;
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
  stageOrder: number;
  delegatedToMembershipId: string | null;
  delegationId: string | null;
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
  legalEntity: string | null;
  department: string | null;
  vendorRiskCategory: string;
  requiredApprovals: number;
  approverRoles: string[];
  excludePreparer: boolean;
  approvalRuleId: string | null;
  approvalStages: ApprovalStageSnapshot[];
  currentApprovalStage: number;
  approvalExpiresAt: string | null;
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
    private readonly liquidity: LiquidityService,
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
          SELECT decision.id, decision.source_id, decision.decision_version,
            decision.source_version_id,
            decision.amount_atomic::text AS amount_atomic,
            decision.destination_address, decision.context_hash,
            decision.policy_snapshot_hash,
            decision.derived_action, decision.payment_mode,
            decision.route_environment, decision.route_chain_id,
            decision.route_asset_symbol, decision.vendor_id,
            vendor.risk_category AS vendor_risk_category,
            decision.expires_at,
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
          JOIN opes.vendors AS vendor
            ON vendor.organization_id=decision.organization_id
           AND vendor.id=decision.vendor_id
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
      const legalEntity = normalizeOptionalText(
        input.legalEntity,
        'legalEntity',
      );
      const department = normalizeOptionalText(input.department, 'department');
      const vendorRiskCategory = highestRiskCategory(decisions.rows);
      const inserted = await database.query<RunRow>(
        `
          INSERT INTO opes.payment_runs(
            organization_id,total_amount_atomic,asset_symbol,
            route_environment,route_chain_id,legal_entity,department,
            vendor_risk_category,prepared_by_membership_id
          )
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
          RETURNING id,status,run_hash,
            total_amount_atomic::text AS total_amount_atomic,
            asset_symbol,route_environment,route_chain_id,legal_entity,department,
            vendor_risk_category,required_approvals,
            approver_roles,exclude_preparer,approval_rule_id,
            approval_stages,current_approval_stage,approval_expires_at,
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
          legalEntity,
          department,
          vendorRiskCategory,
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

  async preview(
    context: TenantContext,
    input: PaymentRunPreviewRequest,
  ): Promise<PaymentRunPreviewResponse> {
    requirePrepareRole(context);
    const decisionIds = normalizeDecisionIds(input.decisionIds);
    const legalEntity = normalizeOptionalText(input.legalEntity, 'legalEntity');
    const department = normalizeOptionalText(input.department, 'department');
    const position = await this.liquidity.getTreasuryPosition(context);

    return this.database.withTenant(context, async (database) => {
      const decisions = await database.query<PreviewDecisionRow>(
        `
          SELECT decision.id,decision.source_id,decision.decision_version,
            decision.source_version_id,
            decision.amount_atomic::text AS amount_atomic,
            decision.destination_address,decision.context_hash,
            decision.policy_snapshot_hash,decision.derived_action,
            decision.payment_mode,decision.route_environment,
            decision.route_chain_id,decision.route_asset_symbol,
            decision.vendor_id,vendor.risk_category AS vendor_risk_category,
            vendor.display_name AS vendor_name,version.invoice_number,
            address.status AS address_status,decision.expires_at,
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
          JOIN opes.vendors AS vendor
            ON vendor.organization_id=decision.organization_id
           AND vendor.id=decision.vendor_id
          JOIN opes.payable_obligation_versions AS version
            ON version.organization_id=decision.organization_id
           AND version.id=decision.source_version_id
          JOIN opes.vendor_payout_addresses AS address
            ON address.organization_id=decision.organization_id
           AND address.id=decision.vendor_address_id
          WHERE decision.organization_id=$1
            AND decision.id=ANY($2::uuid[])
        `,
        [context.organizationId, decisionIds],
      );
      const blockers: PaymentRunPreviewBlocker[] = [];
      if (decisions.rows.length !== decisionIds.length) {
        blockers.push({
          code: 'DECISION_NOT_FOUND',
          message: 'One or more payment decisions were not found',
        });
      }
      const first = decisions.rows[0];
      if (first === undefined) {
        return {
          ready: false,
          totalAmountAtomic: '0',
          assetSymbol: 'USDC',
          routeEnvironment: '',
          routeChainId: 0,
          legalEntity,
          department,
          vendorRiskCategory: 'STANDARD',
          matchingRuleId: null,
          approvalStages: [],
          availableLiquidityAtomic: position.availableLiquidityAtomic,
          liquiditySufficient: false,
          items: [],
          blockers: [
            ...blockers,
            { code: 'NO_DECISIONS', message: 'No decisions were selected' },
          ],
        };
      }
      if (
        decisions.rows.some(
          (decision) =>
            decision.route_environment !== first.route_environment ||
            decision.route_chain_id !== first.route_chain_id ||
            decision.route_asset_symbol !== first.route_asset_symbol,
        )
      ) {
        blockers.push({
          code: 'MIXED_ROUTES',
          message: 'All decisions in a payment run must use one route',
        });
      }
      const destinationCounts = countValues(
        decisions.rows.map((decision) =>
          decision.destination_address.toLowerCase(),
        ),
      );
      const invoiceCounts = countValues(
        decisions.rows.map((decision) => decision.invoice_number),
      );
      const now = Date.now();
      const items = decisions.rows.map((decision) => {
        const itemBlockers: PaymentRunPreviewBlocker[] = [];
        const warnings: PaymentRunPreviewBlocker[] = [];
        if (
          decision.derived_action !== 'PAY' &&
          decision.derived_action !== 'ESCALATE'
        ) {
          itemBlockers.push({
            code: 'NOT_PAYABLE',
            message: 'Decision is not payable',
          });
        }
        if (decision.payment_mode !== 'DIRECT') {
          itemBlockers.push({
            code: 'NOT_DIRECT',
            message: 'Payment runs support direct payments only',
          });
        }
        if (decision.expires_at.getTime() <= now) {
          itemBlockers.push({
            code: 'EXPIRED',
            message: 'Decision has expired',
          });
        } else if (decision.expires_at.getTime() <= now + 24 * 3_600_000) {
          warnings.push({
            code: 'EXPIRING_SOON',
            message: 'Decision expires within 24 hours',
          });
        }
        if (decision.has_block) {
          itemBlockers.push({
            code: 'POLICY_BLOCK',
            message: 'Decision has a blocking policy check',
          });
        }
        if (decision.has_execution) {
          itemBlockers.push({
            code: 'ALREADY_EXECUTING',
            message: 'Decision already has an execution',
          });
        }
        if (decision.has_active_run) {
          itemBlockers.push({
            code: 'ALREADY_IN_RUN',
            message: 'Decision already belongs to an active run',
          });
        }
        if (decision.address_status !== 'VERIFIED_ACTIVE') {
          itemBlockers.push({
            code: 'ADDRESS_NOT_ACTIVE',
            message: 'Vendor payout address is not active',
          });
        }
        if (
          (destinationCounts.get(decision.destination_address.toLowerCase()) ??
            0) > 1
        ) {
          itemBlockers.push({
            code: 'DUPLICATE_DESTINATION',
            message: 'Another selected decision uses the same destination',
          });
        }
        if ((invoiceCounts.get(decision.invoice_number) ?? 0) > 1) {
          itemBlockers.push({
            code: 'DUPLICATE_INVOICE',
            message: 'Another selected decision uses the same invoice number',
          });
        }
        return {
          decisionId: decision.id,
          sourceId: decision.source_id,
          invoiceNumber: decision.invoice_number,
          vendorId: decision.vendor_id,
          vendorName: decision.vendor_name,
          amountAtomic: decision.amount_atomic,
          destinationAddress: decision.destination_address,
          vendorRiskCategory: decision.vendor_risk_category,
          blockers: itemBlockers,
          warnings,
        };
      });
      const total = decisions.rows.reduce(
        (sum, decision) => sum + BigInt(decision.amount_atomic),
        0n,
      );
      const vendorRiskCategory = highestRiskCategory(decisions.rows);
      const rule = await findApprovalRule(
        database,
        context.organizationId,
        total,
        vendorRiskCategory,
        legalEntity,
        department,
      );
      const stages = rule
        ? await loadRuleStages(database, context.organizationId, rule.id)
        : [];
      const approvalStages: ApprovalStageSnapshot[] =
        stages.length === 0
          ? [
              {
                order: 1,
                requiredApprovals: rule?.required_approvals ?? 1,
                approverRoles: rule?.approver_roles ?? [...approvalRoles],
                excludePreparer: rule?.exclude_preparer ?? false,
              },
            ]
          : stages.map((stage) => ({
              order: stage.stage_order,
              requiredApprovals: stage.required_approvals,
              approverRoles: stage.approver_roles,
              excludePreparer: stage.exclude_preparer,
            }));
      const liquiditySufficient =
        BigInt(position.availableLiquidityAtomic) >= total;
      if (!liquiditySufficient) {
        blockers.push({
          code: 'INSUFFICIENT_LIQUIDITY',
          message: 'Available liquidity is below the selected total',
        });
      }
      return {
        ready:
          blockers.length === 0 &&
          items.every((item) => item.blockers.length === 0),
        totalAmountAtomic: total.toString(),
        assetSymbol: first.route_asset_symbol,
        routeEnvironment: first.route_environment,
        routeChainId: first.route_chain_id,
        legalEntity,
        department,
        vendorRiskCategory,
        matchingRuleId: rule?.id ?? null,
        approvalStages,
        availableLiquidityAtomic: position.availableLiquidityAtomic,
        liquiditySufficient,
        items,
        blockers,
      };
    });
  }

  async remittance(
    context: TenantContext,
    runId: string,
  ): Promise<PaymentRunRemittanceResponse> {
    const id = requireUuid(runId, 'runId');
    return this.database.withTenant(context, async (database) => {
      const run = await database.query<{
        id: string;
        status: string;
        total_amount_atomic: string;
        asset_symbol: string;
      }>(
        `
          SELECT id,status,total_amount_atomic::text AS total_amount_atomic,
            asset_symbol
          FROM opes.payment_runs
          WHERE organization_id=$1 AND id=$2
        `,
        [context.organizationId, id],
      );
      const row = run.rows[0];
      if (row === undefined) {
        throw new NotFoundException('Payment run not found');
      }
      const items = await database.query<RemittanceRow>(
        `
          SELECT item.id AS item_id,item.decision_id,
            version.invoice_number,vendor.id AS vendor_id,
            vendor.display_name AS vendor_name,
            item.amount_atomic::text AS amount_atomic,
            run.asset_symbol,decision.destination_address,
            item.status AS item_status,execution.id AS execution_id,
            execution.status AS execution_status,
            execution.transaction_hash,
            delivery.id AS advice_delivery_id,
            delivery.status AS advice_status,
            delivery.recipient_email AS advice_recipient_email,
            delivery.sent_at AS advice_sent_at,
            delivery.failure_reason AS advice_failure_reason
          FROM opes.payment_run_items AS item
          JOIN opes.payment_runs AS run
            ON run.organization_id=item.organization_id
           AND run.id=item.run_id
          JOIN opes.payment_decisions AS decision
            ON decision.organization_id=item.organization_id
           AND decision.id=item.decision_id
          JOIN opes.payable_obligation_versions AS version
            ON version.organization_id=decision.organization_id
           AND version.id=decision.source_version_id
          JOIN opes.vendors AS vendor
            ON vendor.organization_id=decision.organization_id
           AND vendor.id=decision.vendor_id
          LEFT JOIN opes.payment_executions AS execution
            ON execution.organization_id=item.organization_id
           AND execution.id=item.execution_id
          LEFT JOIN opes.outbound_email_deliveries AS delivery
            ON delivery.organization_id=item.organization_id
           AND delivery.delivery_type='PAYMENT_ADVICE'
           AND delivery.aggregate_id=execution.id
          WHERE item.organization_id=$1 AND item.run_id=$2
          ORDER BY item.created_at ASC
        `,
        [context.organizationId, id],
      );
      return {
        runId: row.id,
        status: row.status,
        generatedAt: new Date().toISOString(),
        totalAmountAtomic: row.total_amount_atomic,
        assetSymbol: row.asset_symbol,
        remittanceReference: `PAYMENT-RUN-${row.id}`,
        items: items.rows.map((item) => ({
          itemId: item.item_id,
          decisionId: item.decision_id,
          invoiceNumber: item.invoice_number,
          vendorId: item.vendor_id,
          vendorName: item.vendor_name,
          amountAtomic: item.amount_atomic,
          assetSymbol: item.asset_symbol,
          destinationAddress: item.destination_address,
          itemStatus: item.item_status,
          executionId: item.execution_id,
          executionStatus: item.execution_status,
          transactionHash: item.transaction_hash,
          adviceDeliveryId: item.advice_delivery_id,
          adviceStatus: item.advice_status,
          adviceRecipientEmail: item.advice_recipient_email,
          adviceSentAt: item.advice_sent_at?.toISOString() ?? null,
          adviceFailureReason: item.advice_failure_reason,
        })),
      };
    });
  }

  async resendRemittance(
    context: TenantContext,
    runId: string,
  ): Promise<PaymentRunRemittanceResendResponse> {
    requirePrepareRole(context);
    const id = requireUuid(runId, 'runId');
    return this.database.withTenant(context, async (database) => {
      const queued = await database.query<{ id: string }>(
        `
          UPDATE opes.outbound_email_deliveries AS delivery
             SET status='PENDING',attempts=0,first_attempt_at=NULL,
                 sent_at=NULL,failure_reason=NULL,updated_at=now()
            FROM opes.payment_run_items AS item
            JOIN opes.payment_executions AS execution
              ON execution.organization_id=item.organization_id
             AND execution.id=item.execution_id
           WHERE delivery.organization_id=item.organization_id
             AND delivery.delivery_type='PAYMENT_ADVICE'
             AND delivery.aggregate_id=execution.id
             AND item.organization_id=$1 AND item.run_id=$2
          RETURNING delivery.id
        `,
        [context.organizationId, id],
      );
      const deliveryIds = queued.rows.map((row) => row.id);
      if (deliveryIds.length === 0) {
        throw new ConflictException(
          'Payment run has no remittance advice to resend',
        );
      }
      await database.query(
        `
          UPDATE opes.outbox_events
             SET status='PENDING',claim_token=NULL,available_at=now(),
                 processed_at=NULL,updated_at=now()
           WHERE organization_id=$1
             AND event_type='PAYMENT_ADVICE_EMAIL'
             AND aggregate_id=ANY($2::uuid[])
        `,
        [context.organizationId, deliveryIds],
      );
      await recordRunAudit(
        database,
        context,
        'payment_run.remittance_resent',
        id,
        { deliveryCount: deliveryIds.length },
      );
      return { runId: id, queuedDeliveries: deliveryIds.length };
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
        run.vendor_risk_category ?? 'STANDARD',
        run.legal_entity ?? null,
        run.department ?? null,
      );
      const stages = rule
        ? await loadRuleStages(database, context.organizationId, rule.id)
        : [];
      const approvalStages: ApprovalStageSnapshot[] =
        stages.length === 0
          ? [
              {
                order: 1,
                requiredApprovals: rule?.required_approvals ?? 1,
                approverRoles: rule?.approver_roles ?? [...approvalRoles],
                excludePreparer: rule?.exclude_preparer ?? false,
              },
            ]
          : stages.map((stage) => ({
              order: stage.stage_order,
              requiredApprovals: stage.required_approvals,
              approverRoles: stage.approver_roles,
              excludePreparer: stage.exclude_preparer,
            }));
      for (const stage of approvalStages) {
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
            stage.approverRoles,
            stage.excludePreparer,
            run.prepared_by_membership_id,
          ],
        );
        if ((eligible.rows[0]?.count ?? 0) < stage.requiredApprovals) {
          throw new ConflictException(
            `Not enough eligible approvers for approval stage ${stage.order}`,
          );
        }
      }
      const primary = approvalStages[0];
      const requiredApprovals = primary.requiredApprovals;
      const roles = primary.approverRoles;
      const excludePreparer = primary.excludePreparer;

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
        legalEntity: run.legal_entity,
        department: run.department,
        vendorRiskCategory: run.vendor_risk_category,
        approvalStages,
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
                 run_hash=$7,approval_stages=$8::jsonb,
                 current_approval_stage=1,
                 approval_expires_at=now()+interval '72 hours',
                 submitted_at=now(),updated_at=now()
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
          JSON.stringify(approvalStages),
        ],
      );
      const response = await readRunDetail(
        database,
        context.organizationId,
        id,
      );
      await recordRunAudit(database, context, 'payment_run.submitted', id, {
        runHash,
        requiredApprovals: approvalStages[0]?.requiredApprovals ?? 1,
        approverRoles: approvalStages[0]?.approverRoles ?? [...approvalRoles],
        excludePreparer: approvalStages[0]?.excludePreparer ?? false,
        approvalStages,
        vendorRiskCategory: run.vendor_risk_category,
        legalEntity: run.legal_entity,
        department: run.department,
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
        run.approval_expires_at != null &&
        run.approval_expires_at.getTime() <= Date.now()
      ) {
        throw new ConflictException('Payment run approval window has expired');
      }
      const stages =
        (run.approval_stages ?? []).length > 0
          ? run.approval_stages
          : [
              {
                order: 1,
                requiredApprovals: run.required_approvals,
                approverRoles: run.approver_roles,
                excludePreparer: run.exclude_preparer,
              },
            ];
      const currentApprovalStage = run.current_approval_stage ?? 1;
      const stage = stages.find(
        (candidate) => candidate.order === currentApprovalStage,
      );
      if (stage === undefined) {
        throw new ConflictException('Payment run approval stage is invalid');
      }
      if (
        stage.excludePreparer &&
        run.prepared_by_membership_id === context.membershipId
      ) {
        throw new ForbiddenException(
          'The preparer cannot approve this payment run',
        );
      }

      let approverMembershipId = context.membershipId;
      let approverRole: string = context.role;
      let delegationId: string | null = null;
      let delegatedToMembershipId: string | null = null;
      if (!stage.approverRoles.includes(context.role)) {
        const delegation = await findActiveDelegation(
          database,
          context.organizationId,
          context.membershipId,
          stage.approverRoles,
          stage.excludePreparer,
          run.prepared_by_membership_id,
        );
        if (delegation === undefined) {
          throw new ForbiddenException(
            'This role cannot approve the current approval stage',
          );
        }
        approverMembershipId = delegation.approver_membership_id;
        approverRole = delegation.role;
        delegationId = delegation.id;
        delegatedToMembershipId = context.membershipId;
      }

      const inserted = await database.query<{ id: string }>(
        `
          INSERT INTO opes.payment_run_approvals(
            organization_id,run_id,approver_membership_id,role,stage_order,
            delegated_to_membership_id,delegation_id
          )
          VALUES($1,$2,$3,$4,$5,$6,$7)
          ON CONFLICT(organization_id,run_id,approver_membership_id) DO NOTHING
          RETURNING id
        `,
        [
          context.organizationId,
          id,
          approverMembershipId,
          approverRole,
          stage.order,
          delegatedToMembershipId,
          delegationId,
        ],
      );
      if (inserted.rows[0] === undefined) {
        throw new ConflictException(
          'This approver has already approved the payment run',
        );
      }
      const count = await database.query<{ count: number }>(
        `
          SELECT count(*)::int AS count FROM opes.payment_run_approvals
          WHERE organization_id=$1 AND run_id=$2 AND stage_order=$3
        `,
        [context.organizationId, id, stage.order],
      );
      const stageCount = count.rows[0]?.count ?? 0;

      if (stageCount >= stage.requiredApprovals) {
        if (stage.order < stages.length) {
          await database.query(
            `
              UPDATE opes.payment_runs
                 SET current_approval_stage=$3,updated_at=now()
               WHERE organization_id=$1 AND id=$2
            `,
            [context.organizationId, id, stage.order + 1],
          );
        } else {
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
          approvalCount: stageCount,
          requiredApprovals: stage.requiredApprovals,
          stageOrder: stage.order,
          delegatedToMembershipId,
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
        asset_symbol,route_environment,route_chain_id,legal_entity,department,
        vendor_risk_category,required_approvals,
        approver_roles,exclude_preparer,approval_rule_id,
        approval_stages,current_approval_stage,approval_expires_at,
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
  vendorRiskCategory: string,
  legalEntity: string | null,
  department: string | null,
): Promise<RuleRow | undefined> {
  const result = await database.query<RuleRow>(
    `
      SELECT id,required_approvals,approver_roles,exclude_preparer,
        vendor_risk_categories,legal_entities,departments
      FROM opes.payment_approval_rules
      WHERE organization_id=$1 AND min_amount_atomic<=$2
        AND (max_amount_atomic IS NULL OR max_amount_atomic>=$2)
        AND (
          cardinality(vendor_risk_categories)=0
          OR $3=ANY(vendor_risk_categories)
        )
        AND (
          cardinality(legal_entities)=0
          OR ($4 IS NOT NULL AND $4=ANY(legal_entities))
        )
        AND (
          cardinality(departments)=0
          OR ($5 IS NOT NULL AND $5=ANY(departments))
        )
      ORDER BY min_amount_atomic DESC,
        (cardinality(vendor_risk_categories)>0) DESC,
        (cardinality(legal_entities)>0) DESC,
        (cardinality(departments)>0) DESC
      LIMIT 1
    `,
    [
      organizationId,
      amount.toString(),
      vendorRiskCategory,
      legalEntity,
      department,
    ],
  );
  return result.rows[0];
}

async function loadRuleStages(
  database: TenantDatabase,
  organizationId: string,
  ruleId: string,
): Promise<RuleStageRow[]> {
  const result = await database.query<RuleStageRow>(
    `
      SELECT stage_order,required_approvals,approver_roles,exclude_preparer
      FROM opes.payment_approval_rule_stages
      WHERE organization_id=$1 AND rule_id=$2
      ORDER BY stage_order ASC
    `,
    [organizationId, ruleId],
  );
  return result.rows;
}

async function findActiveDelegation(
  database: TenantDatabase,
  organizationId: string,
  delegateMembershipId: string,
  approverRoles: string[],
  excludePreparer: boolean,
  preparerMembershipId: string,
): Promise<DelegationLookupRow | undefined> {
  const result = await database.query<DelegationLookupRow>(
    `
      SELECT delegation.id,membership.id AS approver_membership_id,
        membership.role
      FROM opes.payment_approval_delegations delegation
      JOIN opes.organization_memberships membership
        ON membership.organization_id=delegation.organization_id
       AND membership.id=delegation.delegator_membership_id
      JOIN opes.organization_memberships delegate
        ON delegate.organization_id=delegation.organization_id
       AND delegate.id=delegation.delegate_membership_id
       AND delegate.status='ACTIVE'
      WHERE delegation.organization_id=$1
        AND delegation.delegate_membership_id=$2
        AND delegation.status='ACTIVE'
        AND delegation.starts_at<=now()
        AND delegation.ends_at>now()
        AND membership.status='ACTIVE'
        AND membership.role=ANY($3::text[])
        AND ($4=false OR membership.id<>$5)
      ORDER BY delegation.starts_at DESC
      LIMIT 1
    `,
    [
      organizationId,
      delegateMembershipId,
      approverRoles,
      excludePreparer,
      preparerMembershipId,
    ],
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
        asset_symbol,route_environment,route_chain_id,legal_entity,department,
        vendor_risk_category,required_approvals,
        approver_roles,exclude_preparer,approval_rule_id,
        approval_stages,current_approval_stage,approval_expires_at,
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
      SELECT id,approver_membership_id,role,stage_order,
        delegated_to_membership_id,delegation_id,approved_at
      FROM opes.payment_run_approvals
      WHERE organization_id=$1 AND run_id=$2
      ORDER BY stage_order ASC,approved_at ASC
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
    legalEntity: run.legal_entity ?? null,
    department: run.department ?? null,
    vendorRiskCategory: run.vendor_risk_category ?? 'STANDARD',
    requiredApprovals: run.required_approvals,
    approverRoles: run.approver_roles,
    excludePreparer: run.exclude_preparer,
    approvalRuleId: run.approval_rule_id,
    approvalStages: run.approval_stages ?? [],
    currentApprovalStage: run.current_approval_stage ?? 1,
    approvalExpiresAt: run.approval_expires_at?.toISOString() ?? null,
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
      stageOrder: approval.stage_order,
      delegatedToMembershipId: approval.delegated_to_membership_id,
      delegationId: approval.delegation_id,
      approvedAt: approval.approved_at.toISOString(),
    })),
  };
}

export function computePaymentRunHash(input: PaymentRunHashInput): string {
  const payload = {
    version: 2,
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
    legalEntity: input.legalEntity ?? null,
    department: input.department ?? null,
    vendorRiskCategory: input.vendorRiskCategory ?? 'STANDARD',
    approvalStages: (input.approvalStages ?? []).map((stage) => ({
      ...stage,
      approverRoles: [...stage.approverRoles].sort(),
    })),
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

function normalizeOptionalText(
  value: string | null | undefined,
  field: string,
): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new BadRequestException(`${field} must be a string`);
  }
  const text = value.trim();
  if (text.length === 0) return null;
  if (text.length > 120) {
    throw new BadRequestException(`${field} must be at most 120 characters`);
  }
  return text;
}

const riskRank: Record<string, number> = {
  LOW: 1,
  STANDARD: 2,
  HIGH: 3,
};

function highestRiskCategory(rows: DecisionRow[]): string {
  return rows.reduce((highest, row) => {
    const candidate = row.vendor_risk_category ?? 'STANDARD';
    return (riskRank[candidate] ?? 0) > (riskRank[highest] ?? 0)
      ? candidate
      : highest;
  }, 'LOW');
}

function countValues(values: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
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
