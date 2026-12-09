import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { PrismaService } from '../../prisma/prisma.service.js';
import { MailModule } from '../mail/mail.module.js';
import { ActivityTrackerService } from './services/activity-tracker.service.js';
import { SystemHealthService } from './services/system-health.service.js';
import { MonthlySummaryService } from './services/monthly-summary.service.js';
import { ColdArchiveService } from './services/cold-archive.service.js';
import { HealthAlertService } from './services/health-alert.service.js';
import { DataQualityService } from './services/data-quality.service.js';
import { AccountingPeriodService } from './services/accounting-period.service.js';
import { ActivityTrackerInterceptor } from './interceptors/activity-tracker.interceptor.js';
import { SystemHealthController } from './controllers/system-health.controller.js';

@Module({
  imports: [MailModule],
  controllers: [SystemHealthController],
  providers: [
    PrismaService,
    ActivityTrackerService,
    SystemHealthService,
    MonthlySummaryService,
    ColdArchiveService,
    HealthAlertService,
    DataQualityService,
    AccountingPeriodService,
    {
      provide: APP_INTERCEPTOR,
      useClass: ActivityTrackerInterceptor,
    },
  ],
  exports: [
    ActivityTrackerService,
    SystemHealthService,
    MonthlySummaryService,
    ColdArchiveService,
    HealthAlertService,
    DataQualityService,
    AccountingPeriodService,
  ],
})
export class SystemHealthModule {}
