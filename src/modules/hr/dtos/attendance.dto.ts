import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

export const ATTENDANCE_QR_MODES = ['STATIC_GPS', 'DYNAMIC_QR', 'BOTH'] as const;
export const ATTENDANCE_ACTIONS = ['AUTO', 'CHECK_IN', 'CHECK_OUT', 'BREAK_START', 'BREAK_END'] as const;
export const ATTENDANCE_STATUSES = [
  'PRESENT',
  'LATE',
  'HALF_DAY',
  'ABSENT',
  'ON_LEAVE',
  'SUSPICIOUS',
  'PENDING_APPROVAL',
] as const;

export class UpdateShopAttendanceConfigDto {
  @ApiPropertyOptional({ example: 5.3599517, description: 'Latitude GPS de la boutique' })
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  @IsOptional()
  latitude?: number;

  @ApiPropertyOptional({ example: -4.0082563, description: 'Longitude GPS de la boutique' })
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  @IsOptional()
  longitude?: number;

  @ApiPropertyOptional({ example: 100, description: 'Rayon GPS autorisé en mètres (20 à 2000m)' })
  @Type(() => Number)
  @IsInt()
  @Min(20)
  @Max(2000)
  @IsOptional()
  geofenceRadiusMeters?: number;

  @ApiPropertyOptional({ enum: ATTENDANCE_QR_MODES, description: 'STATIC_GPS | DYNAMIC_QR | BOTH' })
  @IsIn(ATTENDANCE_QR_MODES)
  @IsOptional()
  attendanceMode?: (typeof ATTENDANCE_QR_MODES)[number];

  @ApiPropertyOptional({
    example: false,
    description: 'Si true, régénère la clé secrète QR (invalide immédiatement les anciens QR codes imprimés)',
  })
  @IsBoolean()
  @IsOptional()
  regenerateQrSecret?: boolean;
}

export class ScanAttendanceDto {
  @ApiProperty({
    example: 'SP-ATT-DYN:<shopId>:<slot>:<sig>',
    description: 'Contenu brut scanné depuis le QR code de la boutique (statique ou dynamique)',
  })
  @IsString()
  @IsNotEmpty()
  qrPayload!: string;

  @ApiPropertyOptional({
    enum: ATTENDANCE_ACTIONS,
    default: 'AUTO',
    description: 'AUTO (détecte entrée/sortie), CHECK_IN, CHECK_OUT, BREAK_START ou BREAK_END',
  })
  @IsIn(ATTENDANCE_ACTIONS)
  @IsOptional()
  action?: (typeof ATTENDANCE_ACTIONS)[number];

  @ApiPropertyOptional({ example: 5.3601, description: 'Latitude GPS du téléphone (obligatoire pour QR statique)' })
  @Type(() => Number)
  @IsNumber()
  @IsOptional()
  latitude?: number;

  @ApiPropertyOptional({ example: -4.0081, description: 'Longitude GPS du téléphone (obligatoire pour QR statique)' })
  @Type(() => Number)
  @IsNumber()
  @IsOptional()
  longitude?: number;

  @ApiPropertyOptional({ example: 'device-fp-abc123', description: 'Identifiant unique de l’appareil (anti buddy-punching)' })
  @IsString()
  @IsOptional()
  deviceId?: string;
}

export class FilterAttendanceDto {
  @ApiPropertyOptional({ example: '2026-12-07', description: 'Date précise (YYYY-MM-DD)' })
  @IsDateString()
  @IsOptional()
  date?: string;

  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsDateString()
  @IsOptional()
  fromDate?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsDateString()
  @IsOptional()
  toDate?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  employeeId?: string;

  @ApiPropertyOptional({ enum: ATTENDANCE_STATUSES })
  @IsIn(ATTENDANCE_STATUSES)
  @IsOptional()
  status?: (typeof ATTENDANCE_STATUSES)[number];

  @ApiPropertyOptional({ description: 'Si true, retourne uniquement les pointages suspects/anomalies' })
  @IsOptional()
  flaggedOnly?: string;
}

export class RegularizeAttendanceDto {
  @ApiPropertyOptional({ enum: ATTENDANCE_STATUSES })
  @IsIn(ATTENDANCE_STATUSES)
  @IsOptional()
  status?: (typeof ATTENDANCE_STATUSES)[number];

  @ApiPropertyOptional({ example: '2026-12-07T08:05:00.000Z' })
  @IsDateString()
  @IsOptional()
  checkInAt?: string;

  @ApiPropertyOptional({ example: '2026-12-07T18:00:00.000Z' })
  @IsDateString()
  @IsOptional()
  checkOutAt?: string;

  @ApiPropertyOptional({ example: false, description: 'Mettre à false pour lever le drapeau suspect après vérification' })
  @IsBoolean()
  @IsOptional()
  isFlagged?: boolean;

  @ApiPropertyOptional({ example: 'Validé par le gérant — panne réseau lors de la sortie.' })
  @IsString()
  @IsOptional()
  notes?: string;
}
