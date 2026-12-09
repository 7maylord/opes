import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Put,
  UnauthorizedException,
} from '@nestjs/common';
import { parseBearerToken } from '../../core/auth/auth-header';
import { SessionService } from '../../core/auth/session.service';
import { TenantContextService } from '../../core/database/tenant-context.service';
import { resolveCorrelationId } from '../../core/http/correlation-id';
import { VendorRiskService } from './vendor-risk.service';
import type { SetVendorRiskRequest } from './vendor-risk.service';

@Controller('organizations/:organizationId/vendors')
export class VendorRiskController {
  constructor(
    private readonly vendors: VendorRiskService,
    private readonly sessions: SessionService,
    private readonly contexts: TenantContextService,
  ) {}

  @Get()
  async list(
    @Param('organizationId') organizationId: string,
    @Headers('authorization') authorization?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.vendors.list(
      await this.context(organizationId, authorization, correlationId),
    );
  }

  @Put(':vendorId/risk-category')
  async setRiskCategory(
    @Param('organizationId') organizationId: string,
    @Param('vendorId') vendorId: string,
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-correlation-id') correlationId: string | undefined,
    @Body() body: SetVendorRiskRequest,
  ) {
    return this.vendors.setRiskCategory(
      await this.context(organizationId, authorization, correlationId),
      vendorId,
      body,
    );
  }

  private async context(
    organizationId: string,
    authorization?: string,
    correlationId?: string,
  ) {
    const token = parseBearerToken(authorization);
    if (token === undefined) {
      throw new UnauthorizedException('Bearer session token is required');
    }
    const user = await this.sessions.resolveUser(token);
    if (user === null) {
      throw new UnauthorizedException('Session is invalid or expired');
    }
    return this.contexts.resolve({
      organizationId,
      userId: user.id,
      requestId: resolveCorrelationId(correlationId),
    });
  }
}
