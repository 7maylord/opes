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
import { PayoutChangePolicyService } from './payout-change-policy.service';
import type { UpdatePayoutChangePolicyRequest } from './payout-change-policy.service';

@Controller('organizations/:organizationId/payout-change-policy')
export class PayoutChangePolicyController {
  constructor(
    private readonly policies: PayoutChangePolicyService,
    private readonly sessions: SessionService,
    private readonly contexts: TenantContextService,
  ) {}

  @Get()
  async get(
    @Param('organizationId') organizationId: string,
    @Headers('authorization') authorization?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.policies.get(
      await this.context(organizationId, authorization, correlationId),
    );
  }

  @Put()
  async update(
    @Param('organizationId') organizationId: string,
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-correlation-id') correlationId: string | undefined,
    @Body() body: UpdatePayoutChangePolicyRequest,
  ) {
    return this.policies.update(
      await this.context(organizationId, authorization, correlationId),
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
