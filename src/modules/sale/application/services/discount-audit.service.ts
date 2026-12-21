import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AuditAction } from '@prisma/client';
import { PrismaService } from '../../../../prisma/prisma.service.js';
import { MailService } from '../../../mail/mail.service.js';
import { AuditEvent } from '../../../../common/events/audit.event.js';
import { Sale } from '../../domain/entities/sale.entity.js';
import { CreateSaleDto } from '../dtos/create-sale.dto.js';

@Injectable()
export class DiscountAuditService {
  private readonly logger = new Logger(DiscountAuditService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailService: MailService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  /**
   * Traçabilité non bloquante après une vente avec remise :
   *  1. Enregistre un AuditLog (AuditAction.APPLY_DISCOUNT)
   *  2. Si la remise >= seuil boutique (défaut 2000 FCFA), alerte le patron par email (Brevo)
   */
  async handlePostSaleDiscount(sale: Sale, dto: CreateSaleDto): Promise<void> {
    const lineDiscounts = sale
      .getItems()
      .reduce((sum, item) => sum + Number(item.discount) * Number(item.quantity), 0);
    const globalDiscount = Number(sale.getDiscountAmount());
    const totalDiscount = lineDiscounts + globalDiscount;

    if (totalDiscount <= 0) return;

    const totalAmount = Number(sale.getTotalAmount());
    const grossAmount = totalAmount + totalDiscount;
    const discountPct = grossAmount > 0 ? Math.round((totalDiscount / grossAmount) * 1000) / 10 : 0;

    const [shop, cashier, customer] = await Promise.all([
      this.prisma.shop.findUnique({ where: { id: sale.getShopId() }, select: { name: true, email: true } }),
      this.prisma.user.findUnique({ where: { id: sale.getUserId() }, select: { name: true, username: true } }),
      sale.getCustomerId()
        ? this.prisma.customer.findUnique({
            where: { id: sale.getCustomerId()! },
            select: { name: true, phone: true, email: true },
          })
        : Promise.resolve(null),
    ]);

    const beneficiaryName = dto.discountBeneficiaryName?.trim() || customer?.name || 'Client de passage';
    const beneficiaryPhone = dto.discountBeneficiaryPhone?.trim() || customer?.phone || null;
    const discountReason = dto.discountReason?.trim() || 'Non renseigné';

    // 1. AuditLog systématique
    this.eventEmitter.emit(
      'audit.created',
      new AuditEvent(
        AuditAction.APPLY_DISCOUNT,
        'Sale',
        sale.getId(),
        sale.getUserId(),
        sale.getShopId(),
        undefined,
        {
          receiptNumber: sale.getReceiptNumber(),
          totalDiscount,
          discountPct,
          totalAmount,
          beneficiaryName,
          beneficiaryPhone,
          discountReason,
        },
        undefined,
        undefined,
        `Remise de ${Math.round(totalDiscount)} FCFA (${discountPct}%) — Client: ${beneficiaryName}${beneficiaryPhone ? ` (${beneficiaryPhone})` : ''} — Motif: ${discountReason}`,
      ),
    );

    // 2. Alerte Email patron si remise >= seuil configurable (défaut 2000 FCFA)
    const thresholdSetting = await this.prisma.shopSetting.findUnique({
      where: { shopId_key: { shopId: sale.getShopId(), key: 'discountAlertThreshold' } },
    });
    const alertThreshold = thresholdSetting ? Number(thresholdSetting.value) : 2000;

    if (totalDiscount >= alertThreshold) {
      const recipients = new Set<string>();
      if (shop?.email) recipients.add(shop.email);

      const dailySubs = await this.prisma.reportSubscription.findMany({
        where: { shopId: sale.getShopId(), reportType: 'DAILY', isActive: true },
        select: { email: true },
      });
      for (const s of dailySubs) {
        if (s.email) recipients.add(s.email);
      }

      const dateStr = sale.getCreatedAt().toLocaleString('fr-FR', { timeZone: 'Africa/Abidjan' });
      for (const to of recipients) {
        this.mailService
          .sendDiscountAlert({
            to,
            shopName: shop?.name ?? 'Boutique',
            receiptNumber: sale.getReceiptNumber(),
            cashierName: cashier?.name || cashier?.username || 'Caissier',
            beneficiaryName,
            beneficiaryPhone,
            discountReason,
            totalDiscount,
            grossAmount,
            totalAmount,
            discountPct,
            date: dateStr,
          })
          .catch((err) => this.logger.warn(`Alerte remise non envoyée à ${to} : ${err?.message ?? err}`));
      }
    }
  }

  /**
   * Tableau de contrôle anti-fraude des remises pour Admin / RH :
   *  - Synthèse globale
   *  - Comparaison par caissière (taux de remise % du CA)
   *  - Détection des clients/téléphones bénéficiaires récurrents (>= 3 remises sur la période)
   *  - Liste détaillée de chaque vente remisée (caissière, client, téléphone, motif, montant)
   */
  async getDiscountAudit(params: {
    shopId: string;
    fromDate?: string;
    toDate?: string;
    userId?: string;
  }) {
    const now = new Date();
    const from = params.fromDate
      ? new Date(params.fromDate)
      : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
    const to = params.toDate ? new Date(params.toDate) : now;

    const sales: any[] = await (this.prisma.sale as any).findMany({
      where: {
        shopId: params.shopId,
        status: { in: ['COMPLETED', 'PARTIALLY_PAID'] },
        createdAt: { gte: from, lte: to },
        ...(params.userId ? { userId: params.userId } : {}),
      },
      include: {
        items: { select: { productName: true, quantity: true, unitPrice: true, discount: true } },
        user: { select: { id: true, name: true, username: true, role: true } },
        customer: { select: { id: true, name: true, phone: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const cashierMap = new Map<
      string,
      {
        userId: string;
        cashierName: string;
        role: string;
        totalSales: number;
        totalRevenue: number;
        discountedSalesCount: number;
        totalDiscounts: number;
      }
    >();

    const beneficiaryMap = new Map<
      string,
      {
        key: string;
        beneficiaryName: string;
        beneficiaryPhone: string | null;
        discountCount: number;
        totalDiscount: number;
        cashiers: Set<string>;
      }
    >();

    const details: any[] = [];
    let grandTotalRevenue = 0;
    let grandTotalDiscounts = 0;

    for (const s of sales) {
      const totalAmount = Number(s.totalAmount);
      const lineDiscounts = (s.items || []).reduce(
        (sum: number, it: any) => sum + Number(it.discount ?? 0) * Number(it.quantity ?? 0),
        0,
      );
      const totalDiscount = lineDiscounts + Number(s.discountAmount ?? 0);
      grandTotalRevenue += totalAmount;
      grandTotalDiscounts += totalDiscount;

      const cashierName = s.user?.name || s.user?.username || 'Inconnu';
      const cEntry = cashierMap.get(s.userId) ?? {
        userId: s.userId,
        cashierName,
        role: s.user?.role ?? 'CASHIER',
        totalSales: 0,
        totalRevenue: 0,
        discountedSalesCount: 0,
        totalDiscounts: 0,
      };
      cEntry.totalSales += 1;
      cEntry.totalRevenue += totalAmount;
      if (totalDiscount > 0) {
        cEntry.discountedSalesCount += 1;
        cEntry.totalDiscounts += totalDiscount;
      }
      cashierMap.set(s.userId, cEntry);

      if (totalDiscount > 0) {
        const rawBeneficiaryName = (s.discountBeneficiaryName?.trim() || s.customer?.name?.trim() || '') as string;
        const rawBeneficiaryPhone = (s.discountBeneficiaryPhone?.trim() || s.customer?.phone?.trim() || '') as string;
        const beneficiaryName = rawBeneficiaryName || 'Client de passage';
        const beneficiaryPhone = rawBeneficiaryPhone || null;
        const discountReason = s.discountReason?.trim() || 'Non renseigné';
        const gross = totalAmount + totalDiscount;
        const discountPct = gross > 0 ? Math.round((totalDiscount / gross) * 1000) / 10 : 0;

        details.push({
          saleId: s.id,
          receiptNumber: s.receiptNumber,
          createdAt: s.createdAt,
          cashierId: s.userId,
          cashierName,
          customerId: s.customerId ?? null,
          beneficiaryName,
          beneficiaryPhone,
          discountReason,
          totalAmount: Math.round(totalAmount),
          totalDiscount: Math.round(totalDiscount),
          discountPct,
          items: (s.items || [])
            .filter((it: any) => Number(it.discount ?? 0) > 0)
            .map((it: any) => ({
              productName: it.productName,
              quantity: Number(it.quantity),
              unitPrice: Number(it.unitPrice),
              discount: Number(it.discount),
            })),
        });

        // Ne regrouper dans suspiciousBeneficiaries que les bénéficiaires réellement identifiés
        // (jamais regrouper les ventes anonymes / sans nom ni téléphone ensemble)
        const bKey = (rawBeneficiaryPhone || rawBeneficiaryName).toLowerCase().trim();
        if (bKey) {
          const bEntry = beneficiaryMap.get(bKey) ?? {
            key: bKey,
            beneficiaryName,
            beneficiaryPhone,
            discountCount: 0,
            totalDiscount: 0,
            cashiers: new Set<string>(),
          };
          bEntry.discountCount += 1;
          bEntry.totalDiscount += totalDiscount;
          bEntry.cashiers.add(cashierName);
          beneficiaryMap.set(bKey, bEntry);
        }
      }
    }

    const byCashier = [...cashierMap.values()]
      .map((c) => {
        const gross = c.totalRevenue + c.totalDiscounts;
        const discountRatePct = gross > 0 ? Math.round((c.totalDiscounts / gross) * 1000) / 10 : 0;
        return {
          ...c,
          totalRevenue: Math.round(c.totalRevenue),
          totalDiscounts: Math.round(c.totalDiscounts),
          discountRatePct,
        };
      })
      .sort((a, b) => b.totalDiscounts - a.totalDiscounts);

    const suspiciousBeneficiaries = [...beneficiaryMap.values()]
      .filter((b) => b.discountCount >= 3)
      .map((b) => ({
        beneficiaryName: b.beneficiaryName,
        beneficiaryPhone: b.beneficiaryPhone,
        discountCount: b.discountCount,
        totalDiscount: Math.round(b.totalDiscount),
        cashiers: [...b.cashiers],
      }))
      .sort((a, b) => b.discountCount - a.discountCount);

    const grandGross = grandTotalRevenue + grandTotalDiscounts;
    return {
      shopId: params.shopId,
      period: { from: from.toISOString(), to: to.toISOString() },
      summary: {
        totalSales: sales.length,
        discountedSalesCount: details.length,
        totalRevenue: Math.round(grandTotalRevenue),
        totalDiscounts: Math.round(grandTotalDiscounts),
        discountRatePct: grandGross > 0 ? Math.round((grandTotalDiscounts / grandGross) * 1000) / 10 : 0,
      },
      byCashier,
      suspiciousBeneficiaries,
      details,
    };
  }
}
