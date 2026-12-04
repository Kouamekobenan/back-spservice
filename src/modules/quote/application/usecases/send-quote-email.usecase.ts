import { Inject, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import type { IQuoteRepository } from '../../domain/interfaces/quote.repository.interface.js';
import { QuotePdfGenerator } from '../../infrastructure/generators/quote-pdf.generator.js';
import { MailService } from '../../../mail/mail.service.js';
import { SendQuoteEmailDto } from '../dtos/send-quote-email.dto.js';

@Injectable()
export class SendQuoteEmailUseCase {
  constructor(
    @Inject('IQuoteRepository')
    private readonly quoteRepository: IQuoteRepository,
    private readonly pdfGenerator: QuotePdfGenerator,
    private readonly mailService: MailService,
  ) {}

  async execute(quoteId: string, dto: SendQuoteEmailDto): Promise<{ sentTo: string }> {
    const context = await this.quoteRepository.findPrintContextById(quoteId);
    if (!context) {
      throw new NotFoundException(`Devis ${quoteId} non trouvé`);
    }
    const { quote, shop } = context;

    const to = dto.email?.trim() || quote.getCustomerEmail();
    if (!to) {
      throw new BadRequestException(
        "Aucune adresse email : renseignez l'email du client sur le devis ou fournissez-en une.",
      );
    }

    const pdf = await this.pdfGenerator.generate(context);
    const validUntil = quote.getValidUntil();

    await this.mailService.sendQuoteMail({
      to,
      customerName: quote.getCustomerName() || 'Client',
      shopName: shop.name,
      shopPhone: shop.phone,
      quoteNumber: quote.getQuoteNumber(),
      totalAmount: quote.getTotalAmount(),
      validUntil: validUntil
        ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long' }).format(validUntil)
        : null,
      message: dto.message ?? null,
      pdf,
      filename: `${quote.getQuoteNumber()}.pdf`,
    });

    // Un brouillon devient « Envoyé » une fois transmis au client
    if (quote.getStatus() === 'DRAFT') {
      await this.quoteRepository.update(quoteId, { status: 'SENT' });
    }

    return { sentTo: to };
  }
}
