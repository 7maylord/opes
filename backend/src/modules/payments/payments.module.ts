import { Module } from '@nestjs/common';
import { TreasuryModule } from '../treasury/treasury.module';
import { LedgerController } from './ledger.controller';
import { LedgerService } from './ledger.service';
import { PaymentExecutionWorkerService } from './payment-execution-worker.service';
import { PaymentExecutionService } from './payment-execution.service';
import { PaymentReconciliationService } from './payment-reconciliation.service';
import { PaymentWebhookController } from './payment-webhook.controller';
import { PaymentCorrectionController } from './payment-correction.controller';
import { PaymentCorrectionService } from './payment-correction.service';
import { PaymentApprovalRuleController } from './payment-approval-rule.controller';
import { PaymentApprovalRuleService } from './payment-approval-rule.service';
import { PaymentApprovalDelegationController } from './payment-approval-delegation.controller';
import { PaymentApprovalDelegationService } from './payment-approval-delegation.service';
import { VendorRiskController } from './vendor-risk.controller';
import { VendorRiskService } from './vendor-risk.service';
import { PaymentRunController } from './payment-run.controller';
import { PaymentRunService } from './payment-run.service';

@Module({
  imports: [TreasuryModule],
  controllers: [
    LedgerController,
    PaymentWebhookController,
    PaymentCorrectionController,
    PaymentApprovalRuleController,
    PaymentApprovalDelegationController,
    VendorRiskController,
    PaymentRunController,
  ],
  providers: [
    LedgerService,
    PaymentExecutionService,
    PaymentExecutionWorkerService,
    PaymentReconciliationService,
    PaymentCorrectionService,
    PaymentApprovalRuleService,
    PaymentApprovalDelegationService,
    VendorRiskService,
    PaymentRunService,
  ],
  exports: [
    LedgerService,
    PaymentExecutionService,
    PaymentExecutionWorkerService,
    PaymentReconciliationService,
  ],
})
export class PaymentsModule {}
