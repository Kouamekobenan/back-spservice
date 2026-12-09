import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as ExcelJS from 'exceljs';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { MonthlySummaryService } from './monthly-summary.service.js';

function validatePeriod(period: string): { year: number; month: number; start: Date; end: Date } {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(period?.trim() ?? '');
  if (!match) {
    throw new BadRequestException(
      `Format de période invalide ("${period}"). Format attendu : YYYY-MM (ex: 2026-11).`,
    );
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  return {
    year,
    month,
    start: new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0)),
    end: new Date(Date.UTC(year, month, 1, 0, 0, 0, 0)),
  };
}

export function dateToPeriod(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

@Injectable()
export class AccountingPeriodService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly monthlySummaryService: MonthlySummaryService,
  ) {}

  private get lockModel() {
    return (this.prisma as any).accountingPeriodLock;
  }

  /**
   * Vérifie si la période comptable (YYYY-MM) de `date` est clôturée pour `shopId`.
   * Lève une ForbiddenException si le mois est verrouillé.
   */
  async assertNotLocked(shopId: string, date: Date): Promise<void> {
    if (!shopId || !date) return;
    const period = dateToPeriod(date);
    const lock = await this.lockModel.findUnique({
      where: { shopId_period: { shopId, period } },
      select: { id: true, lockedAt: true },
    });
    if (lock) {
      throw new ForbiddenException(
        `La période comptable ${period} est clôturée depuis le ${new Date(lock.lockedAt).toLocaleDateString('fr-FR')}. Toute modification ou annulation rétroactive est interdite.`,
      );
    }
  }

  /**
   * Clôture une période comptable mensuelle :
   * 1. Recalcule le résumé mensuel (MonthlyShopSummary)
   * 2. Calcule une empreinte SHA-256 infalsifiable des agrégats financiers
   * 3. Verrouille la période en base + enregistre un AuditLog
   */
  async lockPeriod(params: {
    shopId: string;
    period: string;
    lockedById: string;
    notes?: string;
  }) {
    const { shopId, period, lockedById, notes } = params;
    validatePeriod(period);

    const shop = await this.prisma.shop.findUnique({
      where: { id: shopId },
      select: { id: true, name: true },
    });
    if (!shop) throw new NotFoundException(`Boutique "${shopId}" introuvable.`);

    const existing = await this.lockModel.findUnique({
      where: { shopId_period: { shopId, period } },
    });
    if (existing) {
      throw new ConflictException(
        `La période ${period} est déjà clôturée pour la boutique "${shop.name}".`,
      );
    }

    const summary = await this.monthlySummaryService.computeForShopAndPeriod(shopId, period);

    const canonicalPayload = JSON.stringify({
      shopId,
      period,
      totalSalesCount: summary.totalSalesCount,
      voidedSalesCount: summary.voidedSalesCount,
      grossRevenue: Number(summary.grossRevenue),
      totalDiscount: Number(summary.totalDiscount),
      totalTax: Number(summary.totalTax),
      netRevenue: Number(summary.netRevenue),
      cashCollected: Number(summary.cashCollected),
      creditIssued: Number(summary.creditIssued),
      creditCollected: Number(summary.creditCollected),
      totalExpenses: Number(summary.totalExpenses),
      payrollExpenses: Number(summary.payrollExpenses),
      netProfitEstimate: Number(summary.netProfitEstimate),
    });

    const snapshotHash = crypto.createHash('sha256').update(canonicalPayload).digest('hex');

    const lock = await this.lockModel.create({
      data: {
        shopId,
        period,
        lockedById,
        snapshotHash,
        notes: notes?.trim() || null,
      },
      include: { shop: { select: { id: true, name: true } } },
    });

    await this.prisma.auditLog
      .create({
        data: {
          action: 'CREATE',
          entityType: 'AccountingPeriodLock',
          entityId: lock.id,
          userId: lockedById,
          shopId,
          notes: `Clôture comptable ${period} — SHA-256: ${snapshotHash.slice(0, 16)}...`,
          dataAfter: { period, snapshotHash, netRevenue: Number(summary.netRevenue) },
        },
      })
      .catch(() => null);

    return {
      message: `Période comptable ${period} clôturée avec succès pour "${shop.name}".`,
      lock,
      summary,
    };
  }

  /**
   * Réouverture exceptionnelle d'une période comptable (SUPER_ADMIN uniquement).
   */
  async unlockPeriod(shopId: string, period: string, unlockedById: string) {
    validatePeriod(period);
    const existing = await this.lockModel.findUnique({
      where: { shopId_period: { shopId, period } },
    });
    if (!existing) {
      throw new NotFoundException(`Aucune clôture trouvée pour la période ${period}.`);
    }

    await this.lockModel.delete({
      where: { shopId_period: { shopId, period } },
    });

    await this.prisma.auditLog
      .create({
        data: {
          action: 'DELETE',
          entityType: 'AccountingPeriodLock',
          entityId: existing.id,
          userId: unlockedById,
          shopId,
          notes: `Réouverture exceptionnelle de la période comptable ${period}`,
          dataBefore: existing,
        },
      })
      .catch(() => null);

    return {
      message: `Période comptable ${period} réouverte.`,
      shopId,
      period,
    };
  }

  async listLocks(shopId?: string, period?: string) {
    const where: any = {};
    if (shopId) where.shopId = shopId;
    if (period) where.period = period;

    const locks = await this.lockModel.findMany({
      where,
      orderBy: [{ period: 'desc' }, { lockedAt: 'desc' }],
      include: { shop: { select: { id: true, name: true } } },
    });

    return {
      count: locks.length,
      items: locks,
    };
  }

  /**
   * Génère l'archive comptable mensuelle complète au format Excel (.xlsx)
   * avec 4 onglets : Synthèse, Ventes, Dépenses, Encaissements Crédits.
   */
  async exportMonthlyArchiveExcel(
    shopId: string,
    period: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const { start, end } = validatePeriod(period);

    const shop = await this.prisma.shop.findUnique({
      where: { id: shopId },
      select: { id: true, name: true, currency: true },
    });
    if (!shop) throw new NotFoundException(`Boutique "${shopId}" introuvable.`);

    const [summary, lock, sales, expenses, creditPayments] = await Promise.all([
      this.monthlySummaryService.computeForShopAndPeriod(shopId, period),
      this.lockModel.findUnique({ where: { shopId_period: { shopId, period } } }),
      this.prisma.sale.findMany({
        where: { shopId, createdAt: { gte: start, lt: end } },
        orderBy: { createdAt: 'asc' },
        include: {
          user: { select: { name: true } },
          customer: { select: { name: true, phone: true } },
        },
      }),
      this.prisma.expense.findMany({
        where: { shopId, date: { gte: start, lt: end } },
        orderBy: { date: 'asc' },
      }),
      this.prisma.creditPayment.findMany({
        where: { shopId, createdAt: { gte: start, lt: end } },
        orderBy: { createdAt: 'asc' },
        include: { customer: { select: { name: true, phone: true } } },
      }),
    ]);

    const wb = new ExcelJS.Workbook();
    wb.creator = 'SP Service — Archive Comptable';
    wb.created = new Date();

    // ── Onglet 1 : Synthèse ──
    const wsSummary = wb.addWorksheet('Synthèse');
    wsSummary.columns = [
      { header: 'Indicateur', key: 'label', width: 36 },
      { header: 'Valeur', key: 'value', width: 28 },
    ];
    wsSummary.getRow(1).font = { bold: true };
    wsSummary.addRows([
      { label: 'Boutique', value: shop.name },
      { label: 'Période comptable', value: period },
      { label: 'Devise', value: shop.currency },
      { label: 'Statut clôture', value: lock ? `CLÔTURÉE (${new Date(lock.lockedAt).toLocaleString('fr-FR')})` : 'OUVERTE' },
      { label: 'Empreinte SHA-256', value: lock?.snapshotHash ?? 'Non clôturée' },
      { label: 'Nombre de ventes valides', value: summary.totalSalesCount },
      { label: 'Nombre de ventes annulées/remboursées', value: summary.voidedSalesCount },
      { label: 'Chiffre d’affaires brut', value: Number(summary.grossRevenue) },
      { label: 'Total remises accordées', value: Number(summary.totalDiscount) },
      { label: 'Total taxes', value: Number(summary.totalTax) },
      { label: 'Chiffre d’affaires net', value: Number(summary.netRevenue) },
      { label: 'Encaissé directement sur ventes', value: Number(summary.cashCollected) },
      { label: 'Crédits accordés (mois)', value: Number(summary.creditIssued) },
      { label: 'Crédits encaissés (mois)', value: Number(summary.creditCollected) },
      { label: 'Total dépenses', value: Number(summary.totalExpenses) },
      { label: 'Dont masse salariale', value: Number(summary.payrollExpenses) },
      { label: 'Résultat net estimé (CA net - Dépenses)', value: Number(summary.netProfitEstimate) },
      { label: 'Panier moyen', value: Number(summary.averageBasket) },
    ]);

    // ── Onglet 2 : Ventes ──
    const wsSales = wb.addWorksheet('Ventes');
    wsSales.columns = [
      { header: 'Date', key: 'date', width: 20 },
      { header: 'N° Reçu', key: 'receipt', width: 18 },
      { header: 'Statut', key: 'status', width: 15 },
      { header: 'Caissier', key: 'cashier', width: 22 },
      { header: 'Client', key: 'customer', width: 22 },
      { header: 'Brut', key: 'subtotal', width: 14 },
      { header: 'Remise', key: 'discount', width: 14 },
      { header: 'Net', key: 'total', width: 14 },
      { header: 'Payé', key: 'paid', width: 14 },
      { header: 'Motif remise', key: 'discountReason', width: 28 },
    ];
    wsSales.getRow(1).font = { bold: true };
    for (const s of sales) {
      wsSales.addRow({
        date: s.createdAt.toISOString().replace('T', ' ').slice(0, 19),
        receipt: s.receiptNumber,
        status: s.status,
        cashier: s.user?.name ?? '',
        customer: s.customer?.name ?? '',
        subtotal: Number(s.subtotal),
        discount: Number(s.discountAmount),
        total: Number(s.totalAmount),
        paid: Number(s.paidAmount),
        discountReason: s.discountReason ?? '',
      });
    }

    // ── Onglet 3 : Dépenses ──
    const wsExp = wb.addWorksheet('Dépenses');
    wsExp.columns = [
      { header: 'Date', key: 'date', width: 20 },
      { header: 'Libellé', key: 'title', width: 32 },
      { header: 'Catégorie', key: 'category', width: 16 },
      { header: 'Montant', key: 'amount', width: 16 },
      { header: 'Description', key: 'description', width: 34 },
    ];
    wsExp.getRow(1).font = { bold: true };
    for (const e of expenses) {
      wsExp.addRow({
        date: e.date.toISOString().slice(0, 10),
        title: e.title,
        category: e.category,
        amount: Number(e.amount),
        description: e.description ?? '',
      });
    }

    // ── Onglet 4 : Encaissements Crédits ──
    const wsCred = wb.addWorksheet('Encaissements Crédits');
    wsCred.columns = [
      { header: 'Date', key: 'date', width: 20 },
      { header: 'Client', key: 'customer', width: 24 },
      { header: 'Téléphone', key: 'phone', width: 18 },
      { header: 'Méthode', key: 'method', width: 16 },
      { header: 'Montant', key: 'amount', width: 16 },
      { header: 'Référence', key: 'reference', width: 22 },
      { header: 'Notes', key: 'notes', width: 30 },
    ];
    wsCred.getRow(1).font = { bold: true };
    for (const c of creditPayments) {
      wsCred.addRow({
        date: c.createdAt.toISOString().replace('T', ' ').slice(0, 19),
        customer: c.customer?.name ?? '',
        phone: c.customer?.phone ?? '',
        method: c.method,
        amount: Number(c.amount),
        reference: c.reference ?? '',
        notes: c.notes ?? '',
      });
    }

    const arrayBuffer = await wb.xlsx.writeBuffer();
    const safeShopName = shop.name.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 30);
    const filename = `archive_comptable_${safeShopName}_${period}.xlsx`;

    return {
      buffer: Buffer.from(arrayBuffer),
      filename,
    };
  }
}
