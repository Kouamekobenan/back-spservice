import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import * as os from 'os';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { ActivityTrackerService } from './activity-tracker.service.js';

export interface SystemAlert {
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  code: string;
  message: string;
  recommendation: string;
}

function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const parts: string[] = [];
  if (d > 0) parts.push(`${d}j`);
  if (h > 0 || d > 0) parts.push(`${h}h`);
  parts.push(`${m}m`);
  return parts.join(' ');
}

@Injectable()
export class SystemHealthService {
  private readonly logger = new Logger(SystemHealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tracker: ActivityTrackerService,
  ) {}

  private isSQLite(): boolean {
    return process.env.DATABASE_PROVIDER === 'sqlite';
  }

  // ── 1. Santé & Métriques PostgreSQL ─────────────────────────────────────

  async getDatabaseHealth() {
    const start = Date.now();
    let status: 'HEALTHY' | 'DEGRADED' | 'DOWN' = 'HEALTHY';
    let latencyMs = 0;

    try {
      await (this.prisma as any).$queryRaw`SELECT 1`;
      latencyMs = Date.now() - start;
      if (latencyMs > 300) status = 'DEGRADED';
    } catch (err: any) {
      this.logger.error('Ping base de données échoué', err);
      return {
        status: 'DOWN' as const,
        provider: this.isSQLite() ? 'sqlite' : 'postgresql',
        latencyMs: Date.now() - start,
        error: err?.message ?? 'Connexion impossible',
      };
    }

    const [shopsCount, usersCount, productsCount, salesCount, customersCount, quotesCount] =
      await Promise.all([
        this.prisma.shop.count({ where: { isActive: true } }),
        this.prisma.user.count({ where: { isActive: true } }),
        this.prisma.product.count({ where: { isActive: true } }),
        this.prisma.sale.count(),
        this.prisma.customer.count(),
        (this.prisma as any).quote ? (this.prisma as any).quote.count().catch(() => 0) : 0,
      ]);

    let sizeBytes: number | null = null;
    let sizeMb: number | null = null;
    let connections: {
      active: number;
      idle: number;
      total: number;
      maxConnections: number;
      usagePct: number;
    } | null = null;
    let cacheHitRatioPct: number | null = null;
    let topTables: Array<{ table: string; sizeMb: number; estimatedRows: number }> = [];
    let slowQueries: Array<{ pid: number; durationSec: number; state: string; query: string }> = [];

    if (!this.isSQLite()) {
      try {
        const [sizeRow, connRows, maxConnRow, cacheRow, tableRows, slowRows] = await Promise.all([
          (this.prisma as any).$queryRaw<Array<{ size: bigint }>>`
            SELECT pg_database_size(current_database()) AS size
          `,
          (this.prisma as any).$queryRaw<Array<{ state: string | null; cnt: bigint }>>`
            SELECT state, COUNT(*) AS cnt
            FROM pg_stat_activity
            WHERE datname = current_database()
            GROUP BY state
          `,
          (this.prisma as any).$queryRaw<Array<{ max_connections: string }>>`
            SHOW max_connections
          `,
          (this.prisma as any).$queryRaw<Array<{ ratio: number | null }>>`
            SELECT CASE
              WHEN (blks_hit + blks_read) = 0 THEN 100
              ELSE ROUND((blks_hit::numeric * 100) / (blks_hit + blks_read), 2)::float
            END AS ratio
            FROM pg_stat_database
            WHERE datname = current_database()
          `,
          (this.prisma as any).$queryRaw<Array<{ relname: string; total_bytes: bigint; rows: bigint }>>`
            SELECT
              s.relname,
              pg_total_relation_size(s.relid) AS total_bytes,
              COALESCE(s.n_live_tup, 0) AS rows
            FROM pg_stat_user_tables s
            ORDER BY pg_total_relation_size(s.relid) DESC
            LIMIT 10
          `,
          (this.prisma as any).$queryRaw<
            Array<{ pid: number; duration_sec: number; state: string; query: string }>
          >`
            SELECT
              pid,
              EXTRACT(EPOCH FROM (now() - query_start))::int AS duration_sec,
              state,
              LEFT(query, 180) AS query
            FROM pg_stat_activity
            WHERE datname = current_database()
              AND state = 'active'
              AND pid <> pg_backend_pid()
              AND now() - query_start > interval '3 seconds'
            ORDER BY duration_sec DESC
            LIMIT 10
          `,
        ]);

        sizeBytes = Number(sizeRow[0]?.size ?? 0);
        sizeMb = Math.round((sizeBytes / (1024 * 1024)) * 100) / 100;

        let active = 0;
        let idle = 0;
        let total = 0;
        for (const r of connRows) {
          const c = Number(r.cnt);
          total += c;
          if (r.state === 'active') active += c;
          else if (r.state === 'idle') idle += c;
        }
        const maxConnections = Number(maxConnRow[0]?.max_connections ?? 100);
        connections = {
          active,
          idle,
          total,
          maxConnections,
          usagePct: maxConnections > 0 ? Math.round((total / maxConnections) * 1000) / 10 : 0,
        };

        cacheHitRatioPct = cacheRow[0]?.ratio != null ? Number(cacheRow[0].ratio) : null;

        topTables = tableRows.map((t: any) => ({
          table: t.relname,
          sizeMb: Math.round((Number(t.total_bytes) / (1024 * 1024)) * 100) / 100,
          estimatedRows: Number(t.rows),
        }));

        slowQueries = slowRows.map((q: any) => ({
          pid: Number(q.pid),
          durationSec: Number(q.duration_sec),
          state: q.state,
          query: q.query,
        }));
      } catch (err: any) {
        this.logger.warn(`Impossible de lire les stats pg_stat_* : ${err?.message ?? err}`);
      }
    }

    return {
      status,
      provider: this.isSQLite() ? 'sqlite' : 'postgresql',
      latencyMs,
      sizeBytes,
      sizeMb,
      connections,
      cacheHitRatioPct,
      topTables,
      slowQueries,
      counts: {
        activeShops: shopsCount,
        activeUsers: usersCount,
        activeProducts: productsCount,
        sales: salesCount,
        customers: customersCount,
        quotes: quotesCount,
      },
    };
  }

