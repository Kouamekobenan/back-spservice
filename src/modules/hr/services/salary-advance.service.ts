import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import {
  CreateSalaryAdvanceDto,
  DisburseSalaryAdvanceDto,
  ReviewSalaryAdvanceDto,
} from '../dtos/leave-advance-perf.dto.js';

function currentMonthString(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

@Injectable()
export class SalaryAdvanceService {
  constructor(private readonly prisma: PrismaService) {}

  private get advanceRepo(): any {
    return (this.prisma as any).salaryAdvance;
  }

  private get employeeRepo(): any {
    return (this.prisma as any).employeeProfile;
  }

  /**
   * Calcule le plafond recommandé d'avance (50 % du salaire mensuel de base,
   * et contrôle le cumul déjà accordé sur le mois cible).
   */
  async create(requesterUserId: string, requesterRole: string, dto: CreateSalaryAdvanceDto) {
    const isAdminOrManager = ['SUPER_ADMIN', 'ADMIN', 'MANAGER'].includes(requesterRole);
    const employee =
      dto.employeeId && isAdminOrManager
        ? await this.employeeRepo.findUnique({ where: { id: dto.employeeId } })
        : await this.employeeRepo.findUnique({ where: { userId: requesterUserId } });

    if (!employee) {
      throw new NotFoundException("Fiche employé introuvable pour cette demande d'avance.");
    }
    if (employee.status !== 'ACTIVE') {
      throw new BadRequestException("Impossible de demander une avance pour un employé inactif.");
    }

    const targetMonth = dto.targetMonth ?? currentMonthString();
    const baseSalary = Number(employee.baseSalary ?? 0);

    // Somme des avances déjà en cours / accordées / versées sur le même mois
    const existingAdvances = await this.advanceRepo.findMany({
      where: {
        employeeId: employee.id,
        targetMonth,
        status: { in: ['PENDING', 'APPROVED', 'DISBURSED'] },
      },
      select: { amount: true },
    });
    const alreadyRequested = existingAdvances.reduce((s: number, a: any) => s + Number(a.amount), 0);
    const maxAllowed = Math.round(baseSalary * 0.6); // Plafond anti-risque : 60 % du salaire de base

    if (baseSalary > 0 && alreadyRequested + dto.amount > maxAllowed) {
      throw new BadRequestException(
        `Plafond d'avance dépassé pour ${targetMonth} : déjà demandé/versé ${alreadyRequested.toLocaleString('fr-FR')} FCFA, ` +
        `maximum autorisé (60 % du salaire de base) = ${maxAllowed.toLocaleString('fr-FR')} FCFA.`,
      );
    }

    return this.advanceRepo.create({
      data: {
        employeeId: employee.id,
        shopId: employee.shopId,
        amount: dto.amount,
        reason: dto.reason ?? null,
        targetMonth,
        status: 'PENDING',
        paymentMethod: employee.paymentMethod ?? 'CASH',
      },
      include: { employee: { select: { id: true, fullName: true, jobTitle: true, baseSalary: true } } },
    });
  }

  async findMine(userId: string) {
    const employee = await this.employeeRepo.findUnique({ where: { userId } });
    if (!employee) throw new NotFoundException("Aucune fiche employé associée à votre compte.");

    return this.advanceRepo.findMany({
      where: { employeeId: employee.id },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findByShop(shopId: string, targetMonth?: string, status?: string) {
    return this.advanceRepo.findMany({
      where: {
        shopId,
        ...(targetMonth ? { targetMonth } : {}),
        ...(status ? { status } : {}),
      },
      include: { employee: { select: { id: true, fullName: true, jobTitle: true, baseSalary: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async review(id: string, reviewerUserId: string, dto: ReviewSalaryAdvanceDto) {
    const existing = await this.advanceRepo.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException(`Demande d'avance "${id}" introuvable.`);
    if (existing.status !== 'PENDING') {
      throw new BadRequestException(`Cette avance a déjà été traitée (statut : ${existing.status}).`);
    }

    return this.advanceRepo.update({
      where: { id },
      data: {
        status: dto.status,
        approvedById: reviewerUserId,
        approvedAt: new Date(),
        reviewNote: dto.reviewNote ?? null,
      },
      include: { employee: { select: { id: true, fullName: true, jobTitle: true } } },
    });
  }

  /**
   * Décaissement effectif de l'avance : crée automatiquement une Dépense (SALARY)
   * dans la comptabilité de la boutique et passe l'avance au statut DISBURSED.
   */
  async disburse(id: string, dto: DisburseSalaryAdvanceDto) {
    const existing = await this.advanceRepo.findUnique({
      where: { id },
      include: { employee: { select: { fullName: true } } },
    });
    if (!existing) throw new NotFoundException(`Avance "${id}" introuvable.`);
    if (existing.status !== 'APPROVED') {
      throw new BadRequestException(
        `Seule une avance APPROUVÉE peut être décaissée (statut actuel : ${existing.status}).`,
      );
    }

    return this.prisma.$transaction(async (tx: any) => {
      const expense = await tx.expense.create({
        data: {
          title: `Avance sur salaire — ${existing.employee.fullName} (${existing.targetMonth})`,
          category: 'SALARY',
          amount: Number(existing.amount),
          date: new Date(),
          description: dto.notes || existing.reason || `Avance sur salaire déductible sur la paie ${existing.targetMonth}`,
          shopId: existing.shopId,
          isAutoGenerated: true,
          isRecurring: false,
        },
      });

      return tx.salaryAdvance.update({
        where: { id },
        data: {
          status: 'DISBURSED',
          disbursedAt: new Date(),
          paymentMethod: dto.paymentMethod ?? existing.paymentMethod,
          expenseId: expense.id,
        },
        include: { employee: { select: { id: true, fullName: true, jobTitle: true } } },
      });
    });
  }
}
