import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsDateString,
  IsEmail,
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
import { Type } from 'class-transformer';

export const CONTRACT_TYPES = ['CDI', 'CDD', 'STAGE', 'PRESTATAIRE'] as const;
export const EMPLOYEE_STATUSES = ['ACTIVE', 'SUSPENDED', 'TERMINATED'] as const;
export const SALARY_PAYMENT_METHODS = ['CASH', 'MOBILE_MONEY', 'BANK_TRANSFER'] as const;

export class CreateEmployeeDto {
  @ApiProperty({ example: 'shop-uuid', description: 'Boutique principale de l’employé' })
  @IsString()
  @IsNotEmpty()
  shopId!: string;

  @ApiPropertyOptional({ example: 'user-uuid', description: 'ID du compte User lié (optionnel pour employés sans accès POS)' })
  @IsString()
  @IsOptional()
  userId?: string;

  @ApiProperty({ example: 'Koné Aminata' })
  @IsString()
  @IsNotEmpty()
  fullName!: string;

  @ApiPropertyOptional({ example: '+225 07 00 00 00 00' })
  @IsString()
  @IsOptional()
  phone?: string;

  @ApiPropertyOptional({ example: 'aminata@boutique.com' })
  @IsEmail()
  @IsOptional()
  email?: string;

  @ApiPropertyOptional({ example: 'Caissière principale', default: 'Caissier' })
  @IsString()
  @IsOptional()
  jobTitle?: string;

  @ApiPropertyOptional({ enum: CONTRACT_TYPES, default: 'CDI' })
  @IsIn(CONTRACT_TYPES)
  @IsOptional()
  contractType?: (typeof CONTRACT_TYPES)[number];

  @ApiPropertyOptional({ example: '2026-01-15' })
  @IsDateString()
  @IsOptional()
  hireDate?: string;

  @ApiPropertyOptional({ example: '2027-01-15' })
  @IsDateString()
  @IsOptional()
  endDate?: string;

