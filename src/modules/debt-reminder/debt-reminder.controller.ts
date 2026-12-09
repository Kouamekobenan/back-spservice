import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiParam, ApiProperty, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEmail, IsNumber, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ShopAccessGuard } from '../auth/guards/shop-access.guard';
import { DebtReminderService } from './debt-reminder.service.js';

class SendDebtReminderDto {
  @ApiProperty({ required: false, description: "Email de destination (sinon celui du client)" })
  @IsEmail()
  @IsOptional()
  email?: string;

  @ApiProperty({ required: false, description: 'Boutique concernée (sinon celle de la dernière vente)' })
  @IsString()
  @IsOptional()
  shopId?: string;

  @ApiProperty({ required: false, description: "Message personnalisé ajouté dans l'email" })
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  message?: string;
}

class SendAllDebtRemindersDto {
  @ApiProperty({ required: false, default: 1, description: 'Dette minimale (FCFA) pour être relancé' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  minDebt?: number;

  @ApiProperty({ required: false })
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  message?: string;
}

@ApiTags('Rappels de crédit')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, ShopAccessGuard)
@Controller('debt-reminders')
export class DebtReminderController {
  constructor(private readonly service: DebtReminderService) {}

  @Get('candidates')
  @ApiOperation({
    summary: 'Lister tous les clients endettés toutes boutiques confondues (admin global)',
    description:
      'Retourne tous les clients ayant une dette >= minDebt, même sans vente liée (dettes manuelles / historiques).',
  })
  @ApiQuery({ name: 'minDebt', required: false, type: Number })
  async allCandidates(@Query('minDebt') minDebt?: string) {
    return this.service.findAllCandidates(minDebt ? Number(minDebt) : 1);
  }

  @Get('shops/:shopId/candidates')
  @ApiOperation({ summary: "Lister les clients endettés d'une boutique (avec indicateur email)" })
  @ApiParam({ name: 'shopId' })
  @ApiQuery({ name: 'minDebt', required: false, type: Number })
  async candidates(@Param('shopId') shopId: string, @Query('minDebt') minDebt?: string) {
    return this.service.findCandidates(shopId, minDebt ? Number(minDebt) : 1);
  }

  @Post('customers/:customerId/send')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Envoyer un rappel de paiement à un client endetté' })
  @ApiParam({ name: 'customerId' })
  @ApiBody({ type: SendDebtReminderDto })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  async sendOne(@Param('customerId') customerId: string, @Body() dto: SendDebtReminderDto) {
    const { sentTo } = await this.service.sendReminder(customerId, dto);
    return { message: `Rappel envoyé à ${sentTo}`, sentTo };
  }

  @Post('shops/:shopId/send-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Relancer tous les clients endettés (avec email) d\'une boutique' })
  @ApiParam({ name: 'shopId' })
  @ApiBody({ type: SendAllDebtRemindersDto })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  async sendAll(@Param('shopId') shopId: string, @Body() dto: SendAllDebtRemindersDto) {
    return this.service.sendAll(shopId, dto.minDebt ?? 1, dto.message);
  }
}
