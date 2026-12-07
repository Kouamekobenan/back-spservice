import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

export const DYNAMIC_QR_STEP_SECONDS = 30;

/**
 * Calcule la distance en mètres entre deux points GPS (formule de Haversine).
 */
export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000; // Rayon de la Terre en mètres
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function generateShopQrSecret(): string {
  return randomBytes(24).toString('hex');
}

function signHmac(secret: string, message: string): string {
  return createHmac('sha256', secret).update(message).digest('hex').slice(0, 24);
}

function safeCompareHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

/**
 * Génère le payload d'un QR Code STATIQUE imprimable (à combiner avec Géofencing GPS).
 * Format: SP-ATT-STATIC:<shopId>:<sig>
 */
export function buildStaticQrPayload(shopId: string, secret: string): string {
  const sig = signHmac(secret, `STATIC:${shopId}`);
  return `SP-ATT-STATIC:${shopId}:${sig}`;
}

/**
 * Génère un payload QR Code DYNAMIQUE rotatif (valable 30s, affiché sur l'écran de caisse).
 * Format: SP-ATT-DYN:<shopId>:<slot>:<sig>
 */
export function buildDynamicQrPayload(
  shopId: string,
  secret: string,
  nowMs = Date.now(),
): { qrPayload: string; expiresInSeconds: number; slot: number } {
  const slot = Math.floor(nowMs / 1000 / DYNAMIC_QR_STEP_SECONDS);
  const sig = signHmac(secret, `DYN:${shopId}:${slot}`);
  const elapsedInSlot = Math.floor((nowMs / 1000) % DYNAMIC_QR_STEP_SECONDS);
  const expiresInSeconds = Math.max(1, DYNAMIC_QR_STEP_SECONDS - elapsedInSlot);
  return {
    qrPayload: `SP-ATT-DYN:${shopId}:${slot}:${sig}`,
    expiresInSeconds,
    slot,
  };
}

export interface ParsedQrToken {
  type: 'STATIC' | 'DYNAMIC';
  shopId: string;
  slot?: number;
  signature: string;
}

export function parseQrPayload(raw: string): ParsedQrToken | null {
  const parts = (raw ?? '').trim().split(':');
  if (parts[0] === 'SP-ATT-STATIC' && parts.length === 3) {
    return { type: 'STATIC', shopId: parts[1], signature: parts[2] };
  }
  if (parts[0] === 'SP-ATT-DYN' && parts.length === 4) {
    const slot = Number(parts[2]);
    if (!Number.isInteger(slot)) return null;
    return { type: 'DYNAMIC', shopId: parts[1], slot, signature: parts[3] };
  }
  return null;
}

export function verifyQrPayload(
  parsed: ParsedQrToken,
  secret: string,
  nowMs = Date.now(),
): { valid: boolean; reason?: string } {
  if (parsed.type === 'STATIC') {
    const expected = signHmac(secret, `STATIC:${parsed.shopId}`);
    return safeCompareHex(parsed.signature, expected)
      ? { valid: true }
      : { valid: false, reason: 'QR code statique invalide ou révoqué.' };
  }

  // DYNAMIC : tolérance ±1 créneau de 30s (pour absorber latence réseau / légère dérive horloge)
  const currentSlot = Math.floor(nowMs / 1000 / DYNAMIC_QR_STEP_SECONDS);
  const slot = parsed.slot ?? -1;
  if (Math.abs(currentSlot - slot) > 1) {
    return {
      valid: false,
      reason: 'QR code expiré (valable 30 secondes). Veuillez scanner le nouveau QR code affiché en magasin.',
    };
  }
  const expected = signHmac(secret, `DYN:${parsed.shopId}:${slot}`);
  return safeCompareHex(parsed.signature, expected)
    ? { valid: true }
    : { valid: false, reason: 'Signature du QR code dynamique invalide.' };
}

/**
 * Retourne la date de travail (00:00:00 UTC) pour le fuseau Africa/Abidjan (UTC+0).
 */
export function getWorkDateUtc(date = new Date()): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 0, 0, 0, 0),
  );
}

/**
 * Convertit "HH:mm" en minutes depuis minuit.
 */
export function parseShiftMinutes(hhmm: string, fallbackMinutes: number): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec((hhmm ?? '').trim());
  if (!match) return fallbackMinutes;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return fallbackMinutes;
  return h * 60 + m;
}

/**
 * Minutes écoulées depuis minuit (fuseau Africa/Abidjan = UTC+0).
 */
export function getAbidjanMinutesOfDay(date = new Date()): number {
  return date.getUTCHours() * 60 + date.getUTCMinutes();
}
