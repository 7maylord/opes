import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { parseBearerToken } from '../../core/auth/auth-header';
import { SessionService } from '../../core/auth/session.service';
import { TenantContextService } from '../../core/database/tenant-context.service';
import { resolveCorrelationId } from '../../core/http/correlation-id';
import { PaymentApprovalRuleService } from './payment-approval-rule.service';
import type { CreatePaymentApprovalRuleRequest } from './payment-approval-rule.service';

@Controller('organizations/:organizationId/payment-approval-rules')
export class PaymentApprovalRuleController {
  constructor(
    private readonly rules: PaymentApprovalRuleService,
    private readonly sessions: SessionService,
    private readonly contexts: TenantContextService,
  ) {}

  @Get()
  async list(
    @Param('organizationId') organizationId: string,
    @Headers('authorization') authorization?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.rules.list(
      await this.context(organizationId, authorization, correlationId),
    );
  }

  @Post()
  async create(
    @Param('organizationId') organizationId: string,
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-correlation-id') correlationId: string | undefined,
    @Body() body: CreatePaymentApprovalRuleRequest,
  ) {
    return this.rules.create(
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
