import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as zlib from 'zlib';
import * as crypto from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service.js';

export interface ArchiveTableResult {
  table: string;
  matchedRows: number;
  archivedRows: number;
  deletedRows: number;
  archiveFile: string | null;
  compressedBytes: number;
  sha256: string | null;
}

@Injectable()
export class ColdArchiveService {
  private readonly logger = new Logger(ColdArchiveService.name);
  private readonly archiveDir: string;

  constructor(private readonly prisma: PrismaService) {
    this.archiveDir =
      process.env.COLD_ARCHIVE_DIR?.trim() ||
      path.join(process.cwd(), 'archives', 'cold-data');
  }

  /**
   * Cron hebdomadaire (chaque dimanche à 03h00) :
   * Archive en .jsonl.gz puis purge en toute sécurité les logs froids
   * pour maintenir la taille PostgreSQL basse et maîtriser les coûts Render.
   */
  @Cron('0 3 * * 0')
  async handleWeeklyArchiveCron() {
    if (process.env.ENABLE_AUTO_COLD_ARCHIVE === 'false') return;
    this.logger.log('🧊 [FinOps] Archivage Cold Data hebdomadaire démarré...');
    try {
      const res = await this.archiveAndPurge({
        auditDays: 90,
        changeLogDays: 30,
        syncDays: 14,
        dryRun: false,
      });
      this.logger.log(
        `✅ [FinOps] Archivage Cold Data terminé : ${res.totalArchivedRows} lignes archivées, ${res.totalDeletedRows} purgées.`,
      );
    } catch (err: any) {
      this.logger.error(`❌ [FinOps] Échec archivage Cold Data : ${err?.message ?? err}`);
    }
  }

  private async ensureDir() {
    await fs.mkdir(this.archiveDir, { recursive: true });
  }

  private async writeCompressedJsonl(
    table: string,
    rows: any[],
  ): Promise<{ filename: string; compressedBytes: number; sha256: string }> {
    await this.ensureDir();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `${table}_${stamp}_${rows.length}rows.jsonl.gz`;
    const fullPath = path.join(this.archiveDir, filename);

    const jsonl = rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
    const gzBuffer = zlib.gzipSync(Buffer.from(jsonl, 'utf8'), { level: 9 });
    const sha256 = crypto.createHash('sha256').update(gzBuffer).digest('hex');

    await fs.writeFile(fullPath, gzBuffer);

    // Double vérification avant toute suppression en base
    const stat = await fs.stat(fullPath);
    if (!stat.isFile() || stat.size !== gzBuffer.length || stat.size === 0) {
      throw new Error(`Vérification d'intégrité échouée pour l'archive ${filename}`);
    }

    return { filename, compressedBytes: stat.size, sha256 };
  }

  private async archiveTable(
    table: 'audit_logs' | 'change_log' | 'sync_queue',
    rows: any[],
    deleteByIds: (ids: string[]) => Promise<number>,
    dryRun: boolean,
  ): Promise<ArchiveTableResult> {
    if (rows.length === 0) {
      return {
        table,
        matchedRows: 0,
        archivedRows: 0,
        deletedRows: 0,
        archiveFile: null,
        compressedBytes: 0,
        sha256: null,
      };
    }

    if (dryRun) {
      return {
        table,
        matchedRows: rows.length,
        archivedRows: 0,
        deletedRows: 0,
        archiveFile: null,
        compressedBytes: 0,
        sha256: null,
      };
    }

    const { filename, compressedBytes, sha256 } = await this.writeCompressedJsonl(table, rows);

    // Suppression par lots de 1000 uniquement pour les IDs effectivement archivés
    const ids = rows.map((r) => r.id as string);
    let deletedRows = 0;
    const chunkSize = 1000;
    for (let i = 0; i < ids.length; i += chunkSize) {
      const chunk = ids.slice(i, i + chunkSize);
      deletedRows += await deleteByIds(chunk);
    }

    return {
      table,
      matchedRows: rows.length,
      archivedRows: rows.length,
      deletedRows,
      archiveFile: filename,
      compressedBytes,
      sha256,
    };
  }

