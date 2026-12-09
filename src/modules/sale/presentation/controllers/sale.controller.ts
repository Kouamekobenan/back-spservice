import {
  Controller, Post, Body, Get, Param,
  Query, HttpCode, HttpStatus, NotFoundException,
  UsePipes, ValidationPipe, Logger, UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../auth/guards/jwt-auth.guard.js';
import { ShopAccessGuard } from '../../../auth/guards/shop-access.guard.js';
import {
  ApiTags, ApiOperation, ApiResponse, ApiBearerAuth,
  ApiQuery, ApiParam, ApiBody,
} from '@nestjs/swagger';
import { CreateSaleUseCase }   from '../../application/usecases/create-sale.usecase.js';
import { SendSaleReceiptEmailUseCase } from '../../application/usecases/send-sale-receipt-email.usecase.js';
import { DiscountAuditService } from '../../application/services/discount-audit.service.js';
import { SendReceiptEmailDto } from '../../application/dtos/send-receipt-email.dto.js';
import { FindSaleByIdUseCase } from '../../application/usecases/find-sale-by-id.usecase.js';
import { FindAllSalesUseCase } from '../../application/usecases/find-all-sales.usecase.js';
import { VoidSaleUseCase }     from '../../application/usecases/void-sale.usecase.js';
import { RefundSaleUseCase }   from '../../application/usecases/refund-sale.usecase.js';
import { CreateSaleDto }       from '../../application/dtos/create-sale.dto.js';
import { FilterSaleDto }       from '../../application/dtos/filter-sale.dto.js';
import { VoidSaleDto }         from '../../application/dtos/void-sale.dto.js';
import { RefundSaleDto }       from '../../application/dtos/refund-sale.dto.js';
import {
  SaleResponseDto,
  PaginatedSaleResponseDto,
  toSaleResponseDto,
} from '../../application/dtos/sale-response.dto.js';

@ApiTags('Sales')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, ShopAccessGuard)
@Controller('sales')
export class SaleController {
  private readonly logger = new Logger(SaleController.name);

  constructor(
    private readonly createUseCase:   CreateSaleUseCase,
    private readonly sendReceiptUseCase: SendSaleReceiptEmailUseCase,
    private readonly discountAuditService: DiscountAuditService,
    private readonly findByIdUseCase: FindSaleByIdUseCase,
    private readonly findAllUseCase:  FindAllSalesUseCase,
    private readonly voidUseCase:     VoidSaleUseCase,
    private readonly refundUseCase:   RefundSaleUseCase,
  ) {}

  // ── POST /sales ───────────────────────────────────────────────

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Enregistrer une nouvelle vente' })
  @ApiBody({ type: CreateSaleDto })
  @ApiResponse({ status: 201, description: 'Vente enregistrée avec succès.', type: SaleResponseDto })
  @ApiResponse({ status: 400, description: 'Données invalides ou stock insuffisant.' })
  async create(@Body() dto: CreateSaleDto): Promise<SaleResponseDto> {
    const sale = await this.createUseCase.execute(dto);

    // Traçabilité & alerte email anti-fraude sur les remises (non bloquant)
    this.discountAuditService
      .handlePostSaleDiscount(sale, dto)
      .catch((err) =>
        this.logger.warn(`Audit remise échoué (${sale.getReceiptNumber()}) : ${err?.message ?? err}`),
      );

    // Envoi optionnel du reçu par email — non bloquant, n'impacte jamais la vente
    if (dto.receiptEmail) {
      this.sendReceiptUseCase
        .execute(sale.getId(), dto.receiptEmail)
        .catch((err) =>
          this.logger.warn(`Reçu email non envoyé (${sale.getReceiptNumber()}) : ${err?.message ?? err}`),
        );
    }

    return toSaleResponseDto(sale);
  }

  // ── GET /sales/discount-audit ─────────────────────────────────

