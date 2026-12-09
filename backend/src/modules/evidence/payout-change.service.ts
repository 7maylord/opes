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
const REQUIRED_APPROVALS = 2;

interface PayoutChangeRow {
  id: string;
  organization_id: string;
  vendor_id: string;
  vendor_name: string;
  vendor_risk_category: string;
  previous_address_id: string | null;
  new_address_id: string;
  new_payout_address: string;
  requested_by_membership_id: string | null;
  requested_by_vendor_portal_access_id: string | null;
  reason: string;
  status: string;
  callback_verified: boolean;
  known_contact_verified: boolean;
  signed_confirmation: boolean;
  verification_notes: string | null;
  verified_by_membership_id: string | null;
  verified_at: Date | null;
  cooling_off_hours: number;
  cooling_off_until: Date | null;
  approved_at: Date | null;
  exception_reason: string | null;
  exception_expires_at: Date | null;
  exception_approved_by_membership_id: string | null;
  exception_approved_at: Date | null;
  rejected_reason: string | null;
  rejected_by_membership_id: string | null;
  rejected_at: Date | null;
  cancelled_reason: string | null;
  cancelled_by_membership_id: string | null;
  cancelled_at: Date | null;
  activated_by_membership_id: string | null;
  activated_at: Date | null;
  approval_count: number;
  created_at: Date;
  updated_at: Date;
}

interface PayoutChangeApprovalRow {
  id: string;
  approver_membership_id: string;
  role: string;
  approved_at: Date;
}

interface PayoutAuditEventRow {
  id: string;
  event_type: string;
  actor_user_id: string | null;
  actor_membership_id: string | null;
  payload: Record<string, unknown>;
  created_at: Date;
}

export interface RecordPayoutChangeVerificationRequest {
  callbackVerified?: boolean;
  knownContactVerified?: boolean;
  signedConfirmation?: boolean;
  notes?: string | null;
}

export interface RejectPayoutChangeRequest {
  reason: string;
}

export interface CancelPayoutChangeRequest {
  reason: string;
}

export interface ApprovePayoutChangeExceptionRequest {
  reason: string;
  expiresAt: string;
}

export interface PayoutChangeApprovalResponse {
  id: string;
  approverMembershipId: string;
  role: string;
  approvedAt: string;
}

export interface PayoutChangeResponse {
  id: string;
  vendorId: string;
  vendorName: string;
  vendorRiskCategory: string;
  previousAddressId: string | null;
  newAddressId: string;
  newPayoutAddress: string;
  requestedByMembershipId: string | null;
  requestedByVendorPortalAccessId: string | null;
  reason: string;
  status: string;
  callbackVerified: boolean;
  knownContactVerified: boolean;
  signedConfirmation: boolean;
  verificationComplete: boolean;
  verificationNotes: string | null;
  verifiedByMembershipId: string | null;
  verifiedAt: string | null;
  coolingOffHours: number;
  coolingOffUntil: string | null;
  exceptionReason: string | null;
  exceptionExpiresAt: string | null;
  exceptionApprovedByMembershipId: string | null;
  exceptionApprovedAt: string | null;
  exceptionActive: boolean;
  approvedAt: string | null;
  rejectedReason: string | null;
  rejectedByMembershipId: string | null;
  rejectedAt: string | null;
  cancelledReason: string | null;
  cancelledByMembershipId: string | null;
  cancelledAt: string | null;
  activatedByMembershipId: string | null;
  activatedAt: string | null;
  requiredApprovals: number;
  approvalCount: number;
  approvals: PayoutChangeApprovalResponse[];
  createdAt: string;
  updatedAt: string;
}

export interface CreatePayoutChangeRequestInput {
  organizationId: string;
  vendorId: string;
  previousAddressId: string | null;
  newAddressId: string;
  requestedByMembershipId: string | null;
  requestedByVendorPortalAccessId: string | null;
  reason: string;
}

@Injectable()
export class PayoutChangeService {
  constructor(private readonly database: DatabaseService) {}