  async archiveAndPurge(options?: {
    auditDays?: number;
    changeLogDays?: number;
    syncDays?: number;
    dryRun?: boolean;
    batchLimit?: number;
  }) {
    const auditDays = Math.max(7, options?.auditDays ?? 90);
    const changeLogDays = Math.max(7, options?.changeLogDays ?? 30);
    const syncDays = Math.max(3, options?.syncDays ?? 14);
    const dryRun = Boolean(options?.dryRun);
    const batchLimit = Math.min(20000, Math.max(100, options?.batchLimit ?? 10000));

    const now = Date.now();
    const auditBefore = new Date(now - auditDays * 86400_000);
    const changeBefore = new Date(now - changeLogDays * 86400_000);
    const syncBefore = new Date(now - syncDays * 86400_000);

    const [auditRows, changeRows, syncRows] = await Promise.all([
      this.prisma.auditLog.findMany({
        where: { createdAt: { lt: auditBefore } },
        orderBy: { createdAt: 'asc' },
        take: batchLimit,
      }),
      this.prisma.changeLog.findMany({
        where: { changedAt: { lt: changeBefore } },
        orderBy: { changedAt: 'asc' },
        take: batchLimit,
      }),
      this.prisma.syncQueue.findMany({
        where: { syncStatus: 'SYNCED', syncedAt: { lt: syncBefore } },
        orderBy: { syncedAt: 'asc' },
        take: batchLimit,
      }),
    ]);

    const results: ArchiveTableResult[] = [];

    results.push(
      await this.archiveTable(
        'audit_logs',
        auditRows,
        async (ids) =>
          (await this.prisma.auditLog.deleteMany({ where: { id: { in: ids } } })).count,
        dryRun,
      ),
    );

    results.push(
      await this.archiveTable(
        'change_log',
        changeRows,
        async (ids) =>
          (await this.prisma.changeLog.deleteMany({ where: { id: { in: ids } } })).count,
        dryRun,
      ),
    );

    results.push(
      await this.archiveTable(
        'sync_queue',
        syncRows,
        async (ids) =>
          (await this.prisma.syncQueue.deleteMany({ where: { id: { in: ids } } })).count,
        dryRun,
      ),
    );

    const totalMatchedRows = results.reduce((s, r) => s + r.matchedRows, 0);
    const totalArchivedRows = results.reduce((s, r) => s + r.archivedRows, 0);
    const totalDeletedRows = results.reduce((s, r) => s + r.deletedRows, 0);

    return {
      dryRun,
      archiveDir: this.archiveDir,
      thresholds: { auditDays, changeLogDays, syncDays },
      totalMatchedRows,
      totalArchivedRows,
      totalDeletedRows,
      tables: results,
    };
  }

  async listArchives() {
    await this.ensureDir();
    const entries = await fs.readdir(this.archiveDir);
    const files = await Promise.all(
      entries
        .filter((f) => f.endsWith('.jsonl.gz'))
        .map(async (filename) => {
          const stat = await fs.stat(path.join(this.archiveDir, filename));
          return {
            filename,
            sizeBytes: stat.size,
            sizeKb: Math.round((stat.size / 1024) * 100) / 100,
            createdAt: stat.birthtime ?? stat.mtime,
          };
        }),
    );

    files.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    const totalSizeKb =
      Math.round((files.reduce((s, f) => s + f.sizeBytes, 0) / 1024) * 100) / 100;

    return {
      archiveDir: this.archiveDir,
      count: files.length,
      totalSizeKb,
      files,
    };
  }

  async resolveArchivePath(filename: string): Promise<string> {
    if (!filename || path.basename(filename) !== filename || !filename.endsWith('.jsonl.gz')) {
      throw new BadRequestException('Nom de fichier d’archive invalide.');
    }
    const fullPath = path.join(this.archiveDir, filename);
    try {
      const stat = await fs.stat(fullPath);
      if (!stat.isFile()) throw new NotFoundException('Archive introuvable.');
      return fullPath;
    } catch {
      throw new NotFoundException(`Archive "${filename}" introuvable.`);
    }
  }
}
