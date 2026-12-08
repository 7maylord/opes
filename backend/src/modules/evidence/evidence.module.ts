import { Module } from '@nestjs/common';
import { PaymentsModule } from '../payments/payments.module';
import { DocumentExtractionService } from './document-extraction.service';
import { DocumentStorageService } from './document-storage.service';
import { EvidenceController } from './evidence.controller';
import { EvidenceService } from './evidence.service';
import { InvoiceModelService } from './invoice-model.service';
import { PayoutChangeController } from './payout-change.controller';
import { PayoutChangeService } from './payout-change.service';
import { ProcurementEvidenceController } from './procurement-evidence.controller';
import { ProcurementEvidenceService } from './procurement-evidence.service';

@Module({
  imports: [PaymentsModule],
  controllers: [
    EvidenceController,
    ProcurementEvidenceController,
    PayoutChangeController,
  ],
  providers: [
    EvidenceService,
    DocumentStorageService,
    DocumentExtractionService,
    InvoiceModelService,
    ProcurementEvidenceService,
    PayoutChangeService,
  ],
  exports: [
    EvidenceService,
    DocumentStorageService,
    DocumentExtractionService,
    InvoiceModelService,
    PayoutChangeService,
  ],
})
export class EvidenceModule {}
