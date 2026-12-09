import { Injectable } from '@nestjs/common';

export interface OnlineUserActivity {
  userId: string;
  role: string | null;
  lastSeenAt: Date;
  lastEndpoint: string;
  ip: string | null;
  userAgent: string | null;
  platform: 'Electron' | 'Mobile' | 'Web' | 'API';
  shopId: string | null;
}

interface HttpSample {
  timestamp: number;
  durationMs: number;
  is5xx: boolean;
}

function detectPlatform(ua?: string | null): 'Electron' | 'Mobile' | 'Web' | 'API' {
  if (!ua) return 'API';
  const lower = ua.toLowerCase();
  if (lower.includes('electron') || lower.includes('capacitor')) return 'Electron';
  if (lower.includes('android') || lower.includes('iphone') || lower.includes('ipad') || lower.includes('mobile')) {
    return 'Mobile';
  }
  if (lower.includes('mozilla') || lower.includes('chrome') || lower.includes('safari') || lower.includes('firefox')) {
    return 'Web';
  }
  return 'API';
}

@Injectable()
export class ActivityTrackerService {
  private readonly users = new Map<string, OnlineUserActivity>();
  private readonly httpSamples: HttpSample[] = [];
  private readonly MAX_SAMPLES = 2000;
  private readonly WINDOW_MS = 60 * 60 * 1000; // 1 heure glissante

  touchUser(params: {
    userId: string;
    role?: string | null;
    endpoint: string;
    ip?: string | null;
    userAgent?: string | null;
    shopId?: string | null;
  }): void {
    const existing = this.users.get(params.userId);
    this.users.set(params.userId, {
      userId: params.userId,
      role: params.role ?? existing?.role ?? null,
      lastSeenAt: new Date(),
      lastEndpoint: params.endpoint,
      ip: params.ip ?? existing?.ip ?? null,
      userAgent: params.userAgent ?? existing?.userAgent ?? null,
      platform: detectPlatform(params.userAgent ?? existing?.userAgent),
      shopId: params.shopId ?? existing?.shopId ?? null,
    });

    // Nettoyage léger si beaucoup d'entrées
    if (this.users.size > 500) {
      const cutoff = Date.now() - 24 * 60 * 60 * 1000;
      for (const [id, entry] of this.users.entries()) {
        if (entry.lastSeenAt.getTime() < cutoff) this.users.delete(id);
      }
    }
  }

  removeUser(userId: string): void {
    this.users.delete(userId);
  }

  getAllTrackedUsers(): OnlineUserActivity[] {
    return [...this.users.values()].sort(
      (a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime(),
    );
  }

  recordHttpRequest(durationMs: number, is5xx: boolean): void {
    const now = Date.now();
    this.httpSamples.push({ timestamp: now, durationMs, is5xx });
    if (this.httpSamples.length > this.MAX_SAMPLES) {
      this.httpSamples.splice(0, this.httpSamples.length - this.MAX_SAMPLES);
    }
  }

  getHttpMetricsLastHour() {
    const cutoff = Date.now() - this.WINDOW_MS;
    const recent = this.httpSamples.filter((s) => s.timestamp >= cutoff);
    const total = recent.length;
    const errors5xx = recent.filter((s) => s.is5xx).length;
    const avgLatencyMs =
      total > 0 ? Math.round(recent.reduce((sum, s) => sum + s.durationMs, 0) / total) : 0;
    const maxLatencyMs =
      total > 0 ? Math.round(recent.reduce((max, s) => Math.max(max, s.durationMs), 0)) : 0;

    return {
      windowMinutes: 60,
      totalRequests: total,
      errors5xx,
      errorRatePct: total > 0 ? Math.round((errors5xx / total) * 1000) / 10 : 0,
      avgLatencyMs,
      maxLatencyMs,
    };
  }
}