  @Get('discount-audit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Tableau de contrôle anti-fraude des remises (Admin / RH)',
    description:
      'Retourne le taux de remise par caissière, les clients/téléphones bénéficiaires récurrents suspects ' +
      'et le détail complet de chaque vente remisée (caissière, client bénéficiaire + téléphone, motif, montant).',
  })
  @ApiQuery({ name: 'shopId', required: true, description: 'ID de la boutique' })
  @ApiQuery({ name: 'fromDate', required: false, description: 'Date début ISO 8601' })
  @ApiQuery({ name: 'toDate', required: false, description: 'Date fin ISO 8601' })
  @ApiQuery({ name: 'userId', required: false, description: 'Filtrer par caissier' })
  async getDiscountAudit(
    @Query('shopId') shopId: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('userId') userId?: string,
  ) {
    return this.discountAuditService.getDiscountAudit({ shopId, fromDate, toDate, userId });
  }

  // ── POST /sales/:id/send-receipt ──────────────────────────────

  @Post(':id/send-receipt')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Envoyer le reçu de vente par email au client',
    description:
      "Utilise l'email fourni, sinon l'email du client rattaché à la vente. " +
      'Indique le reste à payer pour les ventes partiellement payées / à crédit.',
  })
  @ApiParam({ name: 'id', description: 'UUID de la vente' })
  @ApiBody({ type: SendReceiptEmailDto })
  @ApiResponse({ status: 200, description: 'Reçu envoyé.' })
  @ApiResponse({ status: 400, description: 'Aucune adresse email disponible.' })
  @ApiResponse({ status: 404, description: 'Vente non trouvée.' })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  async sendReceipt(@Param('id') id: string, @Body() dto: SendReceiptEmailDto) {
    const { sentTo } = await this.sendReceiptUseCase.execute(id, dto.email);
    return { message: `Reçu envoyé à ${sentTo}`, sentTo };
  }

  // ── GET /sales ────────────────────────────────────────────────

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Lister les ventes paginées d\'une boutique',
    description:
      'Retourne les ventes filtrées et paginées. ' +
      'Au moins `shopId` est recommandé. ' +
      'Utiliser `fromDate`/`toDate` pour filtrer par période.',
  })
  @ApiQuery({ name: 'shopId',        required: false, description: 'ID de la boutique' })
  @ApiQuery({ name: 'status',        required: false, description: 'COMPLETED | PARTIALLY_PAID | VOIDED | REFUNDED' })
  @ApiQuery({ name: 'userId',        required: false, description: 'Filtrer par caissier' })
  @ApiQuery({ name: 'customerId',    required: false, description: 'Filtrer par client' })
  @ApiQuery({ name: 'cashSessionId', required: false, description: 'Filtrer par session de caisse' })
  @ApiQuery({ name: 'search',        required: false, description: 'Recherche sur le numéro de reçu', example: 'SP-20260603' })
  @ApiQuery({ name: 'fromDate',      required: false, description: 'Date début ISO 8601', example: '2026-06-01T00:00:00.000Z' })
  @ApiQuery({ name: 'toDate',        required: false, description: 'Date fin ISO 8601',   example: '2026-06-30T23:59:59.999Z' })
  @ApiQuery({ name: 'page',          required: false, type: Number, description: 'Page (défaut: 1)' })
  @ApiQuery({ name: 'limit',         required: false, type: Number, description: 'Résultats par page, max 100 (défaut: 30)' })
  @ApiResponse({ status: 200, description: 'Liste paginée des ventes.', type: PaginatedSaleResponseDto })
  async findAll(@Query() filters: FilterSaleDto): Promise<PaginatedSaleResponseDto> {
    return this.findAllUseCase.execute(filters);
  }

  // ── GET /sales/:id ────────────────────────────────────────────

  @Get(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Récupérer les détails d\'une vente par son ID' })
  @ApiParam({ name: 'id', description: 'UUID de la vente' })
  @ApiResponse({ status: 200, description: 'Détails de la vente.', type: SaleResponseDto })
  @ApiResponse({ status: 404, description: 'Vente non trouvée.' })
  @UsePipes(new ValidationPipe({ transform: true }))
  async findById(@Param('id') id: string): Promise<SaleResponseDto> {
    const sale = await this.findByIdUseCase.execute(id);
    if (!sale) throw new NotFoundException(`Vente ${id} non trouvée`);
    return toSaleResponseDto(sale);
  }

  // ── POST /sales/:id/void ──────────────────────────────────────

  @Post(':id/void')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Annuler une vente (VOID)',
    description:
      'Passe le statut de la vente à VOIDED, restitue le stock et réduit la dette client si paiement CREDIT. ' +
      'Seules les ventes COMPLETED ou PARTIALLY_PAID peuvent être annulées.',
  })
  @ApiParam({ name: 'id', description: 'UUID de la vente à annuler' })
  @ApiBody({ type: VoidSaleDto })
  @ApiResponse({ status: 200, description: 'Vente annulée avec succès.', type: SaleResponseDto })
  @ApiResponse({ status: 400, description: 'Statut incompatible avec l\'annulation.' })
  @ApiResponse({ status: 404, description: 'Vente non trouvée.' })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  async voidSale(
    @Param('id') id: string,
    @Body() dto: VoidSaleDto,
  ): Promise<SaleResponseDto> {
    const sale = await this.voidUseCase.execute(id, dto);
    return toSaleResponseDto(sale);
  }

  // ── POST /sales/:id/refund ────────────────────────────────────

  @Post(':id/refund')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Rembourser une vente (REFUND)',
    description:
      'Crée une nouvelle vente avec statut REFUNDED liée à la vente originale. ' +
      'Si `items` est absent ou vide, remboursement total. ' +
      'Si `returnToStock` est true, le stock est restitué. ' +
      'Seules les ventes COMPLETED ou PARTIALLY_PAID peuvent être remboursées.',
  })
  @ApiParam({ name: 'id', description: 'UUID de la vente originale' })
  @ApiBody({ type: RefundSaleDto })
  @ApiResponse({ status: 201, description: 'Remboursement créé avec succès.', type: SaleResponseDto })
  @ApiResponse({ status: 400, description: 'Données invalides ou quantité dépassée.' })
  @ApiResponse({ status: 404, description: 'Vente ou article non trouvé.' })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  async refundSale(
    @Param('id') id: string,
    @Body() dto: RefundSaleDto,
  ): Promise<SaleResponseDto> {
    const refund = await this.refundUseCase.execute(id, dto);
    return toSaleResponseDto(refund);
  }
}
