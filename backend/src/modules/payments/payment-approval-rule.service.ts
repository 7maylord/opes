import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service';
import { TenantContext } from '../../core/database/tenant-context';

const approvalRoles = ['OWNER', 'ADMIN', 'APPROVER'] as const;
type ApprovalRole = (typeof approvalRoles)[number];

interface RuleRow {
  id: string;
  min_amount_atomic: string;
  max_amount_atomic: string | null;
  required_approvals: number;
  approver_roles: string[];
  exclude_preparer: boolean;
  created_at: Date;
}

export interface CreatePaymentApprovalRuleRequest {
  minAmountAtomic: string;
  maxAmountAtomic?: string | null;
  requiredApprovals: number;
  approverRoles: string[];
  excludePreparer?: boolean;
}

export interface PaymentApprovalRuleResponse {
  id: string;
  minAmountAtomic: string;
  maxAmountAtomic: string | null;
  requiredApprovals: number;
  approverRoles: string[];
  excludePreparer: boolean;
  createdAt: string;
}

@Injectable()
export class PaymentApprovalRuleService {
  constructor(private readonly database: DatabaseService) {}

  async list(context: TenantContext): Promise<PaymentApprovalRuleResponse[]> {
    return this.database.withTenant(context, async (database) => {
      const result = await database.query<RuleRow>(
        `
          SELECT id,min_amount_atomic::text AS min_amount_atomic,
            max_amount_atomic::text AS max_amount_atomic,required_approvals,
            approver_roles,exclude_preparer,created_at
          FROM opes.payment_approval_rules
          WHERE organization_id=$1
          ORDER BY min_amount_atomic ASC
        `,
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
    const requiredApprovals = input.requiredApprovals;
    if (
      !Number.isInteger(requiredApprovals) ||
      requiredApprovals < 1 ||
      requiredApprovals > 10
    ) {
      throw new BadRequestException(
        'requiredApprovals must be between 1 and 10',
      );
    }
    if (!Array.isArray(input.approverRoles)) {
      throw new BadRequestException('approverRoles must be an array');
    }
    const roles = Array.from(new Set(input.approverRoles));
    if (
      roles.length === 0 ||
      roles.some((role) => !approvalRoles.includes(role as ApprovalRole))
    ) {
      throw new BadRequestException(
        'approverRoles must contain OWNER, ADMIN or APPROVER',
      );
    }

    return this.database.withTenant(context, async (database) => {
      try {
        const result = await database.query<RuleRow>(
          `
            INSERT INTO opes.payment_approval_rules(
              organization_id,min_amount_atomic,max_amount_atomic,
              required_approvals,approver_roles,exclude_preparer,
              created_by_membership_id
            )
            VALUES($1,$2,$3,$4,$5,$6,$7)
            RETURNING id,min_amount_atomic::text AS min_amount_atomic,
              max_amount_atomic::text AS max_amount_atomic,required_approvals,
              approver_roles,exclude_preparer,created_at
          `,
          [
            context.organizationId,
            minAmountAtomic,
            maxAmountAtomic,
            requiredApprovals,
            roles,
            input.excludePreparer ?? false,
            context.membershipId,
          ],
        );
        const rule = result.rows[0];
        if (rule === undefined) {
          throw new ConflictException('Approval rule was not created');
        }
        return mapRule(rule);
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

function mapRule(row: RuleRow): PaymentApprovalRuleResponse {
  return {
    id: row.id,
    minAmountAtomic: row.min_amount_atomic,
    maxAmountAtomic: row.max_amount_atomic,
    requiredApprovals: row.required_approvals,
    approverRoles: row.approver_roles,
    excludePreparer: row.exclude_preparer,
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
