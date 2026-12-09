import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { MailService } from '../../mail/mail.service.js';
import { SystemAlert, SystemHealthService } from './system-health.service.js';

@Injectable()
export class HealthAlertService {
  private readonly logger = new Logger(HealthAlertService.name);
  private lastAlertSentAt: number | null = null;
  private lastAlertSignature = '';

  constructor(
    private readonly prisma: PrismaService,
    private readonly healthService: SystemHealthService,
    private readonly mailService: MailService,
  ) {}

  /**
   * Cron proactif toutes les 6 heures :
   * Vérifie la santé système et les seuils FinOps (taille PostgreSQL, RAM, connexions, SyncQueue)
   * et alerte les Super Admins par email Brevo en cas de dérive (WARNING / CRITICAL).
   */
  @Cron('0 */6 * * *')
  async handleProactiveHealthCheckCron() {
    if (process.env.ENABLE_PROACTIVE_HEALTH_ALERTS === 'false') return;
    try {
      await this.checkAndNotify(false);
    } catch (err: any) {
      this.logger.error(`Échec du contrôle proactif santé système : ${err?.message ?? err}`);
    }
  }

  private async resolveSuperAdminEmails(): Promise<string[]> {
    const envList = (process.env.SUPER_ADMIN_ALERT_EMAILS ?? '')
      .split(',')
      .map((e) => e.trim())
      .filter(Boolean);
    if (envList.length > 0) return Array.from(new Set(envList));

    const admins = await this.prisma.user.findMany({
      where: {
        role: 'SUPER_ADMIN',
        isActive: true,
        email: { not: null },
      },
      select: { email: true },
    });

    return Array.from(
      new Set(
        admins
          .map((a) => a.email?.trim())
          .filter((e): e is string => Boolean(e)),
      ),
    );
  }

  async checkAndNotify(force = false) {
    const overview = await this.healthService.getOverview();
    const dbThresholdMb = Number(process.env.DB_SIZE_ALERT_MB ?? 750);
    const alerts: SystemAlert[] = [...overview.alerts];

    const dbSizeMb =
      'sizeMb' in overview.database && typeof overview.database.sizeMb === 'number'
        ? overview.database.sizeMb
        : null;

    if (dbSizeMb !== null && dbSizeMb >= dbThresholdMb) {
      alerts.push({
        severity: dbSizeMb >= dbThresholdMb * 1.2 ? 'CRITICAL' : 'WARNING',
        code: 'FINOPS_DB_SIZE_HIGH',
        message: `La base PostgreSQL atteint ${dbSizeMb} Mo (seuil d'alerte : ${dbThresholdMb} Mo).`,
        recommendation:
          'Lancez un archivage Cold Data (.jsonl.gz) + purge via /system-health/finops/archive ou vérifiez le plan disque Render.',
      });
    }

    const cacheRatio =
      'cacheHitRatioPct' in overview.database &&
      typeof overview.database.cacheHitRatioPct === 'number'
        ? overview.database.cacheHitRatioPct
        : null;

    if (cacheRatio !== null && cacheRatio < 90) {
      alerts.push({
        severity: 'WARNING',
        code: 'DB_CACHE_HIT_LOW',
        message: `Taux de cache PostgreSQL faible (${cacheRatio}% < 90%).`,
        recommendation:
          'Vérifiez les index manquants et utilisez les résumés mensuels pré-agrégés (monthly_shop_summaries).',
      });
    }

    const actionable = alerts.filter(
      (a) => a.severity === 'CRITICAL' || a.severity === 'WARNING',
    );

    if (actionable.length === 0 && !force) {
      return {
        notified: false,
        reason: 'Aucune alerte WARNING/CRITICAL détectée.',
        healthScore: overview.healthScore,
        overallStatus: overview.overallStatus,
        alertsCount: 0,
      };
    }

    const signature = actionable.map((a) => `${a.severity}:${a.code}`).sort().join('|');
    const cooldownMs = 6 * 60 * 60 * 1000;
    const now = Date.now();

    if (
      !force &&
      this.lastAlertSentAt &&
      now - this.lastAlertSentAt < cooldownMs &&
      this.lastAlertSignature === signature
    ) {
      return {
        notified: false,
        reason: 'Cooldown actif (alerte identique déjà envoyée il y a moins de 6h).',
        healthScore: overview.healthScore,
        overallStatus: overview.overallStatus,
        alertsCount: actionable.length,
      };
    }

    const recipients = await this.resolveSuperAdminEmails();
    if (recipients.length === 0) {
      this.logger.warn(
        'Alerte santé système déclenchée mais aucun email SUPER_ADMIN configuré.',
      );
      return {
        notified: false,
        reason: 'Aucun destinataire SUPER_ADMIN avec adresse email valide.',
        healthScore: overview.healthScore,
        overallStatus: overview.overallStatus,
        alertsCount: actionable.length,
      };
    }

    const alertsToSend =
      actionable.length > 0
        ? actionable
        : [
            {
              severity: 'INFO',
              code: 'MANUAL_HEALTH_CHECK',
              message: 'Vérification manuelle déclenchée : tous les indicateurs sont au vert.',
              recommendation: 'Aucune action requise.',
            },
          ];

    const checkedAt = new Date().toLocaleString('fr-FR', { timeZone: 'Africa/Abidjan' });
    const sentTo: string[] = [];

    for (const email of recipients) {
      try {
        await this.mailService.sendSystemHealthAlert({
          to: email,
          overallStatus: overview.overallStatus,
          healthScore: overview.healthScore,
          environment: overview.server.environment,
          dbSizeMb: dbSizeMb !== null ? String(dbSizeMb) : 'N/A',
          ramRssMb: overview.server.memory.rssMb,
          alerts: alertsToSend,
          checkedAt,
        });
        sentTo.push(email);
      } catch (err: any) {
        this.logger.error(`Échec envoi alerte santé à ${email}: ${err?.message ?? err}`);
      }
    }

    if (sentTo.length > 0) {
      this.lastAlertSentAt = now;
      this.lastAlertSignature = signature;
    }

    return {
      notified: sentTo.length > 0,
      sentTo,
      healthScore: overview.healthScore,
      overallStatus: overview.overallStatus,
      alertsCount: alertsToSend.length,
    };
  }
}
