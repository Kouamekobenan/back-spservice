import { Module } from '@nestjs/common';
import { SaleController } from './presentation/controllers/sale.controller.js';
import { CreateSaleUseCase }   from './application/usecases/create-sale.usecase.js';
import { SendSaleReceiptEmailUseCase } from './application/usecases/send-sale-receipt-email.usecase.js';
import { DiscountAuditService } from './application/services/discount-audit.service.js';
import { MailModule } from '../mail/mail.module.js';
import { FindSaleByIdUseCase } from './application/usecases/find-sale-by-id.usecase.js';
import { FindAllSalesUseCase } from './application/usecases/find-all-sales.usecase.js';
import { VoidSaleUseCase }     from './application/usecases/void-sale.usecase.js';
import { RefundSaleUseCase }   from './application/usecases/refund-sale.usecase.js';
import { PrismaSaleRepository } from './infrastructure/repository/prisma-sale.repository.js';
import { SaleMapper } from './domain/mappers/sale.mapper.js';
import { PrismaService } from '../../prisma/prisma.service.js';

@Module({
  imports: [MailModule],
  controllers: [SaleController],
  providers: [
    PrismaService,
    SaleMapper,
    CreateSaleUseCase,
    SendSaleReceiptEmailUseCase,
    DiscountAuditService,
    FindSaleByIdUseCase,
    FindAllSalesUseCase,
    VoidSaleUseCase,
    RefundSaleUseCase,
    {
      provide: 'ISaleRepository',
      useClass: PrismaSaleRepository,
    },
  ],
  exports: [CreateSaleUseCase, SendSaleReceiptEmailUseCase, DiscountAuditService, FindSaleByIdUseCase, FindAllSalesUseCase, VoidSaleUseCase, RefundSaleUseCase],
})
export class SaleModule {}
