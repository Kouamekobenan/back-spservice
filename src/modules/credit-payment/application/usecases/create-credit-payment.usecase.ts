import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import { type ICreditPaymentRepository } from '../../domain/interfaces/credit-payment.interface.repository.js';
import { CreditPayment } from '../../domain/entities/credit-payment.entity.js';
import { CreateCreditPaymentDto } from '../dtos/create-credit-payment.dto.js';
import { PrismaService } from '../../../../prisma/prisma.service.js';
import { CreditPaymentMapper } from '../../domain/mappers/credit-payment.mapper.js';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AuditAction } from '@prisma/client';
import { AuditEvent } from '../../../../common/events/audit.event.js';

@Injectable()
export class CreateCreditPaymentUseCase {
  private readonly logger = new Logger(CreateCreditPaymentUseCase.name);

  constructor(
    @Inject('ICreditPaymentRepository')
    private readonly paymentRepository: ICreditPaymentRepository,
    private readonly prisma: PrismaService,
    private readonly mapper: CreditPaymentMapper,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async execute(data: CreateCreditPaymentDto): Promise<CreditPayment> {
    const amount = Number(data.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Le montant du versement doit être supérieur à 0.');
    }

    // 1. Résoudre le client par id serveur OU localId hors-ligne
    const customer = await this.prisma.customer.findFirst({
      where: {
        OR: [{ id: data.customerId }, { localId: data.customerId }],
      },
    });

    if (!customer) {
      throw new NotFoundException(
        `Client avec l'ID "${data.customerId}" non trouvé.`,
      );
    }

    const currentDebt = Number(customer.totalDebt);

    // Non bloquant : si la dette théorique sur le serveur est inférieure au versement
    // (ex: vente à crédit hors-ligne pas encore synchronisée), on accepte l'encaissement
    // et on journalise un avertissement au lieu de bloquer le caissier.
    if (amount > currentDebt) {
      this.logger.warn(
        `⚠️ Versement crédit (${amount}) supérieur à la dette serveur actuelle (${currentDebt}) ` +
        `pour le client ${customer.name} (${customer.id}) — encaissement autorisé, dette ramenée à 0.`,
      );
    }

    // 2. Valider shopId, cashSessionId et userId avec fallback propre à null (jamais de crash FK)
    let resolvedCashSessionId: string | null = null;
    let resolvedShopId: string | null = null;
    let resolvedUserId: string | null = null;

    if (data.shopId?.trim()) {
      const shop = await this.prisma.shop.findUnique({
        where: { id: data.shopId.trim() },
        select: { id: true },
      });
      resolvedShopId = shop?.id ?? null;
      if (!shop) {
        this.logger.warn(`shopId "${data.shopId}" introuvable — fallback à null pour le paiement crédit.`);
      }
    }

    if (data.userId?.trim()) {
      const user = await this.prisma.user.findUnique({
        where: { id: data.userId.trim() },
        select: { id: true },
      });
      resolvedUserId = user?.id ?? null;
    }

    if (data.cashSessionId?.trim()) {
      const session = await this.prisma.cashSession.findFirst({
        where: { OR: [{ id: data.cashSessionId.trim() }, { localId: data.cashSessionId.trim() }] },
        select: { id: true, shopId: true },
      });
      if (session) {
        resolvedCashSessionId = session.id;
        resolvedShopId = resolvedShopId ?? session.shopId;
      } else {
        this.logger.warn(`cashSessionId "${data.cashSessionId}" introuvable — fallback à null.`);
      }
    } else if (resolvedUserId) {
      // Rattacher automatiquement à la session de caisse ouverte du caissier si elle existe
      const activeSession = await this.prisma.cashSession.findFirst({
        where: { userId: resolvedUserId, closedAt: null },
        select: { id: true, shopId: true },
      });
      if (activeSession) {
        resolvedCashSessionId = activeSession.id;
        resolvedShopId = resolvedShopId ?? activeSession.shopId;
      }
    }

    if (!resolvedShopId) {
      const lastSale = await this.prisma.sale.findFirst({
        where: { customerId: customer.id },
        orderBy: { createdAt: 'desc' },
        select: { shopId: true },
      });
      resolvedShopId = lastSale?.shopId ?? null;
    }

    try {
      // 3. Transaction atomique : Création du paiement + Réduction de dette + Règlement FIFO des ventes PARTIALLY_PAID
      const result = await this.prisma.$transaction(async (tx) => {
        const payment = await tx.creditPayment.create({
          data: {
            customerId: customer.id,
            amount,
            method: data.method,
            reference: data.reference ?? null,
            notes: data.notes ?? null,
            shopId: resolvedShopId,
            cashSessionId: resolvedCashSessionId,
            userId: resolvedUserId,
            localId: data.localId ?? null,
          },
        });

        // Mise à jour sécurisée de la dette (fonctionne même sans aucune vente PARTIALLY_PAID)
        const newDebt = Math.max(0, currentDebt - amount);
        await tx.customer.update({
          where: { id: customer.id },
          data: { totalDebt: newDebt },
        });

        // Règlement FIFO des ventes PARTIALLY_PAID du client (de la plus ancienne à la plus récente)
        const openSales = await tx.sale.findMany({
          where: {
            customerId: customer.id,
            status: 'PARTIALLY_PAID',
          },
          orderBy: { createdAt: 'asc' },
          select: { id: true, totalAmount: true, paidAmount: true },
        });

        let remainingToApply = amount;
        for (const sale of openSales) {
          if (remainingToApply <= 0) break;
          const total = Number(sale.totalAmount);
          const paid = Number(sale.paidAmount);
          const unpaid = Math.max(0, total - paid);

          if (unpaid <= 0) {
            await tx.sale.update({
              where: { id: sale.id },
              data: { status: 'COMPLETED' },
            });
            continue;
          }

          const applied = Math.min(remainingToApply, unpaid);
          const newPaid = paid + applied;
          remainingToApply -= applied;

          await tx.sale.update({
            where: { id: sale.id },
            data: {
              paidAmount: newPaid,
              status: newPaid >= total ? 'COMPLETED' : 'PARTIALLY_PAID',
            },
          });
        }

        return payment;
      });

      // 4. Audit (uniquement si shopId et userId valides sont connus, pour respecter les FK audit_logs)
      if (resolvedShopId && resolvedUserId) {
        this.eventEmitter.emit(
          'audit.updated',
          new AuditEvent(
            AuditAction.CREATE,
            'CreditPayment',
            result.id,
            resolvedUserId,
            resolvedShopId,
            { totalDebtBefore: currentDebt },
            result,
            undefined,
            undefined,
            `Paiement crédit (${customer.name}) : ${result.method} — ${result.amount} FCFA`,
          ),
        );
      }

      return this.mapper.toApplication(result);
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof NotFoundException) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Erreur lors du traitement du paiement à crédit : ${message}`, error);
      throw new InternalServerErrorException(
        `Impossible d'enregistrer le paiement crédit pour le client "${customer.name}". Veuillez réessayer.`,
      );
    }
  }
}
