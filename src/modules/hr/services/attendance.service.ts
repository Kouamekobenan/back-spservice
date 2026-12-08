import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../../prisma/prisma.service.js';
import {
  FilterAttendanceDto,
  RegularizeAttendanceDto,
  ScanAttendanceDto,
  UpdateShopAttendanceConfigDto,
} from '../dtos/attendance.dto.js';
import {
  buildDynamicQrPayload,
  buildStaticQrPayload,
  generateShopQrSecret,
  getAbidjanMinutesOfDay,
  getWorkDateUtc,
  haversineDistanceMeters,
  parseQrPayload,
  parseShiftMinutes,
  verifyQrPayload,
} from '../utils/attendance-security.util.js';

@Injectable()
export class AttendanceService {
  private readonly logger = new Logger(AttendanceService.name);

  constructor(private readonly prisma: PrismaService) {}

  private get employeeRepo(): any {
    return (this.prisma as any).employeeProfile;
  }

  private get attendanceRepo(): any {
    return (this.prisma as any).attendance;
  }

  private get shopRepo(): any {
    return this.prisma.shop as any;
  }

  private async ensureShopQrSecret(shopId: string) {
    const shop = await this.shopRepo.findUnique({ where: { id: shopId } });
    if (!shop) throw new NotFoundException(`Boutique "${shopId}" introuvable.`);

    if (!shop.qrSecret) {
      const secret = generateShopQrSecret();
      return this.shopRepo.update({
        where: { id: shopId },
        data: { qrSecret: secret },
      });
    }
    return shop;
  }

  // ── 1. Configuration GPS & Mode QR de la boutique ───────────────────────

  async updateShopConfig(shopId: string, dto: UpdateShopAttendanceConfigDto) {
    const shop = await this.ensureShopQrSecret(shopId);
    const updated = await this.shopRepo.update({
      where: { id: shop.id },
      data: {
        ...(dto.latitude !== undefined ? { latitude: dto.latitude } : {}),
        ...(dto.longitude !== undefined ? { longitude: dto.longitude } : {}),
        ...(dto.geofenceRadiusMeters !== undefined
          ? { geofenceRadiusMeters: dto.geofenceRadiusMeters }
          : {}),
        ...(dto.attendanceMode !== undefined ? { attendanceMode: dto.attendanceMode } : {}),
        ...(dto.regenerateQrSecret ? { qrSecret: generateShopQrSecret() } : {}),
      },
    });

    return {
      shopId: updated.id,
      shopName: updated.name,
      latitude: updated.latitude,
      longitude: updated.longitude,
      geofenceRadiusMeters: updated.geofenceRadiusMeters,
      attendanceMode: updated.attendanceMode,
      gpsConfigured: updated.latitude != null && updated.longitude != null,
      qrSecretRotated: Boolean(dto.regenerateQrSecret),
    };
  }

  async getStaticQr(shopId: string) {
    const shop = await this.ensureShopQrSecret(shopId);
    return {
      shopId: shop.id,
      shopName: shop.name,
      mode: 'STATIC_GPS',
      attendanceMode: shop.attendanceMode,
      gpsConfigured: shop.latitude != null && shop.longitude != null,
      geofenceRadiusMeters: shop.geofenceRadiusMeters,
      qrPayload: buildStaticQrPayload(shop.id, shop.qrSecret),
      warning:
        shop.latitude == null || shop.longitude == null
          ? 'Attention : configurez la latitude/longitude GPS de la boutique pour sécuriser ce QR code imprimé contre le pointage depuis la maison.'
          : null,
    };
  }

  async getDynamicQr(shopId: string) {
    const shop = await this.ensureShopQrSecret(shopId);
    const dynamic = buildDynamicQrPayload(shop.id, shop.qrSecret);
    return {
      shopId: shop.id,
      shopName: shop.name,
      mode: 'DYNAMIC_QR',
      attendanceMode: shop.attendanceMode,
      ...dynamic,
    };
  }

