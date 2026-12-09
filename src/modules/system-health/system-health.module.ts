import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ActivityTrackerService } from './services/activity-tracker.service.js';
import { SystemHealthService } from './services/system-health.service.js';
import { ActivityTrackerInterceptor } from './interceptors/activity-tracker.interceptor.js';
import { SystemHealthController } from './controllers/system-health.controller.js';

@Module({
  controllers: [SystemHealthController],
  providers: [
    PrismaService,
    ActivityTrackerService,
    SystemHealthService,
    {
      provide: APP_INTERCEPTOR,
      useClass: ActivityTrackerInterceptor,
    },
  ],
  exports: [ActivityTrackerService, SystemHealthService],
})
export class SystemHealthModule {}
