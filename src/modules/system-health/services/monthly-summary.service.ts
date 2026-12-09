import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../../prisma/prisma.service.js';

function parsePeriodRange(period: string): { start: Date; end: Date } {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(period?.trim() ?? '');
  if (!match) {
    throw new BadRequestException(
      `Format de période invalide ("${period}"). Format attendu : YYYY-MM (ex: 2026-11).`,
    );
  }
  const year = Number(match[1]);
  const month = Number(match[2]); // 1..12
  const start = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0));
  return { start, end };
}

function getPreviousPeriod(ref = new Date()): string {
  const d = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() - 1, 1));
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function getRecentPeriods(monthsBack: number, ref = new Date()): string[] {
  const count = Math.max(1, Math.min(24, Math.floor(monthsBack)));
  const periods: string[] = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() - i, 1));
    periods.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return periods;
}

@Injectable()
export class MonthlySummaryService {
  private readonly logger = new Logger(MonthlySummaryService.name);

  constructor(private readonly prisma: PrismaService) {}

  private get summaryModel() {
    return (this.prisma as any).monthlyShopSummary;
  }

  /**
   * Cron mensuel : le 1er de chaque mois à 02h00, pré-agrège le mois écoulé
   * pour toutes les boutiques actives afin de garantir des tableaux de bord
   * instantanés même avec plusieurs années d'historique.
   */
  @Cron('0 2 1 * *')
  async handleMonthlyRollupCron() {
    const period = getPreviousPeriod();
    this.logger.log(`📊 [FinOps] Pré-agrégation mensuelle automatique pour ${period}...`);
    try {
      const res = await this.computeAllShopsForPeriod(period);
      this.logger.log(
        `✅ [FinOps] Pré-agrégation ${period} terminée : ${res.computedCount} boutique(s).`,
      );
    } catch (err: any) {
      this.logger.error(`❌ [FinOps] Échec pré-agrégation ${period}: ${err?.message ?? err}`);
    }
  }

  async computeForShopAndPeriod(shopId: string, period: string) {
    const { start, end } = parsePeriodRange(period);

    const [
      validSalesAgg,
      voidedCount,
      paymentGroups,
      topProductGroups,
      creditPaymentsAgg,
      totalExpensesAgg,
      payrollExpensesAgg,
    ] = await Promise.all([
      this.prisma.sale.aggregate({
        where: {
          shopId,
          status: { in: ['COMPLETED', 'PARTIALLY_PAID'] },
          createdAt: { gte: start, lt: end },
        },
        _count: { id: true },
        _sum: {
          subtotal: true,
          discountAmount: true,
          taxAmount: true,
          totalAmount: true,
          paidAmount: true,
        },
      }),
      this.prisma.sale.count({
        where: {
          shopId,
          status: { in: ['VOIDED', 'REFUNDED'] },
          createdAt: { gte: start, lt: end },
        },
      }),
      this.prisma.salePayment.groupBy({
        by: ['method'],
        where: {
          sale: {
            shopId,
            status: { in: ['COMPLETED', 'PARTIALLY_PAID'] },
            createdAt: { gte: start, lt: end },
          },
        },
        _sum: { amount: true },
      }),
      this.prisma.saleItem.groupBy({
        by: ['productId', 'productName'],
        where: {
          sale: {
            shopId,
            status: { in: ['COMPLETED', 'PARTIALLY_PAID'] },
            createdAt: { gte: start, lt: end },
          },
        },
        _sum: { quantity: true, totalPrice: true },
        orderBy: { _sum: { totalPrice: 'desc' } },
        take: 10,
      }),
      this.prisma.creditPayment.aggregate({
        where: {
          shopId,
          createdAt: { gte: start, lt: end },
        },
        _sum: { amount: true },
      }),
      this.prisma.expense.aggregate({
        where: {
          shopId,
          date: { gte: start, lt: end },
        },
        _sum: { amount: true },
      }),
      this.prisma.expense.aggregate({
        where: {
          shopId,
          category: 'SALARY',
          date: { gte: start, lt: end },
        },
        _sum: { amount: true },
      }),
    ]);

    const totalSalesCount = validSalesAgg._count.id ?? 0;
    const grossRevenue = Number(validSalesAgg._sum.subtotal ?? 0);
    const totalDiscount = Number(validSalesAgg._sum.discountAmount ?? 0);
    const totalTax = Number(validSalesAgg._sum.taxAmount ?? 0);
    const netRevenue = Number(validSalesAgg._sum.totalAmount ?? 0);
    const cashCollected = Number(validSalesAgg._sum.paidAmount ?? 0);
    const creditIssued = Math.max(0, netRevenue - cashCollected);
    const creditCollected = Number(creditPaymentsAgg._sum.amount ?? 0);
    const totalExpenses = Number(totalExpensesAgg._sum.amount ?? 0);
    const payrollExpenses = Number(payrollExpensesAgg._sum.amount ?? 0);
    const netProfitEstimate = netRevenue - totalExpenses;
    const averageBasket = totalSalesCount > 0 ? Math.round((netRevenue / totalSalesCount) * 100) / 100 : 0;

    const paymentBreakdown: Record<string, number> = {};
    for (const pg of paymentGroups) {
      paymentBreakdown[pg.method] = Number(pg._sum.amount ?? 0);
    }

    const topProducts = topProductGroups.map((tp) => ({
      productId: tp.productId,
      productName: tp.productName,
      quantity: Number(tp._sum.quantity ?? 0),
      revenue: Number(tp._sum.totalPrice ?? 0),
    }));

    const payload = {
      totalSalesCount,
      voidedSalesCount: voidedCount,
      grossRevenue,
      totalDiscount,
      totalTax,
      netRevenue,
      cashCollected,
      creditIssued,
      creditCollected,
      totalExpenses,
      payrollExpenses,
      netProfitEstimate,
      averageBasket,
      paymentBreakdown,
      topProducts,
      computedAt: new Date(),
    };

    return this.summaryModel.upsert({
      where: { shopId_period: { shopId, period } },
      create: { shopId, period, ...payload },
      update: payload,
      include: { shop: { select: { id: true, name: true, currency: true } } },
    });
  }