  // ── 2. Pointage Anti-Fraude (Scan QR Statique+GPS ou Dynamique 30s) ─────

  async scan(userId: string, dto: ScanAttendanceDto) {
    // A. Décoder le QR code
    const parsed = parseQrPayload(dto.qrPayload);
    if (!parsed) {
      throw new BadRequestException(
        'QR code de pointage non reconnu. Veuillez scanner le QR code officiel de votre boutique.',
      );
    }

    // B. Charger la boutique et vérifier la signature HMAC (+ expiration 30s pour DYNAMIC)
    const shop = await this.shopRepo.findUnique({ where: { id: parsed.shopId } });
    if (!shop || !shop.qrSecret) {
      throw new BadRequestException('Boutique introuvable ou pointage QR non initialisé.');
    }

    const mode: string = shop.attendanceMode ?? 'BOTH';
    if (parsed.type === 'STATIC' && mode === 'DYNAMIC_QR') {
      throw new ForbiddenException(
        'Cette boutique autorise uniquement le QR code dynamique affiché sur l’écran de caisse.',
      );
    }
    if (parsed.type === 'DYNAMIC' && mode === 'STATIC_GPS') {
      throw new ForbiddenException(
        'Cette boutique utilise uniquement le QR code fixe avec vérification GPS.',
      );
    }

    const verification = verifyQrPayload(parsed, shop.qrSecret);
    if (!verification.valid) {
      throw new ForbiddenException(verification.reason);
    }

    // C. Retrouver la fiche employé active de l'utilisateur connecté
    const employee = await this.employeeRepo.findUnique({ where: { userId } });
    if (!employee) {
      throw new NotFoundException(
        "Aucune fiche employé n'est liée à votre compte. Demandez à l'administrateur de créer votre profil RH.",
      );
    }
    if (employee.status !== 'ACTIVE') {
      throw new ForbiddenException('Votre profil employé n’est pas actif.');
    }

    // Vérifier que l'employé a le droit de pointer dans cette boutique
    if (employee.shopId !== shop.id) {
      const hasAccess = await this.prisma.userShopAccess.findUnique({
        where: { userId_shopId: { userId, shopId: shop.id } },
      });
      if (!hasAccess) {
        throw new ForbiddenException(
          `Vous n'êtes pas rattaché à la boutique "${shop.name}".`,
        );
      }
    }

    // D. Vérification GPS (Géofencing) — OBLIGATOIRE pour QR statique imprimé
    let distanceMeters: number | null = null;
    if (shop.latitude != null && shop.longitude != null) {
      if (dto.latitude != null && dto.longitude != null) {
        distanceMeters = haversineDistanceMeters(
          dto.latitude,
          dto.longitude,
          shop.latitude,
          shop.longitude,
        );
        const radius = shop.geofenceRadiusMeters ?? 100;
        if (parsed.type === 'STATIC' && distanceMeters > radius) {
          throw new ForbiddenException(
            `Pointage refusé : vous êtes à ${distanceMeters} m de "${shop.name}" (rayon autorisé : ${radius} m). ` +
            'Vous devez être physiquement présent en magasin.',
          );
        }
      } else if (parsed.type === 'STATIC') {
        throw new BadRequestException(
          'Position GPS requise pour pointer avec le QR code imprimé. Activez la localisation sur votre téléphone.',
        );
      }
    }

    // E. Anti Buddy-Punching (contrôle empreinte deviceId)
    const now = new Date();
    const workDate = getWorkDateUtc(now);
    const flagReasons: string[] = [];

    if (dto.deviceId?.trim()) {
      const deviceId = dto.deviceId.trim();
      if (!employee.boundDeviceId) {
        // Premier pointage : on associe automatiquement ce téléphone à l'employé
        await this.employeeRepo.update({
          where: { id: employee.id },
          data: { boundDeviceId: deviceId },
        });
      } else if (employee.boundDeviceId !== deviceId) {
        flagReasons.push('Pointage effectué depuis un téléphone différent de celui habituellement enregistré');
      }

      // Vérifier si ce même téléphone a déjà pointé pour un AUTRE employé aujourd'hui
      const otherEmployeeToday = await this.attendanceRepo.findFirst({
        where: {
          workDate,
          deviceId,
          employeeId: { not: employee.id },
        },
        include: { employee: { select: { fullName: true } } },
      });
      if (otherEmployeeToday) {
        flagReasons.push(
          `Même téléphone déjà utilisé aujourd'hui pour ${otherEmployeeToday.employee?.fullName ?? 'un autre employé'}`,
        );
      }
    }

    // Si QR dynamique mais GPS fourni très loin (> 3× le rayon), on flagge sans bloquer (GPS parfois imprécis en intérieur)
    if (
      parsed.type === 'DYNAMIC' &&
      distanceMeters != null &&
      distanceMeters > Math.max(300, (shop.geofenceRadiusMeters ?? 100) * 3)
    ) {
      flagReasons.push(`Position GPS éloignée (${distanceMeters} m) malgré QR dynamique`);
    }

    // F. Déterminer l'action (CHECK_IN / CHECK_OUT / BREAK_START / BREAK_END)
    const existing = await this.attendanceRepo.findUnique({
      where: { employeeId_workDate: { employeeId: employee.id, workDate } },
    });

    let action = dto.action ?? 'AUTO';
    if (action === 'AUTO') {
      if (!existing || !existing.checkInAt) action = 'CHECK_IN';
      else if (!existing.checkOutAt) action = 'CHECK_OUT';
      else {
        throw new BadRequestException(
          "Vous avez déjà pointé votre arrivée et votre départ pour aujourd'hui.",
        );
      }
    }

    const shiftStartMin = parseShiftMinutes(employee.shiftStart ?? '08:00', 8 * 60);
    const shiftEndMin = parseShiftMinutes(employee.shiftEnd ?? '18:00', 18 * 60);
    const expectedShiftDuration = Math.max(60, shiftEndMin - shiftStartMin);
    const nowMin = getAbidjanMinutesOfDay(now);

    if (action === 'CHECK_IN') {
      if (existing?.checkInAt) {
        throw new BadRequestException("Votre arrivée est déjà enregistrée pour aujourd'hui.");
      }
      const tolerance = employee.lateToleranceMinutes ?? 10;
      const lateMinutes = Math.max(0, nowMin - (shiftStartMin + tolerance));
      const isFlagged = flagReasons.length > 0;
      const status = isFlagged ? 'SUSPICIOUS' : lateMinutes > 0 ? 'LATE' : 'PRESENT';

      const record = await this.attendanceRepo.upsert({
        where: { employeeId_workDate: { employeeId: employee.id, workDate } },
        create: {
          employeeId: employee.id,
          shopId: shop.id,
          workDate,
          checkInAt: now,
          status,
          lateMinutes,
          checkInMethod: parsed.type === 'DYNAMIC' ? 'DYNAMIC_QR' : 'STATIC_GPS',
          checkInLat: dto.latitude ?? null,
          checkInLng: dto.longitude ?? null,
          checkInDistanceMeters: distanceMeters,
          deviceId: dto.deviceId?.trim() ?? null,
          isFlagged,
          flagReason: flagReasons.length ? flagReasons.join(' | ') : null,
        },
        update: {
          checkInAt: now,
          status,
          lateMinutes,
          checkInMethod: parsed.type === 'DYNAMIC' ? 'DYNAMIC_QR' : 'STATIC_GPS',
          checkInLat: dto.latitude ?? null,
          checkInLng: dto.longitude ?? null,
          checkInDistanceMeters: distanceMeters,
          deviceId: dto.deviceId?.trim() ?? null,
          isFlagged,
          flagReason: flagReasons.length ? flagReasons.join(' | ') : null,
        },
      });

      return {
        action: 'CHECK_IN',
        message:
          lateMinutes > 0
            ? `Arrivée enregistrée avec ${lateMinutes} min de retard.`
            : `Arrivée enregistrée à l'heure chez ${shop.name}.`,
        attendance: record,
      };
    }

    if (!existing || !existing.checkInAt) {
      throw new BadRequestException("Vous devez d'abord pointer votre arrivée avant cette action.");
    }

    if (action === 'BREAK_START') {
      const record = await this.attendanceRepo.update({
        where: { id: existing.id },
        data: { breakStartAt: now },
      });
      return { action: 'BREAK_START', message: 'Début de pause enregistré.', attendance: record };
    }

    if (action === 'BREAK_END') {
      const record = await this.attendanceRepo.update({
        where: { id: existing.id },
        data: { breakEndAt: now },
      });
      return { action: 'BREAK_END', message: 'Fin de pause enregistrée.', attendance: record };
    }

    // CHECK_OUT
    if (existing.checkOutAt) {
      throw new BadRequestException("Votre départ est déjà enregistré pour aujourd'hui.");
    }

    const totalMs = Math.max(0, now.getTime() - new Date(existing.checkInAt).getTime());
    let breakMs = 0;
    if (existing.breakStartAt && existing.breakEndAt) {
      breakMs = Math.max(
        0,
        new Date(existing.breakEndAt).getTime() - new Date(existing.breakStartAt).getTime(),
      );
    }
    const workedMinutes = Math.max(0, Math.round((totalMs - breakMs) / 60000));
    const overtimeMinutes = Math.max(0, workedMinutes - expectedShiftDuration);

    const combinedFlags = [existing.flagReason, ...flagReasons].filter(Boolean);
    const isFlagged = existing.isFlagged || flagReasons.length > 0;

    const record = await this.attendanceRepo.update({
      where: { id: existing.id },
      data: {
        checkOutAt: now,
        workedMinutes,
        overtimeMinutes,
        checkOutLat: dto.latitude ?? null,
        checkOutLng: dto.longitude ?? null,
        checkOutDistanceMeters: distanceMeters,
        isFlagged,
        flagReason: combinedFlags.length ? combinedFlags.join(' | ') : null,
        ...(isFlagged ? { status: 'SUSPICIOUS' } : {}),
      },
    });

    return {
      action: 'CHECK_OUT',
      message: `Départ enregistré (${Math.floor(workedMinutes / 60)}h${String(workedMinutes % 60).padStart(2, '0')} travaillées).`,
      attendance: record,
    };
  }

