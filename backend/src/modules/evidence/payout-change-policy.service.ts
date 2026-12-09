import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  DatabaseService,
  TenantDatabase,
} from '../../core/database/database.service';
import { TenantContext } from '../../core/database/tenant-context';

interface PolicyRow {
  low_risk_hours: number;
  standard_risk_hours: number;
  high_risk_hours: number;
  updated_by_membership_id: string | null;
  updated_at: Date;
}

export interface UpdatePayoutChangePolicyRequest {
  lowRiskHours: number;
  standardRiskHours: number;
  highRiskHours: number;
}

export interface PayoutChangePolicyResponse {
  lowRiskHours: number;
  standardRiskHours: number;
  highRiskHours: number;
  updatedByMembershipId: string | null;
  updatedAt: string | null;
}

@Injectable()
export class PayoutChangePolicyService {
  constructor(private readonly database: DatabaseService) {}

  async get(context: TenantContext): Promise<PayoutChangePolicyResponse> {
    return this.database.withTenant(context, async (database) => {
      const result = await database.query<PolicyRow>(
        `
          SELECT low_risk_hours,standard_risk_hours,high_risk_hours,
            updated_by_membership_id,updated_at
          FROM opes.payout_change_policies
          WHERE organization_id=$1
        `,
        [context.organizationId],
      );
      return mapPolicy(result.rows[0]);
    });
  }

  async update(
    context: TenantContext,
    input: UpdatePayoutChangePolicyRequest,
  ): Promise<PayoutChangePolicyResponse> {
    if (context.role !== 'OWNER' && context.role !== 'ADMIN') {
      throw new ForbiddenException(
        'Only owners and admins can configure payout-change cooling-off',
      );
    }
    const lowRiskHours = requireHours(input.lowRiskHours, 'lowRiskHours');
    const standardRiskHours = requireHours(
      input.standardRiskHours,
      'standardRiskHours',
    );
    const highRiskHours = requireHours(input.highRiskHours, 'highRiskHours');
    if (!(
      lowRiskHours <= standardRiskHours && standardRiskHours <= highRiskHours
    )) {
      throw new BadRequestException(
        'Cooling-off durations must increase from low to high risk',
      );
    }
    return this.database.withTenant(context, async (database) => {
      const result = await database.query<PolicyRow>(
        `
          INSERT INTO opes.payout_change_policies(
            organization_id,low_risk_hours,standard_risk_hours,
            high_risk_hours,updated_by_membership_id,updated_at
          )
          VALUES($1,$2,$3,$4,$5,now())
          ON CONFLICT(organization_id) DO UPDATE
            SET low_risk_hours=EXCLUDED.low_risk_hours,
                standard_risk_hours=EXCLUDED.standard_risk_hours,
                high_risk_hours=EXCLUDED.high_risk_hours,
                updated_by_membership_id=EXCLUDED.updated_by_membership_id,
                updated_at=now()
          RETURNING low_risk_hours,standard_risk_hours,high_risk_hours,
            updated_by_membership_id,updated_at
        `,
        [
          context.organizationId,
          lowRiskHours,
          standardRiskHours,
          highRiskHours,
          context.membershipId,
        ],
      );
      const policy = result.rows[0];
      if (policy === undefined) {
        throw new BadRequestException('Payout-change policy was not saved');
      }
      await recordPolicyAudit(database, context, {
        lowRiskHours,
        standardRiskHours,
        highRiskHours,
      });
      return mapPolicy(policy);
    });
  }
}

function mapPolicy(row: PolicyRow | undefined): PayoutChangePolicyResponse {
  return {
    lowRiskHours: row?.low_risk_hours ?? 24,
    standardRiskHours: row?.standard_risk_hours ?? 48,
    highRiskHours: row?.high_risk_hours ?? 72,
    updatedByMembershipId: row?.updated_by_membership_id ?? null,
    updatedAt: row?.updated_at.toISOString() ?? null,
  };
}

function requireHours(value: unknown, field: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > 168
  ) {
    throw new BadRequestException(`${field} must be an integer from 1 to 168`);
  }
  return value;
}

async function recordPolicyAudit(
  database: TenantDatabase,
  context: TenantContext,
  payload: Record<string, unknown>,
): Promise<void> {
  await database.query(
    `
      INSERT INTO opes.audit_events(
        organization_id,actor_user_id,actor_membership_id,event_type,
        subject_type,subject_id,payload
      )
      VALUES($1,$2,$3,'payout_change_policy.updated',
        'organization',$1,$4::jsonb)
    `,
    [
      context.organizationId,
      context.userId,
      context.membershipId,
      JSON.stringify(payload),
    ],
  );
}
