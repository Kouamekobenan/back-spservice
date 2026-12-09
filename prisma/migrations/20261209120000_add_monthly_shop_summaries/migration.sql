-- CreateTable
CREATE TABLE IF NOT EXISTS "monthly_shop_summaries" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "totalSalesCount" INTEGER NOT NULL DEFAULT 0,
    "voidedSalesCount" INTEGER NOT NULL DEFAULT 0,
    "grossRevenue" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "totalDiscount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "totalTax" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "netRevenue" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "cashCollected" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "creditIssued" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "creditCollected" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "totalExpenses" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "payrollExpenses" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "netProfitEstimate" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "averageBasket" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "paymentBreakdown" JSONB,
    "topProducts" JSONB,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "monthly_shop_summaries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "monthly_shop_summaries_period_idx" ON "monthly_shop_summaries"("period");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "monthly_shop_summaries_shopId_period_key" ON "monthly_shop_summaries"("shopId", "period");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'monthly_shop_summaries_shopId_fkey'
    ) THEN
        ALTER TABLE "monthly_shop_summaries" ADD CONSTRAINT "monthly_shop_summaries_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