  // ── 3. Consultation (Employé & Manager/Admin) ───────────────────────────

  async getMyAttendance(userId: string, filters: FilterAttendanceDto) {
    const employee = await this.employeeRepo.findUnique({ where: { userId } });
    if (!employee) {
      throw new NotFoundException("Aucune fiche employé n'est liée à votre compte.");
    }

    const where: Record<string, any> = { employeeId: employee.id };
    if (filters.date) {
      where.workDate = getWorkDateUtc(new Date(filters.date));
    } else if (filters.fromDate || filters.toDate) {
      where.workDate = {};
      if (filters.fromDate) where.workDate.gte = getWorkDateUtc(new Date(filters.fromDate));
      if (filters.toDate) where.workDate.lte = getWorkDateUtc(new Date(filters.toDate));
    }

    const records = await this.attendanceRepo.findMany({
      where,
      include: { shop: { select: { name: true } } },
      orderBy: { workDate: 'desc' },
      take: 100,
    });

    const summary = {
      daysPresent: records.filter((r: any) => ['PRESENT', 'LATE', 'HALF_DAY'].includes(r.status)).length,
      lateCount: records.filter((r: any) => r.lateMinutes > 0).length,
      totalLateMinutes: records.reduce((s: number, r: any) => s + (r.lateMinutes ?? 0), 0),
      totalWorkedMinutes: records.reduce((s: number, r: any) => s + (r.workedMinutes ?? 0), 0),
      totalOvertimeMinutes: records.reduce((s: number, r: any) => s + (r.overtimeMinutes ?? 0), 0),
      flaggedCount: records.filter((r: any) => r.isFlagged).length,
    };

    return { employeeId: employee.id, fullName: employee.fullName, summary, records };
  }

