import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';

export interface DataQualityCheck {
  code: string;
  severity: 'OK' | 'INFO' | 'WARNING' | 'CRITICAL';
  count: number;
  message: string;
  recommendation: string;
  samples: any[];
}

@Injectable()
export class DataQualityService {
  constructor(private readonly prisma: PrismaService) {}

  async runAudit(shopId?: string) {
    const productWhere: any = { isActive: true };
    const saleWhere: any = { status: { in: ['COMPLETED', 'PARTIALLY_PAID'] } };
    const sessionWhere: any = {
      closedAt: null,
      openedAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    };

    if (shopId) {
      productWhere.shopId = shopId;
      saleWhere.shopId = shopId;
      sessionWhere.shopId = shopId;
    }

    const [
      negativeStockProducts,
      activeProductsForPrice,
      negativeDebtCustomers,
      partiallyPaidSales,
      salesWithoutItems,
      duplicatePhonesRaw,
      staleCashSessions,
    ] = await Promise.all([
      this.prisma.product.findMany({
        where: { ...productWhere, stockQty: { lt: 0 } },
        select: {
          id: true,
          name: true,
          sku: true,
          stockQty: true,
          shop: { select: { name: true } },
        },
        take: 15,
        orderBy: { stockQty: 'asc' },
      }),
      this.prisma.product.findMany({
        where: productWhere,
        select: {
          id: true,
          name: true,
          sku: true,
          buyingPrice: true,
          sellingPrice: true,
          shop: { select: { name: true } },
        },
      }),
      this.prisma.customer.findMany({
        where: { totalDebt: { lt: 0 } },
        select: { id: true, name: true, phone: true, totalDebt: true },
        take: 15,
      }),
      this.prisma.sale.findMany({
        where: {
          ...(shopId ? { shopId } : {}),
          status: 'PARTIALLY_PAID',
          customerId: { not: null },
        },
        select: {
          id: true,
          customerId: true,
          totalAmount: true,
          paidAmount: true,
          customer: { select: { id: true, name: true, phone: true, totalDebt: true } },
        },
      }),
      this.prisma.sale.findMany({
        where: { ...saleWhere, items: { none: {} } },
        select: {
          id: true,
          receiptNumber: true,
          totalAmount: true,
          createdAt: true,
          shop: { select: { name: true } },
        },
        take: 15,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.customer.groupBy({
        by: ['phone'],
        where: { phone: { not: null } },
        _count: { id: true },
        having: { id: { _count: { gt: 1 } } },
      }),
      this.prisma.cashSession.findMany({
        where: sessionWhere,
        select: {
          id: true,
          openedAt: true,
          shop: { select: { name: true } },
          user: { select: { name: true } },
        },
        take: 15,
        orderBy: { openedAt: 'asc' },
      }),
    ]);

    // 1. Produits à prix invalide ou marge négative
    const invalidPriceProducts = activeProductsForPrice
      .filter((p) => {
        const sell = Number(p.sellingPrice);
        const buy = Number(p.buyingPrice);
        return sell <= 0 || (buy > 0 && sell < buy);
      })
      .map((p) => ({
        id: p.id,
        name: p.name,
        sku: p.sku,
        buyingPrice: Number(p.buyingPrice),
        sellingPrice: Number(p.sellingPrice),
        shopName: p.shop.name,
      }));

    // 2. Cohérence dette client vs ventes PARTIALLY_PAID
    const unpaidByCustomer = new Map<
      string,
      { name: string; phone: string | null; totalDebt: number; sumUnpaidSales: number; salesCount: number }
    >();
    for (const s of partiallyPaidSales) {
      if (!s.customerId || !s.customer) continue;
      const remaining = Math.max(0, Number(s.totalAmount) - Number(s.paidAmount));
      const existing = unpaidByCustomer.get(s.customerId);
      if (existing) {
        existing.sumUnpaidSales += remaining;
        existing.salesCount += 1;
      } else {
        unpaidByCustomer.set(s.customerId, {
          name: s.customer.name,
          phone: s.customer.phone,
          totalDebt: Number(s.customer.totalDebt),
          sumUnpaidSales: remaining,
          salesCount: 1,
        });
      }
    }

    const debtMismatches = Array.from(unpaidByCustomer.entries())
      .filter(([, v]) => Math.abs(v.totalDebt - v.sumUnpaidSales) > 1)
      .map(([customerId, v]) => ({
        customerId,
        name: v.name,
        phone: v.phone,
        recordedDebt: Math.round(v.totalDebt),
        unpaidSalesSum: Math.round(v.sumUnpaidSales),
        delta: Math.round(v.totalDebt - v.sumUnpaidSales),
        partiallyPaidSalesCount: v.salesCount,
      }));

    // 3. Doublons téléphones clients (en ignorant les chaînes vides)
    const duplicatePhones = duplicatePhonesRaw
      .filter((d) => Boolean(d.phone && d.phone.trim().length > 0))
      .map((d) => ({ phone: d.phone, count: d._count.id }));

    const checks: DataQualityCheck[] = [
      {
        code: 'NEGATIVE_STOCK_PRODUCTS',
        severity: negativeStockProducts.length > 0 ? 'WARNING' : 'OK',
        count: negativeStockProducts.length,
        message:
          negativeStockProducts.length > 0
            ? `${negativeStockProducts.length} produit(s) actif(s) ont un stock négatif.`
            : 'Aucun produit actif avec stock négatif.',
        recommendation:
          'Effectuez un ajustement d’inventaire sur ces produits pour corriger les écarts de stock.',
        samples: negativeStockProducts.map((p) => ({
          id: p.id,
          name: p.name,
          sku: p.sku,
          stockQty: Number(p.stockQty),
          shopName: p.shop.name,
        })),
      },
      {
        code: 'INVALID_PRICE_OR_MARGIN',
        severity: invalidPriceProducts.length > 0 ? 'WARNING' : 'OK',
        count: invalidPriceProducts.length,
        message:
          invalidPriceProducts.length > 0
            ? `${invalidPriceProducts.length} produit(s) ont un prix de vente ≤ 0 ou inférieur au prix d’achat.`
            : 'Tous les produits actifs ont un prix de vente cohérent.',
        recommendation:
          'Vérifiez le prix d’achat et le prix de vente pour éviter de vendre à perte.',
        samples: invalidPriceProducts.slice(0, 15),
      },
      {
        code: 'NEGATIVE_CUSTOMER_DEBT',
        severity: negativeDebtCustomers.length > 0 ? 'CRITICAL' : 'OK',
        count: negativeDebtCustomers.length,
        message:
          negativeDebtCustomers.length > 0
            ? `${negativeDebtCustomers.length} client(s) ont une dette négative.`
            : 'Aucune dette client négative détectée.',
        recommendation:
          'Corrigez le solde client (un trop-perçu doit être géré en remboursement, pas en dette négative).',
        samples: negativeDebtCustomers.map((c) => ({
          ...c,
          totalDebt: Number(c.totalDebt),
        })),
      },
      {
        code: 'DEBT_VS_SALES_MISMATCH',
        severity: debtMismatches.length > 0 ? 'WARNING' : 'OK',
        count: debtMismatches.length,
        message:
          debtMismatches.length > 0
            ? `${debtMismatches.length} client(s) présentent un écart entre totalDebt et la somme de leurs ventes impayées.`
            : 'Cohérence parfaite entre les dettes clients et les ventes partiellement payées.',
        recommendation:
          'Vérifiez les dettes manuelles ou les paiements de crédit saisis hors caisse.',
        samples: debtMismatches.slice(0, 15),
      },
      {
        code: 'SALES_WITHOUT_ITEMS',
        severity: salesWithoutItems.length > 0 ? 'CRITICAL' : 'OK',
        count: salesWithoutItems.length,
        message:
          salesWithoutItems.length > 0
            ? `${salesWithoutItems.length} vente(s) validée(s) ne contiennent aucun article.`
            : 'Toutes les ventes validées contiennent au moins un article.',
        recommendation:
          'Vérifiez les ventes concernées (possible bug de synchronisation offline partielle).',
        samples: salesWithoutItems.map((s) => ({
          id: s.id,
          receiptNumber: s.receiptNumber,
          totalAmount: Number(s.totalAmount),
          createdAt: s.createdAt,
          shopName: s.shop.name,
        })),
      },
      {
        code: 'DUPLICATE_CUSTOMER_PHONES',
        severity: duplicatePhones.length > 0 ? 'INFO' : 'OK',
        count: duplicatePhones.length,
        message:
          duplicatePhones.length > 0
            ? `${duplicatePhones.length} numéro(s) de téléphone sont partagés par plusieurs fiches clients.`
            : 'Aucun doublon de numéro de téléphone client.',
        recommendation:
          'Fusionnez les fiches clients en doublon pour consolider l’historique de crédit.',
        samples: duplicatePhones.slice(0, 15),
      },
      {
        code: 'STALE_OPEN_CASH_SESSIONS',
        severity: staleCashSessions.length > 0 ? 'WARNING' : 'OK',
        count: staleCashSessions.length,
        message:
          staleCashSessions.length > 0
            ? `${staleCashSessions.length} session(s) de caisse sont restées ouvertes plus de 24h.`
            : 'Aucune session de caisse oubliée (> 24h).',
        recommendation:
          'Demandez aux responsables concernés de clôturer ces caisses.',
        samples: staleCashSessions.map((s) => ({
          sessionId: s.id,
          shopName: s.shop.name,
          cashierName: s.user.name,
          openedAt: s.openedAt,
          openHours: Math.round((Date.now() - s.openedAt.getTime()) / 3600000),
        })),
      },
    ];

    let score = 100;
    for (const c of checks) {
      if (c.severity === 'CRITICAL') score -= 25;
      else if (c.severity === 'WARNING') score -= 10;
      else if (c.severity === 'INFO') score -= 3;
    }
    score = Math.max(0, Math.min(100, score));
    const status = score >= 85 ? 'HEALTHY' : score >= 60 ? 'WARNING' : 'CRITICAL';

    return {
      auditedAt: new Date().toISOString(),
      scope: shopId ? { shopId } : 'ALL_SHOPS',
      qualityScore: score,
      status,
      summary: {
        totalChecks: checks.length,
        criticalChecks: checks.filter((c) => c.severity === 'CRITICAL').length,
        warningChecks: checks.filter((c) => c.severity === 'WARNING').length,
        infoChecks: checks.filter((c) => c.severity === 'INFO').length,
        okChecks: checks.filter((c) => c.severity === 'OK').length,
      },
      checks,
    };
  }
}
