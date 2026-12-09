import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  Req,
  UseGuards,
  UsePipes,
  ValidationPipe,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../auth/guards/jwt-auth.guard.js';
import { ShopAccessGuard } from '../../../auth/guards/shop-access.guard.js';
import { CreateCreditPaymentUseCase } from '../../application/usecases/create-credit-payment.usecase.js';
import { FindPaymentsByCustomerUseCase } from '../../application/usecases/find-payments-by-customer.usecase.js';
import { FindPaymentByIdUseCase } from '../../application/usecases/find-payment-by-id.usecase.js';
import { PaginateCreditPaymentsUseCase } from '../../application/usecases/paginate-credit-payments.usecase.js';
import { CreateCreditPaymentDto } from '../../application/dtos/create-credit-payment.dto.js';
import { PaginateCreditPaymentQueryDto } from '../../application/dtos/paginate-credit-payment-query.dto.js';

@ApiTags('Credit Payments')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, ShopAccessGuard)
@Controller('credit-payments')
export class CreditPaymentController {
  constructor(
    private readonly createPaymentUseCase: CreateCreditPaymentUseCase,
    private readonly findByCustomerUseCase: FindPaymentsByCustomerUseCase,
    private readonly findByIdUseCase: FindPaymentByIdUseCase,
    private readonly paginateUseCase: PaginateCreditPaymentsUseCase,
  ) {}

  @Post()
  @ApiOperation({
    summary: 'Enregistrer un nouveau paiement (versement)',
    description:
      'Crée un versement pour un client, réduit sa dette totale (totalDebt), ' +
      'solde automatiquement ses ventes PARTIALLY_PAID en FIFO et rattache les espèces à la session de caisse active.',
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'Paiement enregistré avec succès.',
    type: CreateCreditPaymentDto,
  })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  async create(@Body() createDto: CreateCreditPaymentDto, @Req() req: any) {
    // Récupère automatiquement l'utilisateur connecté depuis le JWT si non fourni dans le body
    if (!createDto.userId) {
      createDto.userId = req?.user?.userId ?? req?.user?.id;
    }
    return await this.createPaymentUseCase.execute(createDto);
  }

  @Get('paginate')
  @ApiOperation({ summary: 'Paginer les paiements' })
  async paginate(@Query() query: PaginateCreditPaymentQueryDto) {
    return await this.paginateUseCase.execute(query);
  }

  @Get('customer/:customerId')
  @ApiOperation({ summary: 'Récupérer l\'historique des paiements d\'un client' })
  async findByCustomer(@Param('customerId') customerId: string) {
    return await this.findByCustomerUseCase.execute(customerId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Récupérer un paiement par son ID' })
  async findOne(@Param('id') id: string) {
    return await this.findByIdUseCase.execute(id);
  }
}
