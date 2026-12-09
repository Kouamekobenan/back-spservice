import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { RatePerformanceDto } from '../dtos/leave-advance-perf.dto.js';

function getPeriodBounds(period: string): { from: Date; to: Date; workingDaysInMonth: number } {
  const [y, m] = period.split('-').map(Number);
  const from = new Date(Date.UTC(y, m - 1, 1, 0, 0, 0, 0));
  const to = new Date(Date.UTC(y, m, 0, 23, 59, 59, 999));
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  // Estimation standard 26 jours ouvrés/mois (Lun-Sam)
  const workingDaysInMonth = Math.min(26, Math.max(20, Math.round((daysInMonth * 6) / 7)));
  return { from, to, workingDaysInMonth };
}

@Injectable()
export class PerformanceService {
  constructor(private readonly prisma: PrismaService) {}

  private get employeeRepo(): any {
    return (this.prisma as any).employeeProfile;
  }

  private get attendanceRepo(): any {
    return (this.prisma as any).attendance;
  }

  private get reviewRepo(): any {
    return (this.prisma as any).performanceReview;
  }

  /**
   * Calcule (et enregistre) le score objectif /100 d'un employé pour un mois YYYY-MM :
   *  - Assiduité & Ponctualité : /25
   *  - Fiabilité de Caisse (écarts + annulations) : /30
   *  - Productivité & Ventes (CA vs objectif + transactions) : /25
   *  - Évaluation Qualitative Manager : /20
   */
  async computeForEmployee(
    employeeId: string,
    period: string,
    managerOverride?: { managerScore: number; managerComment?: string; evaluatedById: string },
  ) {
    const employee = await this.employeeRepo.findUnique({ where: { id: employeeId } });
    if (!employee) throw new NotFoundException(`Employé "${employeeId}" introuvable.`);

    const { from, to, workingDaysInMonth } = getPeriodBounds(period);

    // 1. Assiduité & Ponctualité (/25)
    const attendances = await this.attendanceRepo.findMany({
      where: { employeeId: employee.id, workDate: { gte: from, lte: to } },
    });
    const daysPresent = attendances.filter((a: any) =>
      ['PRESENT', 'LATE', 'HALF_DAY'].includes(a.status),
    ).length;
    const lateCount = attendances.filter((a: any) => (a.lateMinutes ?? 0) > 0).length;
    const suspiciousCount = attendances.filter((a: any) => a.isFlagged).length;

    let attendanceScore = 25;
    if (attendances.length > 0) {
      const presenceRatio = Math.min(1, daysPresent / workingDaysInMonth);
      attendanceScore = Math.round(presenceRatio * 25) - lateCount * 1 - suspiciousCount * 3;
      attendanceScore = Math.max(0, Math.min(25, attendanceScore));
    }

    // 2. Fiabilité de Caisse (/30) & 3. Productivité Ventes (/25) — si lié à un compte User POS
    let cashReliabilityScore = 30;
    let salesProductivityScore = 20;
    let totalRevenue = 0;
    let totalSales = 0;
    let totalDiscounts = 0;
    let discountCount = 0;
    let voidedSales = 0;
    let totalCashAbsDiff = 0;
    let sessionsCount = 0;
    let quotesConverted = 0;

    if (employee.userId) {
      const [salesAgg, voidedCount, sessions, convertedQuotes] = await Promise.all([
        this.prisma.sale.aggregate({
          where: {
            userId: employee.userId,
            shopId: employee.shopId,
            status: { in: ['COMPLETED', 'PARTIALLY_PAID'] },
            createdAt: { gte: from, lte: to },
          },
          _sum: { totalAmount: true, discountAmount: true },
          _count: { id: true },
        }),
        this.prisma.sale.count({
          where: {
            userId: employee.userId,
            shopId: employee.shopId,
            status: 'VOIDED',
            createdAt: { gte: from, lte: to },
          },
        }),
        this.prisma.cashSession.findMany({
          where: {
            userId: employee.userId,
            shopId: employee.shopId,
            closedAt: { gte: from, lte: to },
          },
          select: { difference: true },
        }),
        (this.prisma as any).quote.count({
          where: {
            userId: employee.userId,
            shopId: employee.shopId,
            status: 'CONVERTED',
            createdAt: { gte: from, lte: to },
          },
        }),
      ]);

      totalRevenue = Number(salesAgg._sum.totalAmount ?? 0);
      totalSales = salesAgg._count.id;
      totalDiscounts = Number(salesAgg._sum.discountAmount ?? 0);
      discountCount = await this.prisma.sale.count({
        where: {
          userId: employee.userId,
          shopId: employee.shopId,
          status: { in: ['COMPLETED', 'PARTIALLY_PAID'] },
          createdAt: { gte: from, lte: to },
          OR: [{ discountAmount: { gt: 0 } }, { items: { some: { discount: { gt: 0 } } } }],
        },
      });
      voidedSales = voidedCount;
      sessionsCount = sessions.length;
      quotesConverted = convertedQuotes;

      totalCashAbsDiff = sessions.reduce(
        (sum, s) => sum + Math.abs(Number(s.difference ?? 0)),
        0,
      );

      // Pénalité fiabilité caisse : -2 pts par tranche de 2 000 F d'écart cumulé, -1 pt par % de taux d'annulation > 3%
      const diffPenalty = Math.floor(totalCashAbsDiff / 2000) * 2;
      const voidRatePct = totalSales + voidedSales > 0 ? (voidedSales / (totalSales + voidedSales)) * 100 : 0;
      const voidPenalty = voidRatePct > 3 ? Math.round(voidRatePct - 3) : 0;
      cashReliabilityScore = Math.max(0, Math.min(30, 30 - diffPenalty - voidPenalty));

      // Productivité ventes (/25)
      const target = employee.salesTarget ? Number(employee.salesTarget) : null;
      if (target && target > 0) {
        const ratio = Math.min(1, totalRevenue / target);
        salesProductivityScore = Math.round(ratio * 25);
      } else if (totalSales > 0) {
        // Sans objectif fixe : base 15 + bonus selon volume (jusqu'à 25)
        salesProductivityScore = Math.min(25, 15 + Math.floor(totalSales / 20) + Math.min(3, quotesConverted));
      } else {
        salesProductivityScore = 10;
      }
    }

    // 4. Note Manager (/20) — conserve la note existante si déjà évaluée
    const existing = await this.reviewRepo.findUnique({
      where: { employeeId_period: { employeeId: employee.id, period } },
    });
    const managerScore = managerOverride?.managerScore ?? existing?.managerScore ?? 15;
    const managerComment =
      managerOverride?.managerComment !== undefined
        ? managerOverride.managerComment
        : existing?.managerComment ?? null;
    const evaluatedById = managerOverride?.evaluatedById ?? existing?.evaluatedById ?? null;

    const totalScore = Math.min(
      100,
      attendanceScore + cashReliabilityScore + salesProductivityScore + managerScore,
    );

    const grossBeforeDiscounts = totalRevenue + totalDiscounts;
    const discountRatePct =
      grossBeforeDiscounts > 0
        ? Math.round((totalDiscounts / grossBeforeDiscounts) * 1000) / 10
        : 0;

    const metrics = {
      daysPresent,
      lateCount,
      suspiciousCount,
      totalRevenue: Math.round(totalRevenue),
      salesTarget: employee.salesTarget ? Number(employee.salesTarget) : null,
      totalSales,
      totalDiscounts: Math.round(totalDiscounts),
      discountCount,
      discountRatePct,
      voidedSales,
      sessionsCount,
      totalCashAbsDiff: Math.round(totalCashAbsDiff),
      quotesConverted,
    };

    return this.reviewRepo.upsert({
      where: { employeeId_period: { employeeId: employee.id, period } },
      create: {
        employeeId: employee.id,
        shopId: employee.shopId,
        period,
        attendanceScore,
        cashReliabilityScore,
        salesProductivityScore,
        managerScore,
        totalScore,
        metrics,
        managerComment,
        evaluatedById,
      },
      update: {
        attendanceScore,
        cashReliabilityScore,
        salesProductivityScore,
        managerScore,
        totalScore,
        metrics,
        managerComment,
        evaluatedById,
      },
      include: { employee: { select: { id: true, fullName: true, jobTitle: true } } },
    });
  }

  async rateEmployee(employeeId: string, evaluatorUserId: string, dto: RatePerformanceDto) {
    return this.computeForEmployee(employeeId, dto.period, {
      managerScore: dto.managerScore,
      managerComment: dto.managerComment,
      evaluatedById: evaluatorUserId,
    });
  }

  async getShopLeaderboard(shopId: string, period: string) {
    const employees = await this.employeeRepo.findMany({
      where: { shopId, status: 'ACTIVE' },
      select: { id: true },
    });

    const reviews = await Promise.all(
      employees.map((e: any) => this.computeForEmployee(e.id, period)),
    );

    return reviews.sort((a: any, b: any) => b.totalScore - a.totalScore);
  }

  async getMyPerformance(userId: string, period: string) {
    const employee = await this.employeeRepo.findUnique({ where: { userId } });
    if (!employee) throw new NotFoundException("Aucune fiche employé associée à votre compte.");
    return this.computeForEmployee(employee.id, period);
  }
}