  async getShopAttendance(shopId: string, filters: FilterAttendanceDto) {
    const where: Record<string, any> = { shopId };
    if (filters.employeeId) where.employeeId = filters.employeeId;
    if (filters.status) where.status = filters.status;
    if (filters.flaggedOnly === 'true') where.isFlagged = true;

    if (filters.date) {
      where.workDate = getWorkDateUtc(new Date(filters.date));
    } else if (filters.fromDate || filters.toDate) {
      where.workDate = {};
      if (filters.fromDate) where.workDate.gte = getWorkDateUtc(new Date(filters.fromDate));
      if (filters.toDate) where.workDate.lte = getWorkDateUtc(new Date(filters.toDate));
    } else {
      where.workDate = getWorkDateUtc(new Date());
    }

    const records = await this.attendanceRepo.findMany({
      where,
      include: {
        employee: {
          select: { id: true, fullName: true, jobTitle: true, shiftStart: true, shiftEnd: true },
        },
      },
      orderBy: [{ workDate: 'desc' }, { checkInAt: 'asc' }],
    });

    return {
      shopId,
      total: records.length,
      flaggedCount: records.filter((r: any) => r.isFlagged).length,
      records,
    };
  }

  async regularize(id: string, managerUserId: string, dto: RegularizeAttendanceDto) {
    const existing = await this.attendanceRepo.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException(`Pointage "${id}" introuvable.`);

    const checkInAt = dto.checkInAt ? new Date(dto.checkInAt) : existing.checkInAt;
    const checkOutAt = dto.checkOutAt ? new Date(dto.checkOutAt) : existing.checkOutAt;

    let workedMinutes = existing.workedMinutes;
    if (checkInAt && checkOutAt) {
      workedMinutes = Math.max(
        0,
        Math.round((new Date(checkOutAt).getTime() - new Date(checkInAt).getTime()) / 60000),
      );
    }

    return this.attendanceRepo.update({
      where: { id },
      data: {
        ...(dto.status ? { status: dto.status } : {}),
        ...(dto.checkInAt ? { checkInAt } : {}),
        ...(dto.checkOutAt ? { checkOutAt } : {}),
        ...(dto.isFlagged !== undefined ? { isFlagged: dto.isFlagged } : {}),
        ...(dto.isFlagged === false ? { flagReason: null } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        workedMinutes,
        approvedById: managerUserId,
      },
    });
  }

  // ── 4. CRON fin de journée (23h30) : détection des oublis de sortie ─────

  @Cron('30 23 * * *', { name: 'hr-missed-checkouts', timeZone: 'Africa/Abidjan' })
  async flagMissedCheckOuts(): Promise<void> {
    const today = getWorkDateUtc(new Date());
    const openAttendances = await this.attendanceRepo.findMany({
      where: {
        workDate: today,
        checkInAt: { not: null },
        checkOutAt: null,
      },
      select: { id: true, flagReason: true },
    });

    for (const att of openAttendances) {
      const reason = att.flagReason
        ? `${att.flagReason} | Oubli de pointage sortie`
        : 'Oubli de pointage sortie';
      await this.attendanceRepo.update({
        where: { id: att.id },
        data: { isFlagged: true, flagReason: reason },
      });
    }

    if (openAttendances.length > 0) {
      this.logger.warn(
        `[CRON RH] ${openAttendances.length} oubli(s) de pointage sortie détecté(s) et signalé(s).`,
      );
    }
  }
}
