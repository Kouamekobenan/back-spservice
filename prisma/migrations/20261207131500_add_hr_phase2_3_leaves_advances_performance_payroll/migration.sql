-- CreateEnums
DO $$ BEGIN CREATE TYPE "LeaveType" AS ENUM ('PAID_LEAVE', 'SICK_LEAVE', 'UNPAID_LEAVE', 'PERMISSION', 'UNJUSTIFIED_ABSENCE'); EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN CREATE TYPE "LeaveStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED'); EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN CREATE TYPE "AdvanceStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'DISBURSED', 'DEDUCTED'); EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN CREATE TYPE "PayslipStatus" AS ENUM ('DRAFT', 'VALIDATED', 'PAID'); EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateTable leave_requests
CREATE TABLE IF NOT EXISTS "leave_requests" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "type" "LeaveType" NOT NULL DEFAULT 'PAID_LEAVE',
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "daysCount" DECIMAL(6,2) NOT NULL,
    "reason" TEXT,
    "status" "LeaveStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" TEXT,
    "reviewNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leave_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable salary_advances
CREATE TABLE IF NOT EXISTS "salary_advances" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "reason" TEXT,
    "status" "AdvanceStatus" NOT NULL DEFAULT 'PENDING',
    "targetMonth" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "disbursedAt" TIMESTAMP(3),
    "paymentMethod" "SalaryPaymentMethod" NOT NULL DEFAULT 'CASH',
    "reviewNote" TEXT,
    "expenseId" TEXT,
    "payslipId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "salary_advances_pkey" PRIMARY KEY ("id")
);

-- CreateTable performance_reviews
CREATE TABLE IF NOT EXISTS "performance_reviews" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "attendanceScore" INTEGER NOT NULL DEFAULT 0,
    "cashReliabilityScore" INTEGER NOT NULL DEFAULT 0,
    "salesProductivityScore" INTEGER NOT NULL DEFAULT 0,
    "managerScore" INTEGER NOT NULL DEFAULT 15,
    "totalScore" INTEGER NOT NULL DEFAULT 0,
    "metrics" JSONB,
    "managerComment" TEXT,
    "evaluatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "performance_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable payslips
CREATE TABLE IF NOT EXISTS "payslips" (
    "id" TEXT NOT NULL,
    "payslipNumber" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "status" "PayslipStatus" NOT NULL DEFAULT 'DRAFT',
    "baseSalary" DECIMAL(12,2) NOT NULL,
    "transportAllowance" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "housingAllowance" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "bonusAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "overtimeAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "grossSalary" DECIMAL(12,2) NOT NULL,
    "absenceDeduction" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "advanceDeduction" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "otherDeduction" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "netSalary" DECIMAL(12,2) NOT NULL,
    "workedDays" INTEGER NOT NULL DEFAULT 0,
    "unpaidAbsenceDays" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "lateMinutes" INTEGER NOT NULL DEFAULT 0,
    "overtimeMinutes" INTEGER NOT NULL DEFAULT 0,
    "paymentMethod" "SalaryPaymentMethod" NOT NULL DEFAULT 'CASH',
    "paidAt" TIMESTAMP(3),
    "validatedById" TEXT,
    "expenseId" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payslips_pkey" PRIMARY KEY ("id")
);

-- Indexes & Uniques
CREATE INDEX IF NOT EXISTS "leave_requests_shopId_status_idx" ON "leave_requests"("shopId", "status");
CREATE INDEX IF NOT EXISTS "leave_requests_employeeId_startDate_idx" ON "leave_requests"("employeeId", "startDate");
CREATE INDEX IF NOT EXISTS "salary_advances_shopId_targetMonth_status_idx" ON "salary_advances"("shopId", "targetMonth", "status");
CREATE INDEX IF NOT EXISTS "salary_advances_employeeId_targetMonth_idx" ON "salary_advances"("employeeId", "targetMonth");
CREATE UNIQUE INDEX IF NOT EXISTS "performance_reviews_employeeId_period_key" ON "performance_reviews"("employeeId", "period");
CREATE INDEX IF NOT EXISTS "performance_reviews_shopId_period_idx" ON "performance_reviews"("shopId", "period");
CREATE UNIQUE INDEX IF NOT EXISTS "payslips_employeeId_period_key" ON "payslips"("employeeId", "period");
CREATE INDEX IF NOT EXISTS "payslips_shopId_period_idx" ON "payslips"("shopId", "period");

-- ForeignKeys
DO $$ BEGIN ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employee_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN ALTER TABLE "salary_advances" ADD CONSTRAINT "salary_advances_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employee_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN ALTER TABLE "salary_advances" ADD CONSTRAINT "salary_advances_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN ALTER TABLE "performance_reviews" ADD CONSTRAINT "performance_reviews_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employee_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN ALTER TABLE "performance_reviews" ADD CONSTRAINT "performance_reviews_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN ALTER TABLE "payslips" ADD CONSTRAINT "payslips_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employee_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN ALTER TABLE "payslips" ADD CONSTRAINT "payslips_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN null; END $$;