  // ── 2. Utilisateurs Connectés en Temps Réel ─────────────────────────────

  async getOnlineUsers() {
    const now = Date.now();
    const FIVE_MIN = 5 * 60 * 1000;
    const THIRTY_MIN = 30 * 60 * 1000;

    const trackedList = this.tracker.getAllTrackedUsers();
    const trackedMap = new Map(trackedList.map((t) => [t.userId, t]));

    const [openSessions, recentlyLoggedUsers] = await Promise.all([
      this.prisma.cashSession.findMany({
        where: { closedAt: null },
        select: {
          id: true,
          userId: true,
          shopId: true,
          openedAt: true,
          shop: { select: { name: true } },
        },
      }),
      this.prisma.user.findMany({
        where: {
          isActive: true,
          OR: [
            { id: { in: trackedList.map((t) => t.userId) } },
            { lastLoginAt: { gte: new Date(now - THIRTY_MIN) } },
            { refreshToken: { not: null } },
          ],
        },
        select: {
          id: true,
          username: true,
          name: true,
          role: true,
          phone: true,
          email: true,
          lastLoginAt: true,
          refreshToken: true,
          shopAccesses: {
            select: { shopId: true, shop: { select: { name: true } } },
          },
        },
      }),
    ]);

    type OpenSessionRow = (typeof openSessions)[0];
    const openSessionByUser = new Map<string, OpenSessionRow>(
      openSessions.map((s) => [s.userId, s]),
    );

    const users = recentlyLoggedUsers
      .map((u) => {
        const activity = trackedMap.get(u.id);
        const openSession = openSessionByUser.get(u.id);
        const lastActivityTime =
          activity?.lastSeenAt.getTime() ?? u.lastLoginAt?.getTime() ?? 0;
        const idleMs = lastActivityTime > 0 ? now - lastActivityTime : Number.MAX_SAFE_INTEGER;

        let presence: 'ONLINE' | 'IDLE' | 'OFFLINE' = 'OFFLINE';
        if (activity && idleMs <= FIVE_MIN) {
          presence = 'ONLINE';
        } else if (idleMs <= THIRTY_MIN || openSession) {
          presence = 'IDLE';
        }

        const primaryShopName =
          openSession?.shop?.name ??
          u.shopAccesses.find((a) => a.shopId === activity?.shopId)?.shop?.name ??
          u.shopAccesses[0]?.shop?.name ??
          null;

        return {
          userId: u.id,
          name: u.name,
          username: u.username,
          role: u.role,
          phone: u.phone,
          email: u.email,
          presence,
          hasActiveRefreshToken: Boolean(u.refreshToken),
          hasOpenCashSession: Boolean(openSession),
          openCashSessionSince: openSession?.openedAt ?? null,
          shopName: primaryShopName,
          lastSeenAt: activity?.lastSeenAt ?? u.lastLoginAt ?? null,
          lastEndpoint: activity?.lastEndpoint ?? null,
          platform: activity?.platform ?? null,
          ip: activity?.ip ?? null,
        };
      })
      .sort((a, b) => {
        const order = { ONLINE: 0, IDLE: 1, OFFLINE: 2 };
        if (order[a.presence] !== order[b.presence]) return order[a.presence] - order[b.presence];
        const ta = a.lastSeenAt ? new Date(a.lastSeenAt).getTime() : 0;
        const tb = b.lastSeenAt ? new Date(b.lastSeenAt).getTime() : 0;
        return tb - ta;
      });

    return {
      onlineCount: users.filter((u) => u.presence === 'ONLINE').length,
      idleCount: users.filter((u) => u.presence === 'IDLE').length,
      openCashSessionsCount: openSessions.length,
      totalActiveSessions: users.filter((u) => u.hasActiveRefreshToken).length,
      users,
    };
  }

