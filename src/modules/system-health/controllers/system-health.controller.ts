import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../auth/guards/role.guard.js';
import { Roles } from '../../auth/decorators/roles.decorators.js';
import { SystemHealthService } from '../services/system-health.service.js';
import { MonthlySummaryService } from '../services/monthly-summary.service.js';
import { ColdArchiveService } from '../services/cold-archive.service.js';
import { HealthAlertService } from '../services/health-alert.service.js';
import { DataQualityService } from '../services/data-quality.service.js';
import { AccountingPeriodService } from '../services/accounting-period.service.js';

@ApiTags('Super Admin — Santé Système, FinOps & Utilisateurs Connectés')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('system-health')
export class SystemHealthController {
  constructor(
    private readonly healthService: SystemHealthService,
    private readonly monthlySummaryService: MonthlySummaryService,
    private readonly coldArchiveService: ColdArchiveService,
    private readonly healthAlertService: HealthAlertService,
    private readonly dataQualityService: DataQualityService,
    private readonly accountingPeriodService: AccountingPeriodService,
  ) {}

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

  // ── FinOps : Pré-agrégation mensuelle (MonthlyShopSummary) ───────────────

  @Get('finops/monthly-summaries')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiQuery({ name: 'shopId', required: false })
  @ApiQuery({ name: 'fromPeriod', required: false, example: '2026-01' })
  @ApiQuery({ name: 'toPeriod', required: false, example: '2026-12' })
  @ApiQuery({ name: 'limit', required: false, example: 36 })
  @ApiOperation({
    summary: 'Lire les résumés mensuels pré-agrégés par boutique (lecture instantanée sans scanner les ventes)',
  })
  listMonthlySummaries(
    @Query('shopId') shopId?: string,
    @Query('fromPeriod') fromPeriod?: string,
    @Query('toPeriod') toPeriod?: string,
    @Query('limit') limit?: string,
  ) {
    return this.monthlySummaryService.listSummaries({
      shopId: shopId?.trim() || undefined,
      fromPeriod: fromPeriod?.trim() || undefined,
      toPeriod: toPeriod?.trim() || undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Post('finops/monthly-summaries/compute')
  @Roles('SUPER_ADMIN')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Calculer / recalculer la pré-agrégation mensuelle pour une période (YYYY-MM)',
  })
  computeMonthlySummary(@Body() body?: { period?: string; shopId?: string }) {
    if (body?.shopId && body?.period) {
      return this.monthlySummaryService.computeForShopAndPeriod(body.shopId, body.period);
    }
    return this.monthlySummaryService.computeAllShopsForPeriod(body?.period);
  }

  @Post('finops/monthly-summaries/backfill')
  @Roles('SUPER_ADMIN')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Pré-agréger automatiquement les N derniers mois (par défaut 6 mois)',
  })
  backfillMonthlySummaries(@Body() body?: { monthsBack?: number; shopId?: string }) {
    return this.monthlySummaryService.backfillMonths(body?.monthsBack ?? 6, body?.shopId);
  }

  // ── FinOps : Archivage Cold Data (.jsonl.gz) avant purge ─────────────────

  @Get('finops/archives')
  @Roles('SUPER_ADMIN')
  @ApiOperation({
    summary: 'Lister les archives Cold Data (.jsonl.gz) disponibles',
  })
  listColdArchives() {
    return this.coldArchiveService.listArchives();
  }

  @Post('finops/archive')
  @Roles('SUPER_ADMIN')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Archiver en .jsonl.gz (vérifié SHA-256) puis purger les anciens logs (audit_logs, change_log, sync_queue)',
  })
  runColdArchive(
    @Body()
    body?: {
      auditDays?: number;
      changeLogDays?: number;
      syncDays?: number;
      dryRun?: boolean;
      batchLimit?: number;
    },
  ) {
    return this.coldArchiveService.archiveAndPurge(body);
  }

  @Get('finops/archives/:filename/download')
  @Roles('SUPER_ADMIN')
  @ApiParam({ name: 'filename', example: 'audit_logs_2026-12-09T10-00-00-000Z_500rows.jsonl.gz' })
  @ApiOperation({ summary: 'Télécharger un fichier d’archive Cold Data (.jsonl.gz)' })
  async downloadColdArchive(@Param('filename') filename: string, @Res() res: Response) {
    const fullPath = await this.coldArchiveService.resolveArchivePath(filename);
    return res.download(fullPath, filename);
  }

  // ── Alertes proactives Super Admin (Brevo) ───────────────────────────────

  @Post('alerts/check-now')
  @Roles('SUPER_ADMIN')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Déclencher immédiatement le contrôle de santé & FinOps et envoyer l’alerte Brevo aux Super Admins',
  })
  triggerHealthAlertCheck(@Body() body?: { force?: boolean }) {
    return this.healthAlertService.checkAndNotify(Boolean(body?.force));
  }

  // ── Audit Qualité de Données ─────────────────────────────────────────────

  @Get('data-quality')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiQuery({ name: 'shopId', required: false })
  @ApiOperation({
    summary:
      'Auditer l’intégrité des données (stocks négatifs, marges négatives, écarts dettes clients, ventes vides, doublons téléphones, caisses > 24h)',
  })
  runDataQualityAudit(@Query('shopId') shopId?: string) {
    return this.dataQualityService.runAudit(shopId?.trim() || undefined);
  }

  // ── Clôture Comptable Mensuelle & Export Archive Excel ───────────────────

  @Get('accounting/locks')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiQuery({ name: 'shopId', required: false })
  @ApiQuery({ name: 'period', required: false, example: '2026-11' })
  @ApiOperation({ summary: 'Lister les périodes comptables clôturées (verrouillées)' })
  listAccountingLocks(@Query('shopId') shopId?: string, @Query('period') period?: string) {
    return this.accountingPeriodService.listLocks(
      shopId?.trim() || undefined,
      period?.trim() || undefined,
    );
  }

  @Post('accounting/locks')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Clôturer une période comptable mensuelle (recalcule le résumé, génère le hash SHA-256 et interdit toute modification rétroactive)',
  })
  lockAccountingPeriod(
    @Body() body: { shopId: string; period: string; notes?: string },
    @Req() req: any,
  ) {
    return this.accountingPeriodService.lockPeriod({
      shopId: body.shopId,
      period: body.period,
      lockedById: req.user?.userId ?? 'unknown',
      notes: body.notes,
    });
  }

  @Delete('accounting/locks/:shopId/:period')
  @Roles('SUPER_ADMIN')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'shopId' })
  @ApiParam({ name: 'period', example: '2026-11' })
  @ApiOperation({
    summary: 'Réouvrir exceptionnellement une période comptable clôturée (SUPER_ADMIN uniquement)',
  })
  unlockAccountingPeriod(
    @Param('shopId') shopId: string,
    @Param('period') period: string,
    @Req() req: any,
  ) {
    return this.accountingPeriodService.unlockPeriod(
      shopId,
      period,
      req.user?.userId ?? 'unknown',
    );
  }

  @Get('accounting/export')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiQuery({ name: 'shopId', required: true })
  @ApiQuery({ name: 'period', required: true, example: '2026-11' })
  @ApiOperation({
    summary:
      'Télécharger l’archive comptable mensuelle Excel (.xlsx : Synthèse + SHA-256, Ventes, Dépenses, Encaissements Crédits)',
  })
  async exportMonthlyAccountingArchive(
    @Query('shopId') shopId: string,
    @Query('period') period: string,
    @Res() res: Response,
  ) {
    const { buffer, filename } = await this.accountingPeriodService.exportMonthlyArchiveExcel(
      shopId,
      period,
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(buffer);
  }
}
