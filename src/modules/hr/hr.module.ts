import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service.js';
import { MailModule } from '../mail/mail.module.js';
import { EmployeeService } from './services/employee.service.js';
import { AttendanceService } from './services/attendance.service.js';
import { LeaveService } from './services/leave.service.js';
import { SalaryAdvanceService } from './services/salary-advance.service.js';
import { PerformanceService } from './services/performance.service.js';
import { PayrollService } from './services/payroll.service.js';
import { PayslipPdfGenerator } from './generators/payslip-pdf.generator.js';
import { EmployeeController } from './controllers/employee.controller.js';
import { AttendanceController } from './controllers/attendance.controller.js';
import { HrOperationsController } from './controllers/hr-operations.controller.js';
import { PayrollController } from './controllers/payroll.controller.js';

@Module({
  imports: [ScheduleModule.forRoot(), MailModule],
  controllers: [
    EmployeeController,
    AttendanceController,
    HrOperationsController,
    PayrollController,
  ],
  providers: [
    PrismaService,
    EmployeeService,
    AttendanceService,
    LeaveService,
    SalaryAdvanceService,
    PerformanceService,
    PayrollService,
    PayslipPdfGenerator,
  ],
  exports: [
    EmployeeService,
    AttendanceService,
    LeaveService,
    SalaryAdvanceService,
    PerformanceService,
    PayrollService,
  ],
})
export class HrModule {}