  // ── 3. Ressources Serveur API (Node.js / Render) ────────────────────────

  getServerResources() {
    const mem = process.memoryUsage();
    const uptimeSeconds = Math.round(process.uptime());
    const toMb = (b: number) => Math.round((b / (1024 * 1024)) * 10) / 10;

    return {
      uptimeSeconds,
      uptimeFormatted: formatUptime(uptimeSeconds),
      nodeVersion: process.version,
      platform: process.platform,
      environment: process.env.NODE_ENV ?? 'development',
      cpuCores: os.cpus().length,
      memory: {
        rssMb: toMb(mem.rss),
        heapUsedMb: toMb(mem.heapUsed),
        heapTotalMb: toMb(mem.heapTotal),
        externalMb: toMb(mem.external),
      },
      http: this.tracker.getHttpMetricsLastHour(),
      services: {
        mailTransport: process.env.BREVO_API_KEY?.trim() ? 'BREVO_HTTP_API_443' : 'SMTP_NODEMAILER',
        mailConfigured: Boolean(process.env.BREVO_API_KEY?.trim() || process.env.MAIL_HOST?.trim()),
      },
    };
  }

  // ── 4. Flux Critiques (SyncQueue, Caisses oubliées, Rapports) ───────────

  async getOperationalHealth() {
    const sixteenHoursAgo = new Date(Date.now() - 16 * 60 * 60 * 1000);

    const [pendingSync, errorSync, conflictSync, syncedSync, oldestPending, staleSessions, lastReport] =
      await Promise.all([
        this.prisma.syncQueue.count({ where: { syncStatus: 'PENDING' } }),
        this.prisma.syncQueue.count({ where: { syncStatus: 'ERROR' } }),
        this.prisma.syncQueue.count({ where: { syncStatus: 'CONFLICT' } }),
        this.prisma.syncQueue.count({ where: { syncStatus: 'SYNCED' } }),
        this.prisma.syncQueue.findFirst({
          where: { syncStatus: { in: ['PENDING', 'ERROR'] } },
          orderBy: { createdAt: 'asc' },
          select: { id: true, entityType: true, syncStatus: true, createdAt: true, lastError: true },
        }),
        this.prisma.cashSession.findMany({
          where: { closedAt: null, openedAt: { lt: sixteenHoursAgo } },
          select: {
            id: true,
            openedAt: true,
            shop: { select: { name: true } },
            user: { select: { name: true } },
          },
          orderBy: { openedAt: 'asc' },
        }),
        this.prisma.reportSubscription.findFirst({
          where: { lastSentAt: { not: null } },
          orderBy: { lastSentAt: 'desc' },
          select: { reportType: true, lastSentAt: true, email: true },
        }),
      ]);

    const oldestAgeMinutes = oldestPending
      ? Math.round((Date.now() - oldestPending.createdAt.getTime()) / 60000)
      : 0;

    return {
      syncQueue: {
        pending: pendingSync,
        error: errorSync,
        conflict: conflictSync,
        synced: syncedSync,
        oldestPendingAgeMinutes: oldestAgeMinutes,
        oldestItem: oldestPending,
      },
      staleCashSessions: staleSessions.map((s) => ({
        sessionId: s.id,
        shopName: s.shop.name,
        cashierName: s.user.name,
        openedAt: s.openedAt,
        openHours: Math.round((Date.now() - s.openedAt.getTime()) / 3600000),
      })),
      lastAutoReport: lastReport,
    };
  }

  // ── 5. Vue Globale + Score /100 + Alertes automatiques ──────────────────

