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
import { PaymentRunService } from './payment-run.service';
import type {
  CreatePaymentRunRequest,
  PaymentRunPreviewRequest,
  RejectPaymentRunRequest,
} from './payment-run.service';

@Controller('organizations/:organizationId/payment-runs')
export class PaymentRunController {
  constructor(
    private readonly runs: PaymentRunService,
    private readonly sessions: SessionService,
    private readonly contexts: TenantContextService,
  ) {}

  @Get()
  async list(
    @Param('organizationId') organizationId: string,
    @Headers('authorization') authorization?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.runs.list(
      await this.context(organizationId, authorization, correlationId),
    );
  }

  @Get(':runId/audit')
  async audit(
    @Param('organizationId') organizationId: string,
    @Param('runId') runId: string,
    @Headers('authorization') authorization?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.runs.exportAudit(
      await this.context(organizationId, authorization, correlationId),
      runId,
    );
  }

  @Get(':runId/remittance')
  async remittance(
    @Param('organizationId') organizationId: string,
    @Param('runId') runId: string,
    @Headers('authorization') authorization?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.runs.remittance(
      await this.context(organizationId, authorization, correlationId),
      runId,
    );
  }

  @Post(':runId/remittance/resend')
  async resendRemittance(
    @Param('organizationId') organizationId: string,
    @Param('runId') runId: string,
    @Headers('authorization') authorization?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.runs.resendRemittance(
      await this.context(organizationId, authorization, correlationId),
      runId,
    );
  }

  @Get(':runId')
  async get(
    @Param('organizationId') organizationId: string,
    @Param('runId') runId: string,
    @Headers('authorization') authorization?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.runs.get(
      await this.context(organizationId, authorization, correlationId),
      runId,
    );
  }

  @Post('preview')
  async preview(
    @Param('organizationId') organizationId: string,
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-correlation-id') correlationId: string | undefined,
    @Body() body: PaymentRunPreviewRequest,
  ) {
    return this.runs.preview(
      await this.context(organizationId, authorization, correlationId),
      body,
    );
  }

  @Post()
  async create(
    @Param('organizationId') organizationId: string,
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-correlation-id') correlationId: string | undefined,
    @Body() body: CreatePaymentRunRequest,
  ) {
    return this.runs.create(
      await this.context(organizationId, authorization, correlationId),
      body,
    );
  }

  @Post(':runId/submit')
  async submit(
    @Param('organizationId') organizationId: string,
    @Param('runId') runId: string,
    @Headers('authorization') authorization?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.runs.submit(
      await this.context(organizationId, authorization, correlationId),
      runId,
    );
  }

  @Post(':runId/approve')
  async approve(
    @Param('organizationId') organizationId: string,
    @Param('runId') runId: string,
    @Headers('authorization') authorization?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.runs.approve(
      await this.context(organizationId, authorization, correlationId),
      runId,
    );
  }

  @Post(':runId/reject')
  async reject(
    @Param('organizationId') organizationId: string,
    @Param('runId') runId: string,
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-correlation-id') correlationId: string | undefined,
    @Body() body: RejectPaymentRunRequest,
  ) {
    return this.runs.reject(
      await this.context(organizationId, authorization, correlationId),
      runId,
      body,
    );
  }

  @Post(':runId/execute')
  async execute(
    @Param('organizationId') organizationId: string,
    @Param('runId') runId: string,
    @Headers('authorization') authorization?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.runs.execute(
      await this.context(organizationId, authorization, correlationId),
      runId,
    );
  }

  @Post(':runId/cancel')
  async cancel(
    @Param('organizationId') organizationId: string,
    @Param('runId') runId: string,
    @Headers('authorization') authorization?: string,
    @Headers('x-correlation-id') correlationId?: string,
  ) {
    return this.runs.cancel(
      await this.context(organizationId, authorization, correlationId),
      runId,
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
