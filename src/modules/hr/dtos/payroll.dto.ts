import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Min,
} from 'class-validator';
import { SALARY_PAYMENT_METHODS } from './employee.dto.js';

export class GeneratePayrollDto {
  @ApiProperty({ example: 'shop-uuid', description: 'Boutique concernée' })
  @IsString()
  @IsNotEmpty()
  shopId!: string;

  @ApiProperty({ example: '2026-12', description: 'Mois de paie au format YYYY-MM' })
  @Matches(/^\d{4}-\d{2}$/, { message: 'period doit être au format YYYY-MM' })
  period!: string;
}

export class UpdatePayslipDraftDto {
  @ApiPropertyOptional({ example: 15000, description: 'Prime / commission du mois' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  bonusAmount?: number;

  @ApiPropertyOptional({ example: 5000, description: 'Montant heures supplémentaires' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  overtimeAmount?: number;

  @ApiPropertyOptional({ example: 0, description: 'Retenue absences (calculée auto, modifiable en brouillon)' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  absenceDeduction?: number;

  @ApiPropertyOptional({ example: 0, description: 'Autre retenue (ex: manquant de caisse validé)' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  otherDeduction?: number;

  @ApiPropertyOptional({ enum: SALARY_PAYMENT_METHODS })
  @IsIn(SALARY_PAYMENT_METHODS)
  @IsOptional()
  paymentMethod?: (typeof SALARY_PAYMENT_METHODS)[number];

  @ApiPropertyOptional({ example: 'Prime exceptionnelle pour objectif atteint.' })
  @IsString()
  @IsOptional()
  notes?: string;
}

export class PayPayslipDto {
  @ApiPropertyOptional({ enum: SALARY_PAYMENT_METHODS })
  @IsIn(SALARY_PAYMENT_METHODS)
  @IsOptional()
  paymentMethod?: (typeof SALARY_PAYMENT_METHODS)[number];

  @ApiPropertyOptional({ example: 'Payé par Wave le 30/12.' })
  @IsString()
  @IsOptional()
  notes?: string;
}

export class SendPayslipEmailDto {
  @ApiPropertyOptional({ example: 'employe@exemple.com', description: 'Email de destination (sinon celui de la fiche employé)' })
  @IsEmail()
  @IsOptional()
  email?: string;
}
