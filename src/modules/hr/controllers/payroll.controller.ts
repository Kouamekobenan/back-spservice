import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../auth/guards/role.guard.js';
import { ShopAccessGuard } from '../../auth/guards/shop-access.guard.js';
import { Roles } from '../../auth/decorators/roles.decorators.js';
import { PayrollService } from '../services/payroll.service.js';
import {
  GeneratePayrollDto,
  PayPayslipDto,
  SendPayslipEmailDto,
  UpdatePayslipDraftDto,
} from '../dtos/payroll.dto.js';

@ApiTags('RH — Paie & Bulletins de Paie PDF')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard, ShopAccessGuard)
@Controller('hr/payroll')
export class PayrollController {
  constructor(private readonly payrollService: PayrollService) {}

  @Post('generate')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiBody({ type: GeneratePayrollDto })
  @ApiOperation({
    summary: 'Générer les bulletins de paie simplifiés du mois pour une boutique (DRAFT)',
    description:
      'Calcule automatiquement salaire de base + indemnités − retenues absences non payées − avances décaissées du mois = Net à payer.',
  })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  generate(@Body() dto: GeneratePayrollDto) {
    return this.payrollService.generateForShop(dto);
  }

  @Get('payslips/me')
  @ApiOperation({ summary: 'Consulter mes propres bulletins de paie validés / payés' })
  myPayslips(@Req() req: any) {
    const userId = req?.user?.userId ?? req?.user?.id;
    return this.payrollService.findMine(userId);
  }

  @Get('payslips/shop/:shopId')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiParam({ name: 'shopId' })
  @ApiQuery({ name: 'period', required: false, example: '2026-12' })
  @ApiOperation({ summary: 'Lister les bulletins de paie d’une boutique' })
  shopPayslips(@Param('shopId') shopId: string, @Query('period') period?: string) {
    return this.payrollService.findByShop(shopId, period);
  }

  @Patch('payslips/:id')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiParam({ name: 'id' })
  @ApiBody({ type: UpdatePayslipDraftDto })
  @ApiOperation({ summary: 'Ajuster un bulletin en brouillon (primes, heures sup., autres retenues)' })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  updateDraft(@Param('id') id: string, @Body() dto: UpdatePayslipDraftDto) {
    return this.payrollService.updateDraft(id, dto);
  }

  @Post('payslips/:id/validate')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'id' })
  @ApiOperation({ summary: 'Valider et verrouiller définitivement un bulletin de paie' })
  validate(@Param('id') id: string, @Req() req: any) {
    const userId = req?.user?.userId ?? req?.user?.id;
    return this.payrollService.validate(id, userId);
  }

  @Post('payslips/:id/pay')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'id' })
  @ApiBody({ type: PayPayslipDto })
  @ApiOperation({
    summary: 'Marquer un bulletin comme PAYÉ (crée la Dépense SALARY nette et solde les avances du mois)',
  })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  pay(@Param('id') id: string, @Req() req: any, @Body() dto: PayPayslipDto) {
    const userId = req?.user?.userId ?? req?.user?.id;
    return this.payrollService.pay(id, userId, dto);
  }

  @Get('payslips/:id/pdf')
  @ApiParam({ name: 'id' })
  @ApiOperation({ summary: 'Télécharger le bulletin de paie au format PDF A4' })
  async downloadPdf(@Param('id') id: string, @Res() res: Response): Promise<void> {
    const { buffer, filename } = await this.payrollService.generatePdf(id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': buffer.length,
    });
    res.end(buffer);
  }

  @Post('payslips/:id/send-email')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'id' })
  @ApiBody({ type: SendPayslipEmailDto })
  @ApiOperation({ summary: 'Envoyer le bulletin de paie PDF par email à l’employé (via Brevo)' })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  async sendEmail(@Param('id') id: string, @Body() dto: SendPayslipEmailDto) {
    const { sentTo } = await this.payrollService.sendByEmail(id, dto);
    return { message: `Bulletin de paie envoyé à ${sentTo}`, sentTo };
  }
}