  async list(context: TenantContext): Promise<PayoutChangeResponse[]> {
    return this.database.withTenant(context, async (database) => {
      const result = await database.query<PayoutChangeRow>(
        `${selectRequestSql}
         WHERE request.organization_id=$1
         ORDER BY request.created_at DESC
         LIMIT 100`,
        [context.organizationId],
      );
      return Promise.all(
        result.rows.map((row) => this.addApprovals(database, row)),
      );
    });
  }

  async get(
    context: TenantContext,
    requestId: string,
  ): Promise<PayoutChangeResponse> {
    const id = requireUuid(requestId, 'requestId');
    return this.database.withTenant(context, (database) =>
      this.readRequest(database, context.organizationId, id),
    );
  }

  async coolingOffQueue(
    context: TenantContext,
  ): Promise<PayoutChangeResponse[]> {
    requireApprovalRole(context);
    return this.database.withTenant(context, async (database) => {
      const result = await database.query<PayoutChangeRow>(
        `${selectRequestSql}
         WHERE request.organization_id=$1 AND request.status='COOLING_OFF'
         ORDER BY request.cooling_off_until ASC
         LIMIT 100`,
        [context.organizationId],
      );
      return Promise.all(
        result.rows.map((row) => this.addApprovals(database, row)),
      );
    });
  }

