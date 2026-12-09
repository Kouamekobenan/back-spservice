import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../auth/guards/role.guard.js';
import { ShopAccessGuard } from '../../auth/guards/shop-access.guard.js';
import { Roles } from '../../auth/decorators/roles.decorators.js';
import { LeaveService } from '../services/leave.service.js';
import { SalaryAdvanceService } from '../services/salary-advance.service.js';
import { PerformanceService } from '../services/performance.service.js';
import {
  CreateLeaveRequestDto,
  CreateSalaryAdvanceDto,
  DisburseSalaryAdvanceDto,
  RatePerformanceDto,
  ReviewLeaveRequestDto,
  ReviewSalaryAdvanceDto,
} from '../dtos/leave-advance-perf.dto.js';

@ApiTags('RH — Congés, Avances & Performance')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard, ShopAccessGuard)
@Controller('hr')
export class HrOperationsController {
  constructor(
    private readonly leaveService: LeaveService,
    private readonly advanceService: SalaryAdvanceService,
    private readonly performanceService: PerformanceService,
  ) {}

  // ── CONGÉS & ABSENCES ───────────────────────────────────────────────────

  @Post('leaves')
  @ApiOperation({ summary: 'Soumettre une demande de congé / permission / absence' })
  @ApiBody({ type: CreateLeaveRequestDto })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  createLeave(@Req() req: any, @Body() dto: CreateLeaveRequestDto) {
    const userId = req?.user?.userId ?? req?.user?.id;
    return this.leaveService.create(userId, req?.user?.role ?? 'CASHIER', dto);
  }

  @Get('leaves/me')
  @ApiOperation({ summary: 'Lister mes demandes de congés / absences' })
  myLeaves(@Req() req: any) {
    const userId = req?.user?.userId ?? req?.user?.id;
    return this.leaveService.findMine(userId);
  }

  @Get('leaves/shop/:shopId')
  @Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
  @ApiParam({ name: 'shopId' })
  @ApiQuery({ name: 'status', required: false })
  @ApiOperation({ summary: 'Lister les demandes de congés d’une boutique' })
  shopLeaves(@Param('shopId') shopId: string, @Query('status') status?: string) {
    return this.leaveService.findByShop(shopId, status);
  }

  @Patch('leaves/:id/review')
  @Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
  @ApiParam({ name: 'id' })
  @ApiBody({ type: ReviewLeaveRequestDto })
  @ApiOperation({ summary: 'Approuver ou refuser une demande de congé' })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  reviewLeave(@Param('id') id: string, @Req() req: any, @Body() dto: ReviewLeaveRequestDto) {
    const userId = req?.user?.userId ?? req?.user?.id;
    return this.leaveService.review(id, userId, dto);
  }

  // ── AVANCES SUR SALAIRE ─────────────────────────────────────────────────

  @Post('advances')
  @ApiOperation({
    summary: 'Demander une avance sur salaire (avec contrôle plafond 60 % du salaire mensuel)',
  })
  @ApiBody({ type: CreateSalaryAdvanceDto })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  createAdvance(@Req() req: any, @Body() dto: CreateSalaryAdvanceDto) {
    const userId = req?.user?.userId ?? req?.user?.id;
    return this.advanceService.create(userId, req?.user?.role ?? 'CASHIER', dto);
  }

  @Get('advances/me')
  @ApiOperation({ summary: 'Lister mes demandes d’avance sur salaire' })
  myAdvances(@Req() req: any) {
    const userId = req?.user?.userId ?? req?.user?.id;
    return this.advanceService.findMine(userId);
  }

  @Get('advances/shop/:shopId')
  @Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
  @ApiParam({ name: 'shopId' })
  @ApiQuery({ name: 'targetMonth', required: false, example: '2026-12' })
  @ApiQuery({ name: 'status', required: false })
  @ApiOperation({ summary: 'Lister les avances sur salaire d’une boutique' })
  shopAdvances(
    @Param('shopId') shopId: string,
    @Query('targetMonth') targetMonth?: string,
    @Query('status') status?: string,
  ) {
    return this.advanceService.findByShop(shopId, targetMonth, status);
  }

  @Patch('advances/:id/review')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiParam({ name: 'id' })
  @ApiBody({ type: ReviewSalaryAdvanceDto })
  @ApiOperation({ summary: 'Approuver ou refuser une avance sur salaire (Admin)' })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  reviewAdvance(@Param('id') id: string, @Req() req: any, @Body() dto: ReviewSalaryAdvanceDto) {
    const userId = req?.user?.userId ?? req?.user?.id;
    return this.advanceService.review(id, userId, dto);
  }

  @Post('advances/:id/disburse')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiParam({ name: 'id' })
  @ApiBody({ type: DisburseSalaryAdvanceDto })
  @ApiOperation({
    summary: 'Décaisser une avance approuvée (crée automatiquement une Dépense SALARY et la déduit de la paie du mois)',
  })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  disburseAdvance(@Param('id') id: string, @Body() dto: DisburseSalaryAdvanceDto) {
    return this.advanceService.disburse(id, dto);
  }

  // ── PERFORMANCE /100 ────────────────────────────────────────────────────

  @Get('performance/me')
  @ApiQuery({ name: 'period', required: true, example: '2026-12' })
  @ApiOperation({ summary: 'Consulter mon score de performance du mois (/100)' })
  myPerformance(@Req() req: any, @Query('period') period: string) {
    const userId = req?.user?.userId ?? req?.user?.id;
    const p = period || new Date().toISOString().slice(0, 7);
    return this.performanceService.getMyPerformance(userId, p);
  }

  @Get('performance/shop/:shopId')
  @Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
  @ApiParam({ name: 'shopId' })
  @ApiQuery({ name: 'period', required: false, example: '2026-12' })
  @ApiOperation({
    summary: 'Classement & scores de performance (/100) de toute l’équipe d’une boutique',
    description: 'Calcule automatiquement Assiduité (/25) + Fiabilité Caisse (/30) + Ventes (/25) + Note Manager (/20).',
  })
  shopLeaderboard(@Param('shopId') shopId: string, @Query('period') period?: string) {
    const p = period || new Date().toISOString().slice(0, 7);
    return this.performanceService.getShopLeaderboard(shopId, p);
  }

  @Post('performance/employees/:employeeId/rate')
  @Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
  @ApiParam({ name: 'employeeId' })
  @ApiBody({ type: RatePerformanceDto })
  @ApiOperation({ summary: 'Attribuer la note qualitative manager (/20) et recalculer le score /100' })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  rateEmployee(
    @Param('employeeId') employeeId: string,
    @Req() req: any,
    @Body() dto: RatePerformanceDto,
  ) {
    const userId = req?.user?.userId ?? req?.user?.id;
    return this.performanceService.rateEmployee(employeeId, userId, dto);
  }
}
