import { Injectable } from '@nestjs/common';
import { Product } from '../entities/product.entity.js';
import { CreateProductDto } from '../../application/dtos/create-product.dto.js';
import { UpdateProductDto } from '../../application/dtos/update-product.dto.js';
import { Prisma, Product as ProductPrisma } from '@prisma/client';
/**
 * toDecimal — convertit un number en Prisma.Decimal
 * Compatible PostgreSQL (attend Decimal) et SQLite (retourne number).
 * En mode SQLite, Prisma accepte directement les number pour les champs Float.
 */
const toDecimal = (value: number | string): Prisma.Decimal =>
  new Prisma.Decimal(String(value));

const toDecimalOrNull = (value: number | string | null | undefined): Prisma.Decimal | null =>
  value != null ? new Prisma.Decimal(String(value)) : null;
@Injectable()
export class ProductMapper {
  toPersistence(data: CreateProductDto): Prisma.ProductCreateInput {
    const persistenceData: Prisma.ProductCreateInput = {
      name: data.name,
      barcode: data.barcode,
      sku: data.sku,
      description: data.description,
      buyingPrice: toDecimal(data.buyingPrice),
      sellingPrice: toDecimal(data.sellingPrice),
      wholeSalePrice: toDecimalOrNull(data.wholeSalePrice),
      stockQty: toDecimal(data.stockQty || 0),
      minStockQty: toDecimal(data.minStockQty || 5),
      maxStockQty: toDecimalOrNull(data.maxStockQty),
      hasBatchTracking: data.hasBatchTracking || false,
      metadata: data.metadata || null,
      isActive: data.isActive !== undefined ? data.isActive : true,
      expiryDate: data.expiryDate ? new Date(data.expiryDate) : null,
      shop: { connect: { id: data.shopId } },
    };
    (persistenceData as any).allowDiscount =
      data.allowDiscount !== undefined ? data.allowDiscount : true;
    (persistenceData as any).maxDiscountPct = data.maxDiscountPct ?? null;

    if (data.categoryId) {
      persistenceData.category = { connect: { id: data.categoryId } };
    }

    if (data.unitId) {
      persistenceData.unit = { connect: { id: data.unitId } };
    }

    return persistenceData;
  }

  toDomain(prismaData: ProductPrisma & { components?: Array<{ componentId: string; quantity: any; component?: { id: string; name: string; stockQty: any; buyingPrice: any } }> }): Product {
    const rawComponents = prismaData.components ?? [];
    const isComposed = rawComponents.length > 0;

    let effectiveStockQty = Number(prismaData.stockQty);
    let effectiveBuyingPrice = Number(prismaData.buyingPrice);

    const componentSummaries = rawComponents.map((c) => ({
      componentId: c.componentId,
      componentName: c.component?.name ?? '',
      quantity: Number(c.quantity),
      componentStockQty: c.component ? Number(c.component.stockQty) : 0,
    }));

    if (isComposed) {
      // Stock dynamique d'un pack/kit = nombre de packs complets fabricables depuis le stock des composants
      const possiblePacks = rawComponents.map((c) => {
        const req = Number(c.quantity);
        if (req <= 0) return 0;
        const avail = c.component ? Number(c.component.stockQty) : 0;
        return Math.floor(avail / req);
      });
      effectiveStockQty = Math.max(0, Math.min(...possiblePacks));

      // Si le prix d'achat du pack n'a pas été renseigné, on le déduit de ses composants
      if (effectiveBuyingPrice === 0) {
        effectiveBuyingPrice = rawComponents.reduce((sum, c) => {
          const compBuying = c.component ? Number(c.component.buyingPrice) : 0;
          return sum + Number(c.quantity) * compBuying;
        }, 0);
      }
    }

    return new Product(
      prismaData.id,
      prismaData.name,
      prismaData.barcode,
      prismaData.sku,
      prismaData.description,
      effectiveBuyingPrice,
      Number(prismaData.sellingPrice),
      prismaData.wholeSalePrice ? Number(prismaData.wholeSalePrice) : null,
      effectiveStockQty,
      Number(prismaData.minStockQty),
      prismaData.maxStockQty ? Number(prismaData.maxStockQty) : null,
      prismaData.hasBatchTracking,
      prismaData.metadata,
      prismaData.isActive,
      prismaData.shopId,
      prismaData.categoryId,
      prismaData.unitId,
      (prismaData as any).expiryDate ? new Date((prismaData as any).expiryDate) : null,
      prismaData.createdAt,
      prismaData.updatedAt,
      isComposed,
      componentSummaries,
      (prismaData as any).allowDiscount !== undefined ? Boolean((prismaData as any).allowDiscount) : true,
      (prismaData as any).maxDiscountPct != null ? Number((prismaData as any).maxDiscountPct) : null,
    );
  }
  toUpdatePersistence(data: UpdateProductDto): Prisma.ProductUpdateInput {
    const updateData: Prisma.ProductUpdateInput = {};
    if (data.name !== undefined) updateData.name = data.name;
    if (data.barcode !== undefined) updateData.barcode = data.barcode;
    if (data.sku !== undefined) updateData.sku = data.sku;
    if (data.description !== undefined) updateData.description = data.description;
    if (data.buyingPrice !== undefined) updateData.buyingPrice = toDecimal(data.buyingPrice);
    if (data.sellingPrice !== undefined) updateData.sellingPrice = toDecimal(data.sellingPrice);
    if (data.wholeSalePrice !== undefined) updateData.wholeSalePrice = toDecimalOrNull(data.wholeSalePrice);
    if (data.stockQty !== undefined) updateData.stockQty = toDecimal(data.stockQty);
    if (data.minStockQty !== undefined) updateData.minStockQty = toDecimal(data.minStockQty);
    if (data.maxStockQty !== undefined) updateData.maxStockQty = toDecimalOrNull(data.maxStockQty);
    if (data.hasBatchTracking !== undefined) updateData.hasBatchTracking = data.hasBatchTracking;
    if (data.allowDiscount !== undefined) (updateData as any).allowDiscount = data.allowDiscount;
    if (data.maxDiscountPct !== undefined) (updateData as any).maxDiscountPct = data.maxDiscountPct;
    if (data.metadata !== undefined) updateData.metadata = data.metadata;
    if (data.isActive !== undefined) updateData.isActive = data.isActive;
    if (data.expiryDate !== undefined) updateData.expiryDate = data.expiryDate ? new Date(data.expiryDate) : null;

    if (data.categoryId !== undefined) {
      if (data.categoryId === null) updateData.category = { disconnect: true };
      else updateData.category = { connect: { id: data.categoryId } };
    }

    if (data.unitId !== undefined) {
      if (data.unitId === null) updateData.unit = { disconnect: true };
      else updateData.unit = { connect: { id: data.unitId } };
    }
    return updateData;
  }
}
