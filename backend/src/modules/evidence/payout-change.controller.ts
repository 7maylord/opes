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
import { PayoutChangeService } from './payout-change.service';
import type {
  ApprovePayoutChangeExceptionRequest,
  CancelPayoutChangeRequest,
  RecordPayoutChangeVerificationRequest,
  RejectPayoutChangeRequest,
} from './payout-change.service';

@Controller('organizations/:organizationId/payout-change-requests')
export class PayoutChangeController {
  constructor(
    private readonly changes: PayoutChangeService,
    private readonly sessions: SessionService,
    private readonly contexts: TenantContextService,
  ) {}

  @Get()
  async list(
    @Param('organizationId') organizationId: string,
    @Headers('authorization') authorization?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.changes.list(
      await this.context(organizationId, authorization, correlationId),
    );
  }

  @Get('cooling-off')
  async coolingOffQueue(
    @Param('organizationId') organizationId: string,
    @Headers('authorization') authorization?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.changes.coolingOffQueue(
      await this.context(organizationId, authorization, correlationId),
    );
  }

  @Get(':requestId/audit')
  async audit(
    @Param('organizationId') organizationId: string,
    @Param('requestId') requestId: string,
    @Headers('authorization') authorization?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.changes.exportAudit(
      await this.context(organizationId, authorization, correlationId),
      requestId,
    );
  }

  @Get(':requestId')
  async get(
    @Param('organizationId') organizationId: string,
    @Param('requestId') requestId: string,
    @Headers('authorization') authorization?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.changes.get(
      await this.context(organizationId, authorization, correlationId),
      requestId,
    );
  }

  @Post(':requestId/verification')
  async recordVerification(
    @Param('organizationId') organizationId: string,
    @Param('requestId') requestId: string,
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-correlation-id') correlationId: string | undefined,
    @Body() body: RecordPayoutChangeVerificationRequest,
  ) {
    return this.changes.recordVerification(
      await this.context(organizationId, authorization, correlationId),
      requestId,
      body,
    );
  }

  @Post(':requestId/approve')
  async approve(
    @Param('organizationId') organizationId: string,
    @Param('requestId') requestId: string,
    @Headers('authorization') authorization?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.changes.approve(
      await this.context(organizationId, authorization, correlationId),
      requestId,
    );
  }

  @Post(':requestId/reject')
  async reject(
    @Param('organizationId') organizationId: string,
    @Param('requestId') requestId: string,
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-correlation-id') correlationId: string | undefined,
    @Body() body: RejectPayoutChangeRequest,
  ) {
    return this.changes.reject(
      await this.context(organizationId, authorization, correlationId),
      requestId,
      body,
    );
  }

  @Post(':requestId/cancel')
  async cancel(
    @Param('organizationId') organizationId: string,
    @Param('requestId') requestId: string,
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-correlation-id') correlationId: string | undefined,
    @Body() body: CancelPayoutChangeRequest,
  ) {
    return this.changes.cancel(
      await this.context(organizationId, authorization, correlationId),
      requestId,
      body,
    );
  }

  @Post(':requestId/exception')
  async approveException(
    @Param('organizationId') organizationId: string,
    @Param('requestId') requestId: string,
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-correlation-id') correlationId: string | undefined,
    @Body() body: ApprovePayoutChangeExceptionRequest,
  ) {
    return this.changes.approveException(
      await this.context(organizationId, authorization, correlationId),
      requestId,
      body,
    );
  }

  @Post(':requestId/activate')
  async activate(
    @Param('organizationId') organizationId: string,
    @Param('requestId') requestId: string,
    @Headers('authorization') authorization?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.changes.activate(
      await this.context(organizationId, authorization, correlationId),
      requestId,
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
