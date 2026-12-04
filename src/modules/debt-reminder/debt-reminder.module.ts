import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service.js';
import { MailModule } from '../mail/mail.module.js';
import { DebtReminderController } from './debt-reminder.controller.js';
import { DebtReminderService } from './debt-reminder.service.js';

@Module({
  imports: [ScheduleModule.forRoot(), MailModule],
  controllers: [DebtReminderController],
  providers: [PrismaService, DebtReminderService],
  exports: [DebtReminderService],
})
export class DebtReminderModule {}
