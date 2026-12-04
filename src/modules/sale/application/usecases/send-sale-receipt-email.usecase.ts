import { Inject, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import type { ISaleRepository } from '../../domain/interfaces/sale.repository.interface.js';
import { PrismaService } from '../../../../prisma/prisma.service.js';
import { MailService } from '../../../mail/mail.service.js';

const PAYMENT_LABELS: Record<string, string> = {
  CASH: 'Espèces',
  MOBILE_MONEY: 'Mobile Money',
  BANK_CARD: 'Carte bancaire',
  CREDIT: 'Crédit',
  MIXED: 'Mixte',
};

@Injectable()
export class SendSaleReceiptEmailUseCase {
  constructor(
    @Inject('ISaleRepository')
    private readonly saleRepository: ISaleRepository,
    private readonly prisma: PrismaService,
    private readonly mailService: MailService,
  ) {}

  async execute(saleId: string, email?: string): Promise<{ sentTo: string }> {
    const sale = await this.saleRepository.findById(saleId);
    if (!sale) {
      throw new NotFoundException(`Vente ${saleId} non trouvée`);
    }

    const customerId = sale.getCustomerId();
    const customer = customerId
      ? await this.prisma.customer.findUnique({
          where: { id: customerId },
          select: { name: true, email: true },
        })
      : null;

    const to = email?.trim() || customer?.email || null;
    if (!to) {
      throw new BadRequestException(
        "Aucune adresse email : renseignez l'email du client ou fournissez-en une.",
      );
    }

    const shop = await this.prisma.shop.findUnique({
      where: { id: sale.getShopId() },
      select: { name: true },
    });

    const methods = [...new Set(sale.getPayments().map((p) => PAYMENT_LABELS[p.method] ?? p.method))];
    const total = Number(sale.getTotalAmount());
    const paid = Number(sale.getPaidAmount());
    const balanceDue = sale.getStatus() === 'PARTIALLY_PAID' ? Math.max(0, total - paid) : 0;

    await this.mailService.sendSaleReceipt({
      to,
      customerName: customer?.name ?? 'Client',
      shopName: shop?.name ?? 'Boutique',
      receiptNumber: sale.getReceiptNumber(),
      items: sale.getItems().map((i) => ({
        name: i.productName,
        qty: Number(i.quantity),
        unitPrice: Number(i.unitPrice),
        total: Number(i.totalPrice),
      })),
      totalAmount: total,
      paymentMethod: methods.join(' + ') || '—',
      balanceDue,
      date: sale.getCreatedAt().toLocaleString('fr-FR', { timeZone: 'Africa/Abidjan' }),
    });

    return { sentTo: to };
  }
}