  async exportAudit(
    context: TenantContext,
    requestId: string,
  ): Promise<{
    schemaVersion: number;
    exportedAt: string;
    request: PayoutChangeResponse;
    events: Array<{
      id: string;
      eventType: string;
      actorUserId: string | null;
      actorMembershipId: string | null;
      payload: Record<string, unknown>;
      createdAt: string;
    }>;
  }> {
    requireApprovalRole(context);
    const id = requireUuid(requestId, 'requestId');
    return this.database.withTenant(context, async (database) => {
      const request = await this.readRequest(
        database,
        context.organizationId,
        id,
      );
      const events = await database.query<PayoutAuditEventRow>(
        `
          SELECT id,event_type,actor_user_id,actor_membership_id,payload,
            created_at
          FROM opes.audit_events
          WHERE organization_id=$1
            AND subject_type='vendor_payout_change_request'
            AND subject_id=$2
          ORDER BY created_at ASC,id ASC
        `,
        [context.organizationId, id],
      );
      return {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        request,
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

  async recordVerification(
    context: TenantContext,
    requestId: string,
    input: RecordPayoutChangeVerificationRequest,
  ): Promise<PayoutChangeResponse> {
    requireApprovalRole(context);
    const id = requireUuid(requestId, 'requestId');

    return this.database.withTenant(context, async (database) => {
      const request = await lockRequest(database, context.organizationId, id);
      if (request.status !== 'PENDING_VERIFICATION') {
        throw new ConflictException(
          'Payout change is not awaiting verification',
        );
      }
      if (request.requested_by_membership_id === context.membershipId) {
        throw new ForbiddenException(
          'The requester cannot verify the payout change',
        );
      }
      const callbackVerified =
        input.callbackVerified ?? request.callback_verified;
      const knownContactVerified =
        input.knownContactVerified ?? request.known_contact_verified;
      const signedConfirmation =
        input.signedConfirmation ?? request.signed_confirmation;
      const notes = normalizeNotes(input.notes, request.verification_notes);
      const complete =
        callbackVerified && (knownContactVerified || signedConfirmation);

      await database.query(
        `
          UPDATE opes.vendor_payout_change_requests
             SET callback_verified=$3,known_contact_verified=$4,
                 signed_confirmation=$5,verification_notes=$6,
                 verified_by_membership_id=$7,verified_at=now(),
                 status=$8,updated_at=now()
           WHERE organization_id=$1 AND id=$2
        `,
        [
          context.organizationId,
          id,
          callbackVerified,
          knownContactVerified,
          signedConfirmation,
          notes,
          context.membershipId,
          complete ? 'PENDING_APPROVAL' : 'PENDING_VERIFICATION',
        ],
      );
      await audit(database, context, 'vendor.payout_change_verified', id, {
        callbackVerified,
        knownContactVerified,
        signedConfirmation,
        complete,
      });
      return this.readRequest(database, context.organizationId, id);
    });
  }

  async approve(
    context: TenantContext,
    requestId: string,
  ): Promise<PayoutChangeResponse> {
    requireApprovalRole(context);
    const id = requireUuid(requestId, 'requestId');

    return this.database.withTenant(context, async (database) => {
      const request = await lockRequest(database, context.organizationId, id);
      if (request.status !== 'PENDING_APPROVAL') {
        throw new ConflictException('Payout change is not awaiting approval');
      }
      if (request.requested_by_membership_id === context.membershipId) {
        throw new ForbiddenException(
          'The requester cannot approve the payout change',
        );
      }

      await database.query(
        `
          INSERT INTO opes.vendor_payout_change_approvals(
            organization_id,request_id,approver_membership_id,role
          )
          VALUES($1,$2,$3,$4)
          ON CONFLICT(organization_id,request_id,approver_membership_id) DO NOTHING
        `,
        [context.organizationId, id, context.membershipId, context.role],
      );
      const count = await database.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM opes.vendor_payout_change_approvals
          WHERE organization_id=$1 AND request_id=$2`,
        [context.organizationId, id],
      );
      if ((count.rows[0]?.count ?? 0) >= REQUIRED_APPROVALS) {
        const coolingOffHours = await resolveCoolingOffHours(
          database,
          context.organizationId,
          request.vendor_risk_category,
        );
        await database.query(
          `
            UPDATE opes.vendor_payout_change_requests
               SET status='COOLING_OFF',approved_at=now(),
                   cooling_off_hours=$3,
                   cooling_off_until=now()+make_interval(hours=>$3),
                   updated_at=now()
             WHERE organization_id=$1 AND id=$2
          `,
          [context.organizationId, id, coolingOffHours],
        );
        await audit(database, context, 'vendor.payout_change_approved', id, {
          approvalCount: count.rows[0]?.count ?? 0,
          coolingOffHours,
          vendorRiskCategory: request.vendor_risk_category,
        });
      }
      return this.readRequest(database, context.organizationId, id);
    });
  }

  async approveException(
    context: TenantContext,
    requestId: string,
    input: ApprovePayoutChangeExceptionRequest,
  ): Promise<PayoutChangeResponse> {
    requireApprovalRole(context);
    const id = requireUuid(requestId, 'requestId');
    const reason = requireText(input.reason, 'reason', 3, 500);
    const expiresAt = requireFutureDate(input.expiresAt, 'expiresAt');

    return this.database.withTenant(context, async (database) => {
      const request = await lockRequest(database, context.organizationId, id);
      if (request.status !== 'COOLING_OFF') {
        throw new ConflictException('Payout change is not in cooling-off');
      }
      if (request.requested_by_membership_id === context.membershipId) {
        throw new ForbiddenException(
          'The requester cannot approve a cooling-off exception',
        );
      }
      if (
        request.cooling_off_until !== null &&
        expiresAt.getTime() > request.cooling_off_until.getTime()
      ) {
        throw new BadRequestException(
          'Exception expiry cannot exceed the cooling-off end',
        );
      }
      if (
        request.exception_expires_at !== null &&
        request.exception_expires_at.getTime() > Date.now()
      ) {
        throw new ConflictException(
          'An active cooling-off exception already exists',
        );
      }
      await database.query(
        `
          UPDATE opes.vendor_payout_change_requests
             SET exception_reason=$3,exception_expires_at=$4,
                 exception_approved_by_membership_id=$5,
                 exception_approved_at=now(),updated_at=now()
           WHERE organization_id=$1 AND id=$2
        `,
        [
          context.organizationId,
          id,
          reason,
          expiresAt.toISOString(),
          context.membershipId,
        ],
      );
      await audit(
        database,
        context,
        'vendor.payout_change_exception_approved',
        id,
        { reason, expiresAt: expiresAt.toISOString() },
      );
      return this.readRequest(database, context.organizationId, id);
    });
  }

  async reject(
    context: TenantContext,
    requestId: string,
    input: RejectPayoutChangeRequest,
  ): Promise<PayoutChangeResponse> {
    requireApprovalRole(context);
    const id = requireUuid(requestId, 'requestId');
    const reason = requireText(input.reason, 'reason', 3, 500);

    return this.database.withTenant(context, async (database) => {
      const request = await lockRequest(database, context.organizationId, id);
      if (['ACTIVATED', 'REJECTED', 'CANCELLED'].includes(request.status)) {
        throw new ConflictException('Payout change is already closed');
      }
      await database.query(
        `
          UPDATE opes.vendor_payout_change_requests
             SET status='REJECTED',rejected_reason=$3,
                 rejected_by_membership_id=$4,rejected_at=now(),updated_at=now()
           WHERE organization_id=$1 AND id=$2
        `,
        [context.organizationId, id, reason, context.membershipId],
      );
      await database.query(
        `UPDATE opes.vendor_payout_addresses
            SET status='REJECTED',updated_at=now()
          WHERE organization_id=$1 AND id=$2`,
        [context.organizationId, request.new_address_id],
      );
      await restoreVendorStatus(
        database,
        context.organizationId,
        request.vendor_id,
      );
      await audit(database, context, 'vendor.payout_change_rejected', id, {
        reason,
      });
      return this.readRequest(database, context.organizationId, id);
    });
  }

  async cancel(
    context: TenantContext,
    requestId: string,
    input: CancelPayoutChangeRequest,
  ): Promise<PayoutChangeResponse> {
    const id = requireUuid(requestId, 'requestId');
    const reason = requireText(input.reason, 'reason', 3, 500);

    return this.database.withTenant(context, async (database) => {
      const request = await lockRequest(database, context.organizationId, id);
      if (
        !approvalRoles.includes(context.role as ApprovalRole) &&
        request.requested_by_membership_id !== context.membershipId
      ) {
        throw new ForbiddenException(
          'Only finance roles or the requester can cancel a payout change',
        );
      }
      if (
        !['PENDING_VERIFICATION', 'PENDING_APPROVAL', 'COOLING_OFF'].includes(
          request.status,
        )
      ) {
        throw new ConflictException('Payout change is already closed');
      }
      await database.query(
        `
          UPDATE opes.vendor_payout_change_requests
             SET status='CANCELLED',cancelled_reason=$3,
                 cancelled_by_membership_id=$4,cancelled_at=now(),updated_at=now()
           WHERE organization_id=$1 AND id=$2
        `,
        [context.organizationId, id, reason, context.membershipId],
      );
      await database.query(
        `UPDATE opes.vendor_payout_addresses
            SET status='REJECTED',updated_at=now()
          WHERE organization_id=$1 AND id=$2`,
        [context.organizationId, request.new_address_id],
      );
      await restoreVendorStatus(
        database,
        context.organizationId,
        request.vendor_id,
      );
      await audit(database, context, 'vendor.payout_change_cancelled', id, {
        reason,
      });
      return this.readRequest(database, context.organizationId, id);
    });
  }

  async activate(
    context: TenantContext,
    requestId: string,
  ): Promise<PayoutChangeResponse> {
    requireApprovalRole(context);
    const id = requireUuid(requestId, 'requestId');

    return this.database.withTenant(context, async (database) => {
      const request = await lockRequest(database, context.organizationId, id);
      if (request.status !== 'COOLING_OFF') {
        throw new ConflictException('Payout change is not in cooling-off');
      }
      const coolingOffElapsed =
        request.cooling_off_until !== null &&
        request.cooling_off_until.getTime() <= Date.now();
      const exceptionActive =
        request.exception_reason !== null &&
        request.exception_expires_at != null &&
        request.exception_expires_at.getTime() > Date.now() &&
        request.exception_approved_by_membership_id !== null &&
        request.exception_approved_by_membership_id !==
          request.requested_by_membership_id;
      if (!coolingOffElapsed && !exceptionActive) {
        throw new ConflictException(
          'Payout change cooling-off has not elapsed',
        );
      }
      const address = await database.query<{
        environment: string;
        chain_id: number;
        asset_address: string;
        status: string;
      }>(
        `
          SELECT environment,chain_id,asset_address,status
          FROM opes.vendor_payout_addresses
          WHERE organization_id=$1 AND id=$2
          FOR UPDATE
        `,
        [context.organizationId, request.new_address_id],
      );
      const target = address.rows[0];
      if (target === undefined || target.status !== 'PENDING_REVIEW') {
        throw new ConflictException(
          'Payout address is not awaiting activation',
        );
      }

      await database.query(
        `
          UPDATE opes.vendor_payout_addresses
             SET status='SUPERSEDED',updated_at=now()
           WHERE organization_id=$1 AND vendor_id=$2 AND environment=$3
             AND chain_id=$4 AND lower(asset_address)=lower($5)
             AND status='VERIFIED_ACTIVE'
        `,
        [
          context.organizationId,
          request.vendor_id,
          target.environment,
          target.chain_id,
          target.asset_address,
        ],
      );
      await database.query(
        `
          UPDATE opes.vendor_payout_addresses
             SET status='VERIFIED_ACTIVE',verified_by_membership_id=$3,
                 verified_at=now(),updated_at=now()
           WHERE organization_id=$1 AND id=$2
        `,
        [context.organizationId, request.new_address_id, context.membershipId],
      );
      await database.query(
        `
          UPDATE opes.vendors
             SET status='VERIFIED',version=version+1,updated_at=now()
           WHERE organization_id=$1 AND id=$2
        `,
        [context.organizationId, request.vendor_id],
      );
      await database.query(
        `
          UPDATE opes.vendor_payout_change_requests
             SET status='ACTIVATED',activated_by_membership_id=$3,
                 activated_at=now(),updated_at=now()
           WHERE organization_id=$1 AND id=$2
        `,
        [context.organizationId, id, context.membershipId],
      );
      await audit(database, context, 'vendor.payout_change_activated', id, {
        newAddressId: request.new_address_id,
        exceptionUsed: exceptionActive,
        exceptionReason: exceptionActive ? request.exception_reason : null,
      });
      return this.readRequest(database, context.organizationId, id);
    });
  }

  private async readRequest(
    database: TenantDatabase,
    organizationId: string,
    requestId: string,
  ): Promise<PayoutChangeResponse> {
    const result = await database.query<PayoutChangeRow>(
      `${selectRequestSql}
       WHERE request.organization_id=$1 AND request.id=$2`,
      [organizationId, requestId],
    );
    const row = result.rows[0];
    if (row === undefined)
      throw new NotFoundException('Payout change not found');
    return this.addApprovals(database, row);
  }

  private async addApprovals(
    database: TenantDatabase,
    row: PayoutChangeRow,
  ): Promise<PayoutChangeResponse> {
    const approvals = await database.query<PayoutChangeApprovalRow>(
      `
        SELECT id,approver_membership_id,role,approved_at
        FROM opes.vendor_payout_change_approvals
        WHERE organization_id=$1 AND request_id=$2
        ORDER BY approved_at ASC
      `,
      [row.organization_id, row.id],
    );
    return mapRequest(row, approvals.rows);
  }
}

export async function recordPayoutChangeRequest(
  database: TenantDatabase,
  input: CreatePayoutChangeRequestInput,
): Promise<void> {
  await database.query(
    `
      INSERT INTO opes.vendor_payout_change_requests(
        organization_id,vendor_id,previous_address_id,new_address_id,
        requested_by_membership_id,requested_by_vendor_portal_access_id,reason
      )
      VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(organization_id,new_address_id) DO NOTHING
    `,
    [
      input.organizationId,
      input.vendorId,
      input.previousAddressId,
      input.newAddressId,
      input.requestedByMembershipId,
      input.requestedByVendorPortalAccessId,
      input.reason,
    ],
  );
}

const selectRequestSql = `
  SELECT request.id,request.organization_id,request.vendor_id,
    vendor.display_name AS vendor_name,
    vendor.risk_category AS vendor_risk_category,
    request.previous_address_id,request.new_address_id,
    address.payout_address AS new_payout_address,
    request.requested_by_membership_id,
    request.requested_by_vendor_portal_access_id,request.reason,request.status,
    request.callback_verified,request.known_contact_verified,
    request.signed_confirmation,request.verification_notes,
    request.verified_by_membership_id,request.verified_at,
    request.cooling_off_hours,request.cooling_off_until,request.approved_at,
    request.exception_reason,request.exception_expires_at,
    request.exception_approved_by_membership_id,request.exception_approved_at,
    request.rejected_reason,request.rejected_by_membership_id,request.rejected_at,
    request.cancelled_reason,request.cancelled_by_membership_id,
    request.cancelled_at,
    request.activated_by_membership_id,request.activated_at,
    (SELECT count(*)::int FROM opes.vendor_payout_change_approvals approval
      WHERE approval.organization_id=request.organization_id
        AND approval.request_id=request.id) AS approval_count,
    request.created_at,request.updated_at
  FROM opes.vendor_payout_change_requests request
  JOIN opes.vendors vendor
    ON vendor.organization_id=request.organization_id
   AND vendor.id=request.vendor_id
  JOIN opes.vendor_payout_addresses address
    ON address.organization_id=request.organization_id
   AND address.id=request.new_address_id
`;

async function lockRequest(
  database: TenantDatabase,
  organizationId: string,
  requestId: string,
): Promise<PayoutChangeRow> {
  const result = await database.query<PayoutChangeRow>(
    `${selectRequestSql}
     WHERE request.organization_id=$1 AND request.id=$2
     FOR UPDATE OF request`,
    [organizationId, requestId],
  );
  const row = result.rows[0];
  if (row === undefined) throw new NotFoundException('Payout change not found');
  return row;
}

async function restoreVendorStatus(
  database: TenantDatabase,
  organizationId: string,
  vendorId: string,
): Promise<void> {
  await database.query(
    `
      UPDATE opes.vendors vendor
         SET status=CASE WHEN EXISTS (
               SELECT 1 FROM opes.vendor_payout_addresses address
               WHERE address.organization_id=vendor.organization_id
                 AND address.vendor_id=vendor.id
                 AND address.status='VERIFIED_ACTIVE'
             ) THEN 'VERIFIED' ELSE 'PENDING_REVIEW' END,
             version=version+1,updated_at=now()
       WHERE vendor.organization_id=$1 AND vendor.id=$2
    `,
    [organizationId, vendorId],
  );
}

async function audit(
  database: TenantDatabase,
  context: TenantContext,
  eventType: string,
  subjectId: string,
  payload: unknown,
): Promise<void> {
  await database.query(
    `
      INSERT INTO opes.audit_events(
        organization_id,actor_user_id,actor_membership_id,event_type,
        subject_type,subject_id,payload
      )
      VALUES($1,$2,$3,$4,'vendor_payout_change_request',$5,$6::jsonb)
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

function mapRequest(
  row: PayoutChangeRow,
  approvals: PayoutChangeApprovalRow[],
): PayoutChangeResponse {
  return {
    id: row.id,
    vendorId: row.vendor_id,
    vendorName: row.vendor_name,
    vendorRiskCategory: row.vendor_risk_category ?? 'STANDARD',
    previousAddressId: row.previous_address_id,
    newAddressId: row.new_address_id,
    newPayoutAddress: row.new_payout_address,
    requestedByMembershipId: row.requested_by_membership_id,
    requestedByVendorPortalAccessId: row.requested_by_vendor_portal_access_id,
    reason: row.reason,
    status: row.status,
    callbackVerified: row.callback_verified,
    knownContactVerified: row.known_contact_verified,
    signedConfirmation: row.signed_confirmation,
    verificationComplete:
      row.callback_verified &&
      (row.known_contact_verified || row.signed_confirmation),
    verificationNotes: row.verification_notes,
    verifiedByMembershipId: row.verified_by_membership_id,
    verifiedAt: row.verified_at?.toISOString() ?? null,
    coolingOffHours: row.cooling_off_hours,
    coolingOffUntil: row.cooling_off_until?.toISOString() ?? null,
    exceptionReason: row.exception_reason,
    exceptionExpiresAt: row.exception_expires_at?.toISOString() ?? null,
    exceptionApprovedByMembershipId: row.exception_approved_by_membership_id,
    exceptionApprovedAt: row.exception_approved_at?.toISOString() ?? null,
    exceptionActive:
      row.exception_expires_at != null &&
      row.exception_expires_at.getTime() > Date.now() &&
      row.exception_approved_by_membership_id !== null &&
      row.exception_approved_by_membership_id !==
        row.requested_by_membership_id,
    approvedAt: row.approved_at?.toISOString() ?? null,
    rejectedReason: row.rejected_reason,
    rejectedByMembershipId: row.rejected_by_membership_id,
    rejectedAt: row.rejected_at?.toISOString() ?? null,
    cancelledReason: row.cancelled_reason,
    cancelledByMembershipId: row.cancelled_by_membership_id,
    cancelledAt: row.cancelled_at?.toISOString() ?? null,
    activatedByMembershipId: row.activated_by_membership_id,
    activatedAt: row.activated_at?.toISOString() ?? null,
    requiredApprovals: REQUIRED_APPROVALS,
    approvalCount: row.approval_count,
    approvals: approvals.map((approval) => ({
      id: approval.id,
      approverMembershipId: approval.approver_membership_id,
      role: approval.role,
      approvedAt: approval.approved_at.toISOString(),
    })),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function requireApprovalRole(context: TenantContext): void {
  if (!approvalRoles.includes(context.role as ApprovalRole)) {
    throw new ForbiddenException(
      'Only owners, admins and approvers can manage payout changes',
    );
  }
}

function requireUuid(value: string, name: string): string {
  if (!/^[0-9a-fA-F-]{36}$/.test(value)) {
    throw new BadRequestException(`${name} must be a UUID`);
  }
  return value.toLowerCase();
}

function requireText(
  value: string | undefined,
  name: string,
  minimum: number,
  maximum: number,
): string {
  const text = value?.trim();
  if (text === undefined || text.length < minimum || text.length > maximum) {
    throw new BadRequestException(
      `${name} must be between ${minimum} and ${maximum} characters`,
    );
  }
  return text;
}

function normalizeNotes(
  value: string | null | undefined,
  current: string | null,
): string | null {
  if (value === undefined) return current;
  if (value === null) return null;
  const text = value.trim();
  if (text.length > 2000) {
    throw new BadRequestException('notes must be at most 2000 characters');
  }
  return text || null;
}

async function resolveCoolingOffHours(
  database: TenantDatabase,
  organizationId: string,
  riskCategory: string,
): Promise<number> {
  const result = await database.query<{ hours: number }>(
    `
      SELECT CASE $2
        WHEN 'LOW' THEN COALESCE(policy.low_risk_hours,24)
        WHEN 'HIGH' THEN COALESCE(policy.high_risk_hours,72)
        ELSE COALESCE(policy.standard_risk_hours,48)
      END::int AS hours
      FROM (SELECT 1) AS seed
      LEFT JOIN opes.payout_change_policies policy
        ON policy.organization_id=$1
    `,
    [organizationId, riskCategory],
  );
  return result.rows[0]?.hours ?? 48;
}

function requireFutureDate(value: unknown, name: string): Date {
  if (typeof value !== 'string') {
    throw new BadRequestException(`${name} must be an ISO timestamp`);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException(`${name} must be an ISO timestamp`);
  }
  if (date.getTime() <= Date.now()) {
    throw new BadRequestException(`${name} must be in the future`);
  }
  return date;
}
