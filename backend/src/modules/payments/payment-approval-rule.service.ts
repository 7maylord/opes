import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service';
import { TenantContext } from '../../core/database/tenant-context';

const approvalRoles = ['OWNER', 'ADMIN', 'APPROVER'] as const;
const riskCategories = ['LOW', 'STANDARD', 'HIGH'] as const;
type ApprovalRole = (typeof approvalRoles)[number];

interface RuleStageRow {
  stage_order: number;
  required_approvals: number;
  approver_roles: string[];
  exclude_preparer: boolean;
}

interface RuleRow {
  id: string;
  min_amount_atomic: string;
  max_amount_atomic: string | null;
  required_approvals: number;
  approver_roles: string[];
  exclude_preparer: boolean;
  vendor_risk_categories: string[];
  legal_entities: string[];
  departments: string[];
  stages: RuleStageRow[] | null;
  created_at: Date;
}

export interface PaymentApprovalRuleStageRequest {
  requiredApprovals: number;
  approverRoles: string[];
  excludePreparer?: boolean;
}

export interface CreatePaymentApprovalRuleRequest {
  minAmountAtomic: string;
  maxAmountAtomic?: string | null;
  requiredApprovals?: number;
  approverRoles?: string[];
  excludePreparer?: boolean;
  vendorRiskCategories?: string[];
  legalEntities?: string[];
  departments?: string[];
  stages?: PaymentApprovalRuleStageRequest[];
}

export interface PaymentApprovalRuleStageResponse {
  order: number;
  requiredApprovals: number;
  approverRoles: string[];
  excludePreparer: boolean;
}

export interface PaymentApprovalRuleResponse {
  id: string;
  minAmountAtomic: string;
  maxAmountAtomic: string | null;
  requiredApprovals: number;
  approverRoles: string[];
  excludePreparer: boolean;
  vendorRiskCategories: string[];
  legalEntities: string[];
  departments: string[];
  stages: PaymentApprovalRuleStageResponse[];
  createdAt: string;
}

interface NormalizedStage {
  requiredApprovals: number;
  approverRoles: string[];
  excludePreparer: boolean;
}

@Injectable()
export class PaymentApprovalRuleService {
  constructor(private readonly database: DatabaseService) {}

  async list(context: TenantContext): Promise<PaymentApprovalRuleResponse[]> {
    return this.database.withTenant(context, async (database) => {
      const result = await database.query<RuleRow>(
        `${selectRuleSql}
          WHERE rule.organization_id=$1
          ORDER BY rule.min_amount_atomic ASC`,
        [context.organizationId],
      );
      return result.rows.map(mapRule);
    });
  }

