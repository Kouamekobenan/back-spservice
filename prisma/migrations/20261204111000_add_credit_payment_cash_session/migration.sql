-- AlterTable
ALTER TABLE "credit_payments" ADD COLUMN IF NOT EXISTS "shopId" TEXT;
ALTER TABLE "credit_payments" ADD COLUMN IF NOT EXISTS "cashSessionId" TEXT;
ALTER TABLE "credit_payments" ADD COLUMN IF NOT EXISTS "userId" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "credit_payments_cashSessionId_idx" ON "credit_payments"("cashSessionId");
CREATE INDEX IF NOT EXISTS "credit_payments_shopId_idx" ON "credit_payments"("shopId");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "credit_payments"
    ADD CONSTRAINT "credit_payments_cashSessionId_fkey"
    FOREIGN KEY ("cashSessionId") REFERENCES "cash_sessions"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;