  async getOverview() {
    const [database, onlineUsers, operational] = await Promise.all([
      this.getDatabaseHealth(),
      this.getOnlineUsers(),
      this.getOperationalHealth(),
    ]);
    const server = this.getServerResources();

    const alerts: SystemAlert[] = [];
    let score = 100;

    if (database.status === 'DOWN') {
      score -= 60;
      alerts.push({
        severity: 'CRITICAL',
        code: 'DB_DOWN',
        message: 'La base de données ne répond pas.',
        recommendation: 'Vérifiez l’état de PostgreSQL sur Render et DATABASE_URL.',
      });
    } else if (database.status === 'DEGRADED') {
      score -= 15;
      alerts.push({
        severity: 'WARNING',
        code: 'DB_SLOW',
        message: `Latence base de données élevée (${database.latencyMs} ms).`,
        recommendation: 'Vérifiez les requêtes lentes et les connexions actives.',
      });
    }

    if (database.connections && database.connections.usagePct >= 80) {
      score -= 20;
      alerts.push({
        severity: 'CRITICAL',
        code: 'DB_CONNECTIONS_HIGH',
        message: `Pool de connexions PostgreSQL à ${database.connections.usagePct}% (${database.connections.total}/${database.connections.maxConnections}).`,
        recommendation: 'Réduisez le nombre d’instances ou utilisez un connection pooler.',
      });
    }

    if (server.memory.rssMb >= 420) {
      score -= 15;
      alerts.push({
        severity: 'WARNING',
        code: 'RAM_HIGH',
        message: `Mémoire serveur élevée (${server.memory.rssMb} Mo RSS).`,
        recommendation: 'Attention au plafond 512 Mo sur Render (notamment lors des générations PDF Puppeteer).',
      });
    }

    if (operational.syncQueue.error > 0 || operational.syncQueue.conflict > 0) {
      score -= Math.min(20, (operational.syncQueue.error + operational.syncQueue.conflict) * 4);
      alerts.push({
        severity: 'WARNING',
        code: 'SYNC_QUEUE_ERRORS',
        message: `${operational.syncQueue.error} erreur(s) et ${operational.syncQueue.conflict} conflit(s) dans la SyncQueue.`,
        recommendation: 'Utilisez le bouton « Relancer la synchronisation » ou vérifiez les conflits.',
      });
    }

    if (operational.staleCashSessions.length > 0) {
      score -= 5;
      alerts.push({
        severity: 'INFO',
        code: 'STALE_CASH_SESSIONS',
        message: `${operational.staleCashSessions.length} session(s) de caisse ouverte(s) depuis plus de 16h.`,
        recommendation: 'Vérifiez si les caissiers concernés ont oublié de clôturer leur caisse.',
      });
    }

    if (server.http.errorRatePct >= 5 && server.http.totalRequests >= 10) {
      score -= 15;
      alerts.push({
        severity: 'WARNING',
        code: 'HTTP_5XX_RATE',
        message: `Taux d’erreurs serveur 5xx à ${server.http.errorRatePct}% sur la dernière heure (${server.http.errors5xx} erreurs).`,
        recommendation: 'Consultez les logs Render pour identifier l’endpoint en erreur.',
      });
    }

    score = Math.max(0, Math.min(100, score));
    const overallStatus = score >= 80 ? 'HEALTHY' : score >= 50 ? 'WARNING' : 'CRITICAL';

    return {
      timestamp: new Date().toISOString(),
      overallStatus,
      healthScore: score,
      alerts,
      database,
      onlineUsers: {
        onlineCount: onlineUsers.onlineCount,
        idleCount: onlineUsers.idleCount,
        openCashSessionsCount: onlineUsers.openCashSessionsCount,
        totalActiveSessions: onlineUsers.totalActiveSessions,
      },
      server,
      operational,
    };
  }

  // ── 6. Actions de Maintenance Super Admin ───────────────────────────────

  async forceLogout(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, username: true },
    });
    if (!user) throw new NotFoundException(`Utilisateur "${userId}" introuvable.`);

    await this.prisma.user.update({
      where: { id: userId },
      data: { refreshToken: null },
    });
    this.tracker.removeUser(userId);

    return {
      userId: user.id,
      message: `Session révoquée pour ${user.name || user.username}.`,
    };
  }

  async runMaintenanceCleanup() {
    const thresholdSync = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const thresholdChangeLog = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    const thresholdAudit = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const [deletedSync, deletedChanges, deletedAudits] = await Promise.all([
      this.prisma.syncQueue.deleteMany({
        where: { syncStatus: 'SYNCED', syncedAt: { lt: thresholdSync } },
      }),
      this.prisma.changeLog.deleteMany({
        where: { changedAt: { lt: thresholdChangeLog } },
      }),
      this.prisma.auditLog.deleteMany({
        where: { createdAt: { lt: thresholdAudit } },
      }),
    ]);

    return {
      message: 'Nettoyage de maintenance exécuté avec succès.',
      deleted: {
        syncQueueSyncedOlderThan7d: deletedSync.count,
        changeLogOlderThan14d: deletedChanges.count,
        auditLogOlderThan30d: deletedAudits.count,
      },
    };
  }

  async retryFailedSyncItems() {
    const updated = await this.prisma.syncQueue.updateMany({
      where: { syncStatus: 'ERROR', retryCount: { lt: 5 } },
      data: { syncStatus: 'PENDING', lastError: null },
    });

    return {
      message: `${updated.count} item(s) en erreur remis en file d'attente (PENDING).`,
      resetToPending: updated.count,
    };
  }
}
