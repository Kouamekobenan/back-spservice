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
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../auth/guards/role.guard.js';
import { ShopAccessGuard } from '../../auth/guards/shop-access.guard.js';
import { Roles } from '../../auth/decorators/roles.decorators.js';
import { AttendanceService } from '../services/attendance.service.js';
import {
  FilterAttendanceDto,
  RegularizeAttendanceDto,
  ScanAttendanceDto,
  UpdateShopAttendanceConfigDto,
} from '../dtos/attendance.dto.js';

@ApiTags('RH — Pointage QR Code & Géofencing')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard, ShopAccessGuard)
@Controller('hr')
export class AttendanceController {
  constructor(private readonly attendanceService: AttendanceService) {}

  // ── Configuration boutique & QR Codes ───────────────────────────────────

  @Patch('shops/:shopId/attendance-config')
  @Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
  @ApiParam({ name: 'shopId' })
  @ApiBody({ type: UpdateShopAttendanceConfigDto })
  @ApiOperation({
    summary: 'Configurer le GPS, rayon autorisé et mode QR (STATIC_GPS | DYNAMIC_QR | BOTH) d’une boutique',
  })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  updateShopConfig(
    @Param('shopId') shopId: string,
    @Body() dto: UpdateShopAttendanceConfigDto,
  ) {
    return this.attendanceService.updateShopConfig(shopId, dto);
  }

  @Get('shops/:shopId/qr/static')
  @Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
  @ApiParam({ name: 'shopId' })
  @ApiOperation({
    summary: 'Récupérer le QR code statique imprimable d’une boutique (sécurisé par Géofencing GPS)',
  })
  getStaticQr(@Param('shopId') shopId: string) {
    return this.attendanceService.getStaticQr(shopId);
  }

  @Get('shops/:shopId/qr/dynamic')
  @Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER', 'CASHIER')
  @ApiParam({ name: 'shopId' })
  @ApiOperation({
    summary: 'Générer un QR code dynamique rotatif (valable 30s) à afficher sur l’écran de caisse',
  })
  getDynamicQr(@Param('shopId') shopId: string) {
    return this.attendanceService.getDynamicQr(shopId);
  }

  // ── Pointage Employé ────────────────────────────────────────────────────

  @Post('attendance/scan')
  @HttpCode(HttpStatus.OK)
  @ApiBody({ type: ScanAttendanceDto })
  @ApiOperation({
    summary: 'Pointer (Entrée / Sortie / Pause) en scannant le QR code du magasin',
    description:
      'Supporte le QR code statique imprimé (avec contrôle GPS Haversine obligatoire) et le QR code dynamique 30s. ' +
      'Détecte automatiquement retards, heures supplémentaires et anomalies (téléphone partagé / buddy-punching).',
  })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  scan(@Req() req: any, @Body() dto: ScanAttendanceDto) {
    const userId = req?.user?.userId ?? req?.user?.id;
    return this.attendanceService.scan(userId, dto);
  }

  @Get('attendance/me')
  @ApiOperation({ summary: 'Consulter mon historique de pointages et mon résumé (retards, heures travaillées)' })
  getMyAttendance(@Req() req: any, @Query() filters: FilterAttendanceDto) {
    const userId = req?.user?.userId ?? req?.user?.id;
    return this.attendanceService.getMyAttendance(userId, filters);
  }

  @Get('attendance/shop/:shopId')
  @Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
  @ApiParam({ name: 'shopId' })
  @ApiOperation({ summary: 'Feuille de présence journalière / périodique d’une boutique (+ filtre anomalies)' })
  getShopAttendance(@Param('shopId') shopId: string, @Query() filters: FilterAttendanceDto) {
    return this.attendanceService.getShopAttendance(shopId, filters);
  }

  @Patch('attendance/:id/regularize')
  @Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
  @ApiParam({ name: 'id' })
  @ApiBody({ type: RegularizeAttendanceDto })
  @ApiOperation({ summary: 'Régulariser / valider un pointage suspect ou un oubli de sortie' })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  regularize(@Param('id') id: string, @Req() req: any, @Body() dto: RegularizeAttendanceDto) {
    const managerUserId = req?.user?.userId ?? req?.user?.id;
    return this.attendanceService.regularize(id, managerUserId, dto);
  }
}
