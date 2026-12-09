-- AlterTable products
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "allowDiscount" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "maxDiscountPct" DOUBLE PRECISION;

-- AlterTable sales
ALTER TABLE "sales" ADD COLUMN IF NOT EXISTS "discountReason" TEXT;
ALTER TABLE "sales" ADD COLUMN IF NOT EXISTS "discountBeneficiaryName" TEXT;
ALTER TABLE "sales" ADD COLUMN IF NOT EXISTS "discountBeneficiaryPhone" TEXT;
