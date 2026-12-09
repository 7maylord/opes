import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DatabaseService,
  TenantDatabase,
} from '../../core/database/database.service';
import { TenantContext } from '../../core/database/tenant-context';

const riskCategories = ['LOW', 'STANDARD', 'HIGH'] as const;
type RiskCategory = (typeof riskCategories)[number];

interface VendorRiskRow {
  id: string;
  display_name: string;
  status: string;
  risk_category: string;
  updated_at: Date;
}

export interface VendorRiskResponse {
  id: string;
  displayName: string;
  status: string;
  riskCategory: string;
  updatedAt: string;
}

export interface SetVendorRiskRequest {
  riskCategory: string;
}

@Injectable()
export class VendorRiskService {
  constructor(private readonly database: DatabaseService) {}

  async list(context: TenantContext): Promise<VendorRiskResponse[]> {
    return this.database.withTenant(context, async (database) => {
      const result = await database.query<VendorRiskRow>(
        `
          SELECT id,display_name,status,risk_category,updated_at
          FROM opes.vendors
          WHERE organization_id=$1
          ORDER BY display_name ASC
          LIMIT 500
        `,
        [context.organizationId],
      );
      return result.rows.map(mapVendor);
    });
  }

  async setRiskCategory(
    context: TenantContext,
    vendorId: string,
    input: SetVendorRiskRequest,
  ): Promise<VendorRiskResponse> {
    if (context.role !== 'OWNER' && context.role !== 'ADMIN') {
      throw new ForbiddenException(
        'Only owners and admins can change vendor risk categories',
      );
    }
    const id = requireUuid(vendorId, 'vendorId');
    if (
      typeof input.riskCategory !== 'string' ||
      !riskCategories.includes(input.riskCategory as RiskCategory)
    ) {
      throw new BadRequestException(
        'riskCategory must be LOW, STANDARD or HIGH',
      );
    }
    return this.database.withTenant(context, async (database) => {
      const result = await database.query<VendorRiskRow>(
        `
          UPDATE opes.vendors
             SET risk_category=$3,updated_at=now()
           WHERE organization_id=$1 AND id=$2
           RETURNING id,display_name,status,risk_category,updated_at
        `,
        [context.organizationId, id, input.riskCategory],
      );
      const vendor = result.rows[0];
      if (vendor === undefined) {
        throw new NotFoundException('Vendor not found');
      }
      await recordVendorRiskAudit(database, context, id, input.riskCategory);
      return mapVendor(vendor);
    });
  }
}

function mapVendor(row: VendorRiskRow): VendorRiskResponse {
  return {
    id: row.id,
    displayName: row.display_name,
    status: row.status,
    riskCategory: row.risk_category,
    updatedAt: row.updated_at.toISOString(),
  };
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

async function recordVendorRiskAudit(
  database: TenantDatabase,
  context: TenantContext,
  vendorId: string,
  riskCategory: string,
): Promise<void> {
  await database.query(
    `
      INSERT INTO opes.audit_events(
        organization_id,actor_user_id,actor_membership_id,event_type,
        subject_type,subject_id,payload
      )
      VALUES($1,$2,$3,'vendor.risk_category_changed','VENDOR',$4,$5::jsonb)
    `,
    [
      context.organizationId,
      context.userId,
      context.membershipId,
      vendorId,
      JSON.stringify({ riskCategory }),
    ],
  );
}
