import { Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service.js';
import { MailService } from '../mail/mail.service.js';

export interface ReminderOptions {
  shopId?: string;
  email?: string;
  message?: string;
}

export interface BulkReminderResult {
  candidates: number;
  sent: number;
  skippedNoEmail: number;
  failed: number;
}

@Injectable()
export class DebtReminderService {
  private readonly logger = new Logger(DebtReminderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailService: MailService,
  ) {}

  /** Clients endettés d'une boutique (ayant au moins une vente dans cette boutique). */
  async findCandidates(shopId: string, minDebt = 1) {
    const customers = await this.prisma.customer.findMany({
      where: {
        totalDebt: { gte: minDebt },
        sales: { some: { shopId } },
      },
      select: { id: true, name: true, phone: true, email: true, totalDebt: true },
      orderBy: { totalDebt: 'desc' },
    });
    return customers.map((c) => ({
      id: c.id,
      name: c.name,
      phone: c.phone,
      email: c.email,
      totalDebt: Number(c.totalDebt),
      hasEmail: !!c.email,
    }));
  }

  /** Tous les clients endettés toutes boutiques confondues (même sans vente liée, ex: dette manuelle/historique). */
  async findAllCandidates(minDebt = 1) {
    const customers = await this.prisma.customer.findMany({
      where: {
        totalDebt: { gte: minDebt },
      },
      select: { id: true, name: true, phone: true, email: true, totalDebt: true },
      orderBy: { totalDebt: 'desc' },
    });
    return customers.map((c) => ({
      id: c.id,
      name: c.name,
      phone: c.phone,
      email: c.email,
      totalDebt: Number(c.totalDebt),
      hasEmail: !!c.email,
    }));
  }

  /** Envoie un rappel de paiement à un client. */
  async sendReminder(customerId: string, opts: ReminderOptions = {}): Promise<{ sentTo: string }> {
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, name: true, email: true, totalDebt: true },
    });
    if (!customer) throw new NotFoundException(`Client ${customerId} non trouvé`);

    const debt = Number(customer.totalDebt);
    if (debt <= 0) throw new BadRequestException("Ce client n'a aucune dette en cours.");

    const to = opts.email?.trim() || customer.email;
    if (!to) throw new BadRequestException("Aucune adresse email pour ce client.");

    // Boutique : celle demandée, sinon celle de la dernière vente du client
    let shop: { name: string; phone: string | null } | null = null;
    if (opts.shopId) {
      shop = await this.prisma.shop.findUnique({
        where: { id: opts.shopId },
        select: { name: true, phone: true },
      });
    } else {
      const lastSale = await this.prisma.sale.findFirst({
        where: { customerId },
        orderBy: { createdAt: 'desc' },
        select: { shop: { select: { name: true, phone: true } } },
      });
      shop = lastSale?.shop ?? null;
    }

    const lastPayment = await this.prisma.creditPayment.findFirst({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });

    await this.mailService.sendDebtReminder({
      to,
      customerName: customer.name,
      shopName: shop?.name ?? 'Votre boutique',
      shopPhone: shop?.phone ?? null,
      totalDebt: debt,
      lastPaymentDate: lastPayment
        ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long' }).format(lastPayment.createdAt)
        : null,
      message: opts.message ?? null,
    });

    return { sentTo: to };
  }

  /** Envoie un rappel à tous les clients endettés d'une boutique ayant un email. */
  async sendAll(shopId: string, minDebt = 1, message?: string): Promise<BulkReminderResult> {
    const candidates = await this.findCandidates(shopId, minDebt);
    const result: BulkReminderResult = {
      candidates: candidates.length,
      sent: 0,
      skippedNoEmail: 0,
      failed: 0,
    };

    for (const c of candidates) {
      if (!c.email) {
        result.skippedNoEmail++;
        continue;
      }
      try {
        await this.sendReminder(c.id, { shopId, message });
        result.sent++;
      } catch (err: any) {
        result.failed++;
        this.logger.warn(`Rappel crédit échoué (client ${c.id}) : ${err?.message ?? err}`);
      }
    }
    return result;
  }

  /**
   * Rappel automatique hebdomadaire (lundi 9h). Désactivé par défaut :
   * activer avec DEBT_REMINDER_AUTO=true (les clients recevront des emails sans action manuelle).
   */
  @Cron('0 9 * * 1', { name: 'debt-reminders', timeZone: 'Africa/Abidjan' })
  async weeklyAutoReminders(): Promise<void> {
    if (process.env.DEBT_REMINDER_AUTO !== 'true') return;

    const minDebt = Number(process.env.DEBT_REMINDER_MIN_AMOUNT ?? 1);
    const customers = await this.prisma.customer.findMany({
      where: { totalDebt: { gte: minDebt }, email: { not: null } },
      select: { id: true },
    });

    let sent = 0;
    for (const c of customers) {
      try {
        await this.sendReminder(c.id);
        sent++;
      } catch (err: any) {
        this.logger.warn(`[CRON] Rappel crédit échoué (client ${c.id}) : ${err?.message ?? err}`);
      }
    }
    this.logger.log(`[CRON] Rappels de crédit : ${sent}/${customers.length} envoyés.`);
  }
}
