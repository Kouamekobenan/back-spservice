-- CreateTable
CREATE TABLE IF NOT EXISTS "accounting_period_locks" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "lockedById" TEXT NOT NULL,
    "lockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "snapshotHash" TEXT NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "accounting_period_locks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "accounting_period_locks_period_idx" ON "accounting_period_locks"("period");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "accounting_period_locks_shopId_period_key" ON "accounting_period_locks"("shopId", "period");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'accounting_period_locks_shopId_fkey'
    ) THEN
        ALTER TABLE "accounting_period_locks" ADD CONSTRAINT "accounting_period_locks_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
