import { ApiProperty } from '@nestjs/swagger';
import { Product, ProductComponentSummary } from '../../domain/entities/product.entity.js';

export class ProductResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  barcode: string | null;

  @ApiProperty()
  sku: string | null;

  @ApiProperty()
  description: string | null;

  @ApiProperty()
  buyingPrice: number;

  @ApiProperty()
  sellingPrice: number;

  @ApiProperty()
  wholeSalePrice: number | null;

  @ApiProperty()
  stockQty: number;

  @ApiProperty()
  minStockQty: number;

  @ApiProperty()
  maxStockQty: number | null;

  @ApiProperty()
  isLowStock: boolean;

  @ApiProperty()
  hasBatchTracking: boolean;

  @ApiProperty({ description: 'Autoriser les remises sur ce produit' })
  allowDiscount: boolean;

  @ApiProperty({ required: false, nullable: true, description: 'Pourcentage maximum de remise autorisé' })
  maxDiscountPct: number | null;

  @ApiProperty()
  metadata: any | null;

  @ApiProperty()
  isActive: boolean;

  @ApiProperty()
  shopId: string;

  @ApiProperty()
  categoryId: string | null;

  @ApiProperty()
  unitId: string | null;

  @ApiProperty({ required: false })
  expiryDate: Date | null;

  @ApiProperty()
  isExpired: boolean;

  @ApiProperty()
  isExpiringSoon: boolean;

  @ApiProperty({ description: 'True si le produit est un pack/kit composé d\'autres produits' })
  isComposed: boolean;

  @ApiProperty({ required: false, description: 'Composition du pack/kit (si isComposed = true)' })
  components: ProductComponentSummary[];

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;

  static fromDomain(product: Product): ProductResponseDto {
    const dto = new ProductResponseDto();
    dto.id = product.getId();
    dto.name = product.getName();
    dto.barcode = product.getBarcode();
    dto.sku = product.getSku();
    dto.description = product.getDescription();
    dto.buyingPrice = product.getBuyingPrice();
    dto.sellingPrice = product.getSellingPrice();
    dto.wholeSalePrice = product.getWholeSalePrice();
    dto.stockQty = product.getStockQty();
    dto.minStockQty = product.getMinStockQty();
    dto.maxStockQty = product.getMaxStockQty();
    dto.isLowStock = product.isLowStock();
    dto.hasBatchTracking = product.getHasBatchTracking();
    dto.allowDiscount = product.getAllowDiscount();
    dto.maxDiscountPct = product.getMaxDiscountPct();
    dto.metadata = product.getMetadata();
    dto.isActive = product.getIsActive();
    dto.shopId = product.getShopId();
    dto.categoryId = product.getCategoryId();
    dto.unitId = product.getUnitId();
    dto.expiryDate = product.getExpiryDate();
    dto.isExpired = product.isExpired();
    dto.isExpiringSoon = product.isExpiringSoon(30);
    dto.isComposed = product.getIsComposed();
    dto.components = product.getComponents();
    dto.createdAt = product.getCreatedAt();
    dto.updatedAt = product.getUpdatedAt();
    return dto;
  }
}