  @ApiProperty({ example: 150000, description: 'Salaire mensuel de base (FCFA)' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  baseSalary!: number;

  @ApiPropertyOptional({ example: 25000, default: 0, description: 'Prime / Indemnité de transport mensuelle' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  transportAllowance?: number;

  @ApiPropertyOptional({ example: 0, default: 0, description: 'Indemnité de logement mensuelle' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  housingAllowance?: number;

  @ApiPropertyOptional({ enum: SALARY_PAYMENT_METHODS, default: 'CASH' })
  @IsIn(SALARY_PAYMENT_METHODS)
  @IsOptional()
  paymentMethod?: (typeof SALARY_PAYMENT_METHODS)[number];

  @ApiPropertyOptional({ example: 'Wave +225 07 00 00 00', description: 'Numéro Mobile Money ou RIB' })
  @IsString()
  @IsOptional()
  paymentAccount?: string;

  @ApiPropertyOptional({ example: 'CI-001234567' })
  @IsString()
  @IsOptional()
  idCardNumber?: string;

  @ApiPropertyOptional({ example: 'CNPS-123456' })
  @IsString()
  @IsOptional()
  socialSecurityNumber?: string;

  @ApiPropertyOptional({ example: 'M. Koné (+225 05 00 00 00)' })
  @IsString()
  @IsOptional()
  emergencyContact?: string;

  @ApiPropertyOptional({
    example: [1, 2, 3, 4, 5, 6],
    description: 'Jours travaillés (1=Lundi ... 7=Dimanche). Défaut: Lun-Sam [1..6]',
  })
  @IsArray()
  @IsInt({ each: true })
  @IsOptional()
  workDays?: number[];

  @ApiPropertyOptional({ example: '08:00', default: '08:00' })
  @Matches(/^\d{2}:\d{2}$/, { message: 'shiftStart doit être au format HH:mm (ex: 08:00)' })
  @IsOptional()
  shiftStart?: string;

  @ApiPropertyOptional({ example: '18:00', default: '18:00' })
  @Matches(/^\d{2}:\d{2}$/, { message: 'shiftEnd doit être au format HH:mm (ex: 18:00)' })
  @IsOptional()
  shiftEnd?: string;

  @ApiPropertyOptional({ example: 10, default: 10, description: 'Tolérance de retard en minutes' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(120)
  @IsOptional()
  lateToleranceMinutes?: number;

  @ApiPropertyOptional({ example: 3000000, description: 'Objectif de chiffre d’affaires mensuel (optionnel)' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  salesTarget?: number;
}

export class UpdateEmployeeDto {
  @ApiPropertyOptional() @IsString() @IsOptional() shopId?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() userId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() fullName?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() phone?: string;
  @ApiPropertyOptional() @IsEmail() @IsOptional() email?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() jobTitle?: string;
  @ApiPropertyOptional({ enum: CONTRACT_TYPES }) @IsIn(CONTRACT_TYPES) @IsOptional() contractType?: (typeof CONTRACT_TYPES)[number];
  @ApiPropertyOptional({ enum: EMPLOYEE_STATUSES }) @IsIn(EMPLOYEE_STATUSES) @IsOptional() status?: (typeof EMPLOYEE_STATUSES)[number];
  @ApiPropertyOptional() @IsDateString() @IsOptional() hireDate?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() endDate?: string | null;
  @ApiPropertyOptional() @Type(() => Number) @IsNumber() @Min(0) @IsOptional() baseSalary?: number;
  @ApiPropertyOptional() @Type(() => Number) @IsNumber() @Min(0) @IsOptional() transportAllowance?: number;
  @ApiPropertyOptional() @Type(() => Number) @IsNumber() @Min(0) @IsOptional() housingAllowance?: number;
  @ApiPropertyOptional({ enum: SALARY_PAYMENT_METHODS }) @IsIn(SALARY_PAYMENT_METHODS) @IsOptional() paymentMethod?: (typeof SALARY_PAYMENT_METHODS)[number];
  @ApiPropertyOptional() @IsString() @IsOptional() paymentAccount?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() idCardNumber?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() socialSecurityNumber?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() emergencyContact?: string;
  @ApiPropertyOptional() @IsArray() @IsInt({ each: true }) @IsOptional() workDays?: number[];
  @ApiPropertyOptional() @Matches(/^\d{2}:\d{2}$/) @IsOptional() shiftStart?: string;
  @ApiPropertyOptional() @Matches(/^\d{2}:\d{2}$/) @IsOptional() shiftEnd?: string;
  @ApiPropertyOptional() @Type(() => Number) @IsInt() @Min(0) @Max(120) @IsOptional() lateToleranceMinutes?: number;
  @ApiPropertyOptional() @Type(() => Number) @IsNumber() @Min(0) @IsOptional() salesTarget?: number | null;
  @ApiPropertyOptional({ description: 'Passer null pour délier le téléphone enregistré de l’employé' })
  @IsString()
  @IsOptional()
  boundDeviceId?: string | null;
}

export class FilterEmployeeDto {
  @ApiPropertyOptional() @IsString() @IsOptional() shopId?: string;
  @ApiPropertyOptional({ enum: EMPLOYEE_STATUSES }) @IsIn(EMPLOYEE_STATUSES) @IsOptional() status?: (typeof EMPLOYEE_STATUSES)[number];
  @ApiPropertyOptional() @IsString() @IsOptional() search?: string;
}

export class SyncEmployeesFromUsersDto {
  @ApiProperty({ example: 'shop-uuid', description: 'ID de la boutique dont on veut importer les utilisateurs existants' })
  @IsString()
  @IsNotEmpty()
  shopId!: string;

  @ApiPropertyOptional({ example: 0, default: 0, description: 'Salaire mensuel par défaut attribué aux fiches créées (modifiable ensuite)' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  defaultBaseSalary?: number;
}
