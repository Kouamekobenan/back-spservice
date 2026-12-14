import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { AppController } from './app.controller';
import { ConfigModule } from '@nestjs/config';
import { AppService } from './app.service';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { UserModule } from './modules/auth/users/user.module';
import { AuthModule } from './modules/auth/auth.module';
import { ShopModule } from './modules/shop/shop.module.js';
import { CategoryModule } from './modules/category/category.module.js';
import { UnitModule } from './modules/unit/unit.module.js';
import { ProductModule } from './modules/product/product.module.js';
import { ProductComponentModule } from './modules/product-component/product-component.module.js';
import { ProductBatchModule } from './modules/product-batch/product-batch.module.js';
import { CustomerModule } from './modules/customer/customer.module.js';
import { CreditPaymentModule } from './modules/credit-payment/credit-payment.module.js';
import { CashSessionModule } from './modules/cash-session/cash-session.module.js';
import { SaleModule } from './modules/sale/sale.module.js';
import { QuoteModule } from './modules/quote/quote.module.js';
import { DebtReminderModule } from './modules/debt-reminder/debt-reminder.module.js';
import { HrModule } from './modules/hr/hr.module.js';
import { SystemHealthModule } from './modules/system-health/system-health.module.js';
import { SupplierModule } from './modules/supplier/supplier.module.js';
import { PurchaseOrderModule } from './modules/purchase-order/purchase-order.module.js';
import { StockTransferModule } from './modules/stock-transfer/stock-transfer.module.js';
import { ExpenseModule } from './modules/expense/expense.module.js';
import { ShopSettingModule } from './modules/shop-setting/shop-setting.module.js';
import { AuditLogModule } from './modules/audit-log/audit-log.module.js';
import { UserShopAccessModule } from './modules/user-shop-access/user-shop-access.module';
import { SuperAdminModule } from './modules/dashbord-superAdmin/superAdmin.module.js';
import { SyncQueueModule } from './modules/sync-queue/sync-queue.module.js';
import { SyncModule } from './modules/sync/sync.module.js';
import { CashierDashboardModule } from './modules/cashier-dashboard/cashier-dashboard.module.js';
import { ReportExportModule } from './modules/report-export/report-export.module.js';
import { InventoryDashboardModule } from './modules/inventory-dashboard/inventory-dashboard.module.js';
import { MailModule } from './modules/mail/mail.module';
import { ReportSchedulerModule } from './modules/report-scheduler/report-scheduler.module';

import { PrismaModule } from './prisma/prisma.module.js';

@Module({
  imports: [
    //  ConfigModule (sans les options de ServeStatic)
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    PrismaModule,
    EventEmitterModule.forRoot(),
    // Protection anti-DDoS / anti-brute-force (300 req/min par IP réelle — compatible multi-caisses en boutique)
    ThrottlerModule.forRoot([
      {
        name: 'default',
        ttl: 60_000,
        limit: 300,
      },
    ]),
    // Vos autres modules
    UserModule,
    AuthModule,
    ShopModule,
    CategoryModule,
    UnitModule,
    ProductModule,
    ProductComponentModule,
    ProductBatchModule,
    CustomerModule,
    CreditPaymentModule,
    CashSessionModule,
    SaleModule,
    QuoteModule,
    DebtReminderModule,
    HrModule,
    SystemHealthModule,
    SupplierModule,
    PurchaseOrderModule,
    StockTransferModule,
    ExpenseModule,
    ShopSettingModule,
    AuditLogModule,
    UserShopAccessModule,
    SuperAdminModule,
    SyncQueueModule,
    SyncModule,
    CashierDashboardModule,
    ReportExportModule,
    InventoryDashboardModule,
    MailModule,
    ReportSchedulerModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