  async computeAllShopsForPeriod(period?: string) {
    const targetPeriod = period?.trim() || getPreviousPeriod();
    parsePeriodRange(targetPeriod);

    const shops = await this.prisma.shop.findMany({
      where: { isActive: true },
      select: { id: true, name: true },
    });

    const summaries: any[] = [];
    for (const shop of shops) {
      const s = await this.computeForShopAndPeriod(shop.id, targetPeriod);
      summaries.push(s);
    }

    return {
      period: targetPeriod,
      computedCount: summaries.length,
      summaries,
    };
  }

  async backfillMonths(monthsBack = 6, shopId?: string) {
    const periods = getRecentPeriods(monthsBack);
    const shops = shopId
      ? [{ id: shopId }]
      : await this.prisma.shop.findMany({
          where: { isActive: true },
          select: { id: true },
        });

    let computedCount = 0;
    for (const shop of shops) {
      for (const period of periods) {
        await this.computeForShopAndPeriod(shop.id, period);
        computedCount++;
      }
    }

    return {
      message: `Pré-agrégation calculée pour ${shops.length} boutique(s) sur ${periods.length} mois.`,
      periods,
      shopsCount: shops.length,
      computedCount,
    };
  }

  async listSummaries(params: {
    shopId?: string;
    fromPeriod?: string;
    toPeriod?: string;
    limit?: number;
  }) {
    const where: any = {};
    if (params.shopId) where.shopId = params.shopId;
    if (params.fromPeriod || params.toPeriod) {
      where.period = {};
      if (params.fromPeriod) where.period.gte = params.fromPeriod;
      if (params.toPeriod) where.period.lte = params.toPeriod;
    }

    const rows = await this.summaryModel.findMany({
      where,
      orderBy: [{ period: 'desc' }, { shopId: 'asc' }],
      take: Math.min(240, Math.max(1, params.limit ?? 36)),
      include: { shop: { select: { id: true, name: true, currency: true } } },
    });

    const totals = rows.reduce(
      (acc: any, r: any) => {
        acc.totalSalesCount += Number(r.totalSalesCount ?? 0);
        acc.netRevenue += Number(r.netRevenue ?? 0);
        acc.totalDiscount += Number(r.totalDiscount ?? 0);
        acc.totalExpenses += Number(r.totalExpenses ?? 0);
        acc.netProfitEstimate += Number(r.netProfitEstimate ?? 0);
        return acc;
      },
      {
        totalSalesCount: 0,
        netRevenue: 0,
        totalDiscount: 0,
        totalExpenses: 0,
        netProfitEstimate: 0,
      },
    );

    return {
      count: rows.length,
      totals,
      items: rows,
    };
  }
}
