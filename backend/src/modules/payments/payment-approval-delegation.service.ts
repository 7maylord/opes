import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DatabaseService,
  TenantDatabase,
} from '../../core/database/database.service';
import { TenantContext } from '../../core/database/tenant-context';

const approvalRoles = ['OWNER', 'ADMIN', 'APPROVER'] as const;
type ApprovalRole = (typeof approvalRoles)[number];

interface DelegationRow {
  id: string;
  delegator_membership_id: string;
  delegate_membership_id: string;
  starts_at: Date;
  ends_at: Date;
  reason: string;
  status: string;
  created_by_membership_id: string;
  created_at: Date;
  updated_at: Date;
}

export interface CreateApprovalDelegationRequest {
  delegatorMembershipId: string;
  delegateMembershipId: string;
  startsAt: string;
  endsAt: string;
  reason: string;
}

export interface ApprovalDelegationResponse {
  id: string;
  delegatorMembershipId: string;
  delegateMembershipId: string;
  startsAt: string;
  endsAt: string;
  reason: string;
  status: string;
  createdByMembershipId: string;
  createdAt: string;
  updatedAt: string;
}

@Injectable()
export class PaymentApprovalDelegationService {
  constructor(private readonly database: DatabaseService) {}

  async list(context: TenantContext): Promise<ApprovalDelegationResponse[]> {
    return this.database.withTenant(context, async (database) => {
      const result = await database.query<DelegationRow>(
        `
          SELECT id,delegator_membership_id,delegate_membership_id,starts_at,
            ends_at,reason,status,created_by_membership_id,created_at,updated_at
          FROM opes.payment_approval_delegations
          WHERE organization_id=$1
            AND (
              $2=true
              OR delegator_membership_id=$3
              OR delegate_membership_id=$3
            )
          ORDER BY starts_at DESC
          LIMIT 200
        `,
        [
          context.organizationId,
          context.role === 'OWNER' || context.role === 'ADMIN',
          context.membershipId,
        ],
      );
      return result.rows.map(mapDelegation);
    });
  }

  async create(
    context: TenantContext,
    input: CreateApprovalDelegationRequest,
  ): Promise<ApprovalDelegationResponse> {
    requireAdminRole(context);
    const delegatorMembershipId = requireUuid(
      input.delegatorMembershipId,
      'delegatorMembershipId',
    );
    const delegateMembershipId = requireUuid(
      input.delegateMembershipId,
      'delegateMembershipId',
    );
    if (delegatorMembershipId === delegateMembershipId) {
      throw new BadRequestException('A membership cannot delegate to itself');
    }
    const startsAt = requireDate(input.startsAt, 'startsAt');
    const endsAt = requireDate(input.endsAt, 'endsAt');
    if (endsAt.getTime() <= startsAt.getTime()) {
      throw new BadRequestException('endsAt must be after startsAt');
    }
    const reason = requireReason(input.reason);

    return this.database.withTenant(context, async (database) => {
      const members = await database.query<{ id: string; role: string }>(
        `
          SELECT id,role
          FROM opes.organization_memberships
          WHERE organization_id=$1 AND status='ACTIVE'
            AND id=ANY($2::uuid[])
        `,
        [context.organizationId, [delegatorMembershipId, delegateMembershipId]],
      );
      const delegator = members.rows.find(
        (member) => member.id === delegatorMembershipId,
      );
      const delegate = members.rows.find(
        (member) => member.id === delegateMembershipId,
      );
      if (delegator === undefined || delegate === undefined) {
        throw new NotFoundException('One or more memberships were not found');
      }
      if (!approvalRoles.includes(delegator.role as ApprovalRole)) {
        throw new BadRequestException(
          'The delegator must hold an approval role',
        );
      }
      if (!approvalRoles.includes(delegate.role as ApprovalRole)) {
        throw new BadRequestException(
          'The delegate must hold an approval role',
        );
      }

      try {
        const result = await database.query<DelegationRow>(
          `
            INSERT INTO opes.payment_approval_delegations(
              organization_id,delegator_membership_id,delegate_membership_id,
              starts_at,ends_at,reason,created_by_membership_id
            )
            VALUES($1,$2,$3,$4,$5,$6,$7)
            RETURNING id,delegator_membership_id,delegate_membership_id,
              starts_at,ends_at,reason,status,created_by_membership_id,
              created_at,updated_at
          `,
          [
            context.organizationId,
            delegatorMembershipId,
            delegateMembershipId,
            startsAt.toISOString(),
            endsAt.toISOString(),
            reason,
            context.membershipId,
          ],
        );
        const delegation = result.rows[0];
        if (delegation === undefined) {
          throw new ConflictException('Approval delegation was not created');
        }
        await recordDelegationAudit(
          database,
          context,
          'payment_approval_delegation.created',
          delegation.id,
          {
            delegatorMembershipId,
            delegateMembershipId,
            startsAt: startsAt.toISOString(),
            endsAt: endsAt.toISOString(),
            reason,
          },
        );
        return mapDelegation(delegation);
      } catch (error) {
        if (isCheckViolation(error)) {
          throw new BadRequestException('Approval delegation is invalid');
        }
        throw error;
      }
    });
  }

