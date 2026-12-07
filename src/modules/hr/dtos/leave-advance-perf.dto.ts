import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { SALARY_PAYMENT_METHODS } from './employee.dto.js';

export const LEAVE_TYPES = [
  'PAID_LEAVE',
  'SICK_LEAVE',
  'UNPAID_LEAVE',
  'PERMISSION',
  'UNJUSTIFIED_ABSENCE',
] as const;

export const LEAVE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export const ADVANCE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'DISBURSED', 'DEDUCTED'] as const;

// ── Congés / Absences ───────────────────────────────────────────────────────

export class CreateLeaveRequestDto {
  @ApiPropertyOptional({ description: 'ID employé (optionnel si l’employé fait la demande pour lui-même)' })
  @IsString()
  @IsOptional()
  employeeId?: string;

  @ApiProperty({ enum: LEAVE_TYPES, example: 'PAID_LEAVE' })
  @IsIn(LEAVE_TYPES)
  type!: (typeof LEAVE_TYPES)[number];

  @ApiProperty({ example: '2026-12-10' })
  @IsDateString()
  startDate!: string;

  @ApiProperty({ example: '2026-12-12' })
  @IsDateString()
  endDate!: string;

  @ApiPropertyOptional({ example: 3, description: 'Nombre de jours (calculé automatiquement si omis)' })
  @Type(() => Number)
  @IsNumber()
  @Min(0.5)
  @IsOptional()
  daysCount?: number;

  @ApiPropertyOptional({ example: 'Congé annuel / Rendez-vous médical' })
  @IsString()
  @IsOptional()
  reason?: string;
}

export class ReviewLeaveRequestDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsIn(['APPROVED', 'REJECTED'])
  status!: 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional({ example: 'Approuvé par le gérant.' })
  @IsString()
  @IsOptional()
  reviewNote?: string;
}

// ── Avances sur salaire ─────────────────────────────────────────────────────

export class CreateSalaryAdvanceDto {
  @ApiPropertyOptional({ description: 'ID employé (optionnel si demande faite par l’employé connecté)' })
  @IsString()
  @IsOptional()
  employeeId?: string;

  @ApiProperty({ example: 30000, description: 'Montant demandé (FCFA)' })
  @Type(() => Number)
  @IsNumber()
  @Min(100)
  amount!: number;

  @ApiPropertyOptional({ example: '2026-12', description: 'Mois de déduction YYYY-MM (défaut: mois courant)' })
  @Matches(/^\d{4}-\d{2}$/, { message: 'targetMonth doit être au format YYYY-MM' })
  @IsOptional()
  targetMonth?: string;

  @ApiPropertyOptional({ example: 'Urgence familiale' })
  @IsString()
  @IsOptional()
  reason?: string;
}

export class ReviewSalaryAdvanceDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsIn(['APPROVED', 'REJECTED'])
  status!: 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional({ example: 'Validé dans la limite du salaire acquis.' })
  @IsString()
  @IsOptional()
  reviewNote?: string;
}

export class DisburseSalaryAdvanceDto {
  @ApiPropertyOptional({ enum: SALARY_PAYMENT_METHODS, default: 'CASH' })
  @IsIn(SALARY_PAYMENT_METHODS)
  @IsOptional()
  paymentMethod?: (typeof SALARY_PAYMENT_METHODS)[number];

  @ApiPropertyOptional({ example: 'Remis en espèces au comptoir.' })
  @IsString()
  @IsOptional()
  notes?: string;
}

// ── Performance /100 ────────────────────────────────────────────────────────

export class RatePerformanceDto {
  @ApiProperty({ example: '2026-12', description: 'Période YYYY-MM' })
  @Matches(/^\d{4}-\d{2}$/, { message: 'period doit être au format YYYY-MM' })
  @IsNotEmpty()
  period!: string;

  @ApiProperty({ example: 18, description: 'Note qualitative du manager sur 20 (0 à 20)' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(20)
  managerScore!: number;

  @ApiPropertyOptional({ example: 'Excellent accueil client et caisse toujours juste.' })
  @IsString()
  @IsOptional()
  managerComment?: string;
}
