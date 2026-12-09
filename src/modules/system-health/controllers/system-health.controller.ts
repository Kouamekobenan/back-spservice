import { Controller, Get, HttpCode, HttpStatus, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../auth/guards/role.guard.js';
import { Roles } from '../../auth/decorators/roles.decorators.js';
import { SystemHealthService } from '../services/system-health.service.js';

@ApiTags('Super Admin — Santé Système & Utilisateurs Connectés')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('system-health')
export class SystemHealthController {
  constructor(private readonly healthService: SystemHealthService) {}

  @Get('overview')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({
    summary: 'Tableau de bord complet de la santé système (Score /100, DB, RAM, utilisateurs en ligne, SyncQueue, alertes)',
  })
  getOverview() {
    return this.healthService.getOverview();
  }

  @Get('database')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({
    summary: 'Détail complet PostgreSQL (latence, espace disque, Top 10 tables, connexions actives, cache hit ratio, requêtes lentes)',
  })
  getDatabase() {
    return this.healthService.getDatabaseHealth();
  }

  @Get('online-users')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({
    summary: 'Liste en temps réel des utilisateurs connectés (ONLINE / IDLE / OFFLINE, boutique, IP, appareil, caisse ouverte)',
  })
  getOnlineUsers() {
    return this.healthService.getOnlineUsers();
  }

  @Post('users/:userId/force-logout')
  @Roles('SUPER_ADMIN')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'userId' })
  @ApiOperation({ summary: 'Forcer la déconnexion d’un utilisateur (révoque son refreshToken)' })
  forceLogout(@Param('userId') userId: string) {
    return this.healthService.forceLogout(userId);
  }

  @Post('maintenance/cleanup')
  @Roles('SUPER_ADMIN')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Lancer immédiatement le nettoyage des anciens logs (sync_queue > 7j, change_log > 14j, audit_logs > 30j)',
  })
  runCleanup() {
    return this.healthService.runMaintenanceCleanup();
  }

  @Post('maintenance/retry-sync')
  @Roles('SUPER_ADMIN')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remettre en file (PENDING) tous les items SyncQueue en erreur (< 5 tentatives)' })
  retrySync() {
    return this.healthService.retryFailedSyncItems();
  }
}