  async create(
    context: TenantContext,
    input: CreatePaymentApprovalRuleRequest,
  ): Promise<PaymentApprovalRuleResponse> {
    if (context.role !== 'OWNER' && context.role !== 'ADMIN') {
      throw new ForbiddenException(
        'Only owners and admins can configure approval rules',
      );
    }
    const minAmountAtomic = requireAtomic(
      input.minAmountAtomic,
      'minAmountAtomic',
    );
    const maxAmountAtomic =
      input.maxAmountAtomic === undefined || input.maxAmountAtomic === null
        ? null
        : requireAtomic(input.maxAmountAtomic, 'maxAmountAtomic');
    if (
      maxAmountAtomic !== null &&
      BigInt(maxAmountAtomic) <= BigInt(minAmountAtomic)
    ) {
      throw new BadRequestException(
        'maxAmountAtomic must be greater than minAmountAtomic',
      );
    }
    const stages = normalizeStages(input);
    const vendorRiskCategories = normalizeRiskCategories(
      input.vendorRiskCategories,
    );
    const legalEntities = normalizeCriteria(
      input.legalEntities,
      'legalEntities',
    );
    const departments = normalizeCriteria(input.departments, 'departments');
    const first = stages[0];
    if (first === undefined) {
      throw new BadRequestException('stages must not be empty');
    }

    return this.database.withTenant(context, async (database) => {
      try {
        const result = await database.query<RuleRow>(
          `
            INSERT INTO opes.payment_approval_rules(
              organization_id,min_amount_atomic,max_amount_atomic,
              required_approvals,approver_roles,exclude_preparer,
              vendor_risk_categories,legal_entities,departments,
              created_by_membership_id
            )
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
            RETURNING id,min_amount_atomic::text AS min_amount_atomic,
              max_amount_atomic::text AS max_amount_atomic,required_approvals,
              approver_roles,exclude_preparer,vendor_risk_categories,
              legal_entities,departments,NULL::jsonb AS stages,
              created_at
          `,
          [
            context.organizationId,
            minAmountAtomic,
            maxAmountAtomic,
            first.requiredApprovals,
            first.approverRoles,
            first.excludePreparer,
            vendorRiskCategories,
            legalEntities,
            departments,
            context.membershipId,
          ],
        );
        const rule = result.rows[0];
        if (rule === undefined) {
          throw new ConflictException('Approval rule was not created');
        }
        await database.query(
          `
            INSERT INTO opes.payment_approval_rule_stages(
              organization_id,rule_id,stage_order,required_approvals,
              approver_roles,exclude_preparer
            )
            SELECT $1,$2,stage_order,required_approvals,approver_roles,
              exclude_preparer
            FROM jsonb_to_recordset($3::jsonb) AS stage(
              stage_order smallint,required_approvals smallint,
              approver_roles text[],exclude_preparer boolean
            )
          `,
          [
            context.organizationId,
            rule.id,
            JSON.stringify(
              stages.map((stage, index) => ({
                stage_order: index + 1,
                required_approvals: stage.requiredApprovals,
                approver_roles: stage.approverRoles,
                exclude_preparer: stage.excludePreparer,
              })),
            ),
          ],
        );
        return mapRule({
          ...rule,
          stages: stages.map((stage, index) => ({
            stage_order: index + 1,
            required_approvals: stage.requiredApprovals,
            approver_roles: stage.approverRoles,
            exclude_preparer: stage.excludePreparer,
          })),
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ConflictException(
            'An approval rule with this minimum amount already exists',
          );
        }
        throw error;
      }
    });
  }
}

const selectRuleSql = `
  SELECT rule.id,rule.min_amount_atomic::text AS min_amount_atomic,
    rule.max_amount_atomic::text AS max_amount_atomic,
    rule.required_approvals,rule.approver_roles,rule.exclude_preparer,
    rule.vendor_risk_categories,rule.legal_entities,rule.departments,
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'stage_order',stage.stage_order,
        'required_approvals',stage.required_approvals,
        'approver_roles',stage.approver_roles,
        'exclude_preparer',stage.exclude_preparer
      ) ORDER BY stage.stage_order)
      FROM opes.payment_approval_rule_stages stage
      WHERE stage.organization_id=rule.organization_id
        AND stage.rule_id=rule.id
    ),'[]'::jsonb) AS stages,
    rule.created_at
  FROM opes.payment_approval_rules rule
`;

function normalizeStages(
  input: CreatePaymentApprovalRuleRequest,
): NormalizedStage[] {
  if (input.stages !== undefined) {
    if (!Array.isArray(input.stages) || input.stages.length === 0) {
      throw new BadRequestException('stages must contain at least one stage');
    }
    if (input.stages.length > 10) {
      throw new BadRequestException('stages cannot exceed 10 stages');
    }
    return input.stages.map((stage, index) =>
      normalizeStage(stage, `stages[${index}]`),
    );
  }
  return [
    normalizeStage(
      {
        requiredApprovals: input.requiredApprovals as number,
        approverRoles: input.approverRoles as string[],
        excludePreparer: input.excludePreparer,
      },
      'stage',
    ),
  ];
}

function normalizeStage(
  stage: PaymentApprovalRuleStageRequest,
  field: string,
): NormalizedStage {
  if (
    !Number.isInteger(stage.requiredApprovals) ||
    stage.requiredApprovals < 1 ||
    stage.requiredApprovals > 10
  ) {
    throw new BadRequestException(
      `${field}.requiredApprovals must be between 1 and 10`,
    );
  }
  if (!Array.isArray(stage.approverRoles)) {
    throw new BadRequestException(`${field}.approverRoles must be an array`);
  }
  const roles = Array.from(new Set(stage.approverRoles));
  if (
    roles.length === 0 ||
    roles.some((role) => !approvalRoles.includes(role as ApprovalRole))
  ) {
    throw new BadRequestException(
      `${field}.approverRoles must contain OWNER, ADMIN or APPROVER`,
    );
  }
  return {
    requiredApprovals: stage.requiredApprovals,
    approverRoles: roles,
    excludePreparer: stage.excludePreparer ?? false,
  };
}

function normalizeRiskCategories(value: string[] | undefined): string[] {
  if (value === undefined) return [...riskCategories];
  if (!Array.isArray(value) || value.length === 0) {
    throw new BadRequestException(
      'vendorRiskCategories must contain at least one category',
    );
  }
  const categories = Array.from(new Set(value));
  if (
    categories.some(
      (category) =>
        !riskCategories.includes(category as (typeof riskCategories)[number]),
    )
  ) {
    throw new BadRequestException(
      'vendorRiskCategories must contain LOW, STANDARD or HIGH',
    );
  }
  return categories;
}

function normalizeCriteria(
  value: string[] | undefined,
  field: string,
): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 50) {
    throw new BadRequestException(
      `${field} must be an array of up to 50 values`,
    );
  }
  return Array.from(
    new Set(
      value.map((item) => {
        if (typeof item !== 'string') {
          throw new BadRequestException(`${field} values must be strings`);
        }
        const text = item.trim();
        if (text.length === 0 || text.length > 120) {
          throw new BadRequestException(
            `${field} values must be between 1 and 120 characters`,
          );
        }
        return text;
      }),
    ),
  );
}

function mapRule(row: RuleRow): PaymentApprovalRuleResponse {
  const stages = (row.stages ?? []).map((stage) => ({
    order: stage.stage_order,
    requiredApprovals: stage.required_approvals,
    approverRoles: stage.approver_roles,
    excludePreparer: stage.exclude_preparer,
  }));
  return {
    id: row.id,
    minAmountAtomic: row.min_amount_atomic,
    maxAmountAtomic: row.max_amount_atomic,
    requiredApprovals: stages[0]?.requiredApprovals ?? row.required_approvals,
    approverRoles: stages[0]?.approverRoles ?? row.approver_roles,
    excludePreparer: stages[0]?.excludePreparer ?? row.exclude_preparer,
    vendorRiskCategories: row.vendor_risk_categories,
    legalEntities: row.legal_entities,
    departments: row.departments,
    stages,
    createdAt: row.created_at.toISOString(),
  };
}

function requireAtomic(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(value)) {
    throw new BadRequestException(
      `${field} must be a non-negative integer string`,
    );
  }
  return value;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505'
  );
}