  async revoke(
    context: TenantContext,
    delegationId: string,
  ): Promise<ApprovalDelegationResponse> {
    const id = requireUuid(delegationId, 'delegationId');
    return this.database.withTenant(context, async (database) => {
      const existing = await database.query<DelegationRow>(
        `
          SELECT id,delegator_membership_id,delegate_membership_id,starts_at,
            ends_at,reason,status,created_by_membership_id,created_at,updated_at
          FROM opes.payment_approval_delegations
          WHERE organization_id=$1 AND id=$2
          FOR UPDATE
        `,
        [context.organizationId, id],
      );
      const delegation = existing.rows[0];
      if (delegation === undefined) {
        throw new NotFoundException('Approval delegation not found');
      }
      const canRevoke =
        context.role === 'OWNER' ||
        context.role === 'ADMIN' ||
        delegation.delegator_membership_id === context.membershipId;
      if (!canRevoke) {
        throw new ForbiddenException(
          'Only owners, admins or the delegator can revoke a delegation',
        );
      }
      if (delegation.status !== 'ACTIVE') {
        throw new ConflictException('Approval delegation is not active');
      }
      const result = await database.query<DelegationRow>(
        `
          UPDATE opes.payment_approval_delegations
             SET status='REVOKED',updated_at=now()
           WHERE organization_id=$1 AND id=$2
           RETURNING id,delegator_membership_id,delegate_membership_id,
             starts_at,ends_at,reason,status,created_by_membership_id,
             created_at,updated_at
        `,
        [context.organizationId, id],
      );
      const revoked = result.rows[0];
      if (revoked === undefined) {
        throw new ConflictException('Approval delegation was not revoked');
      }
      await recordDelegationAudit(
        database,
        context,
        'payment_approval_delegation.revoked',
        id,
        { delegatorMembershipId: delegation.delegator_membership_id },
      );
      return mapDelegation(revoked);
    });
  }
}

function requireAdminRole(context: TenantContext): void {
  if (context.role !== 'OWNER' && context.role !== 'ADMIN') {
    throw new ForbiddenException(
      'Only owners and admins can configure approval delegations',
    );
  }
}

function requireReason(value: unknown): string {
  if (typeof value !== 'string') {
    throw new BadRequestException('reason must be a string');
  }
  const reason = value.trim();
  if (reason.length < 3 || reason.length > 500) {
    throw new BadRequestException(
      'reason must be between 3 and 500 characters',
    );
  }
  return reason;
}

function requireDate(value: unknown, field: string): Date {
  if (typeof value !== 'string') {
    throw new BadRequestException(`${field} must be an ISO timestamp`);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException(`${field} must be an ISO timestamp`);
  }
  return date;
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

function mapDelegation(row: DelegationRow): ApprovalDelegationResponse {
  return {
    id: row.id,
    delegatorMembershipId: row.delegator_membership_id,
    delegateMembershipId: row.delegate_membership_id,
    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
    reason: row.reason,
    status: row.status,
    createdByMembershipId: row.created_by_membership_id,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

async function recordDelegationAudit(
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
      VALUES($1,$2,$3,$4,'PAYMENT_APPROVAL_DELEGATION',$5,$6::jsonb)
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

function isCheckViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23514'
  );
}
