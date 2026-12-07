import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { MailService } from '../../mail/mail.service.js';
import { PayslipPdfGenerator } from '../generators/payslip-pdf.generator.js';
import {
  GeneratePayrollDto,
  PayPayslipDto,
  SendPayslipEmailDto,
  UpdatePayslipDraftDto,
} from '../dtos/payroll.dto.js';

const PAYMENT_LABELS: Record<string, string> = {
  CASH: 'Espèces',
  MOBILE_MONEY: 'Mobile Money',
  BANK_TRANSFER: 'Virement bancaire',
};

function periodBounds(period: string): { from: Date; to: Date } {
  const [y, m] = period.split('-').map(Number);
  return {
    from: new Date(Date.UTC(y, m - 1, 1, 0, 0, 0, 0)),
    to: new Date(Date.UTC(y, m, 0, 23, 59, 59, 999)),
  };
}

@Injectable()
export class PayrollService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pdfGenerator: PayslipPdfGenerator,
    private readonly mailService: MailService,
  ) {}

  private get employeeRepo(): any {
    return (this.prisma as any).employeeProfile;
  }

  private get attendanceRepo(): any {
    return (this.prisma as any).attendance;
  }

  private get leaveRepo(): any {
    return (this.prisma as any).leaveRequest;
  }

  private get advanceRepo(): any {
    return (this.prisma as any).salaryAdvance;
  }

  private get payslipRepo(): any {
    return (this.prisma as any).payslip;
  }

  /**
   * Génère (ou recalcule si encore en DRAFT) les bulletins de paie simplifiés
   * pour tous les employés actifs d'une boutique sur un mois donné (YYYY-MM).
   */
  async generateForShop(dto: GeneratePayrollDto) {
    const { shopId, period } = dto;
    const { from, to } = periodBounds(period);

    const employees = await this.employeeRepo.findMany({
      where: { shopId, status: 'ACTIVE' },
      orderBy: { fullName: 'asc' },
    });

    const generated: any[] = [];
    let seq = 1;

    for (const emp of employees) {
      const existing = await this.payslipRepo.findUnique({
        where: { employeeId_period: { employeeId: emp.id, period } },
      });

      // Un bulletin VALIDATED ou PAID est immuable
      if (existing && existing.status !== 'DRAFT') {
        generated.push(existing);
        continue;
      }

      // 1. Pointages du mois
      const attendances = await this.attendanceRepo.findMany({
        where: { employeeId: emp.id, workDate: { gte: from, lte: to } },
      });
      const workedDays = attendances.filter((a: any) =>
        ['PRESENT', 'LATE', 'HALF_DAY'].includes(a.status),
      ).length;
      const lateMinutes = attendances.reduce((s: number, a: any) => s + (a.lateMinutes ?? 0), 0);
      const overtimeMinutes = attendances.reduce(
        (s: number, a: any) => s + (a.overtimeMinutes ?? 0),
        0,
      );

      // 2. Absences non payées / injustifiées approuvées sur le mois
      const unpaidLeaves = await this.leaveRepo.findMany({
        where: {
          employeeId: emp.id,
          status: 'APPROVED',
          type: { in: ['UNPAID_LEAVE', 'UNJUSTIFIED_ABSENCE'] },
          startDate: { lte: to },
          endDate: { gte: from },
        },
      });
      const unpaidAbsenceDays = unpaidLeaves.reduce(
        (s: number, l: any) => s + Number(l.daysCount ?? 0),
        0,
      );

      // 3. Avances sur salaire déjà décaissées (DISBURSED) pour ce mois
      const disbursedAdvances = await this.advanceRepo.findMany({
        where: {
          employeeId: emp.id,
          targetMonth: period,
          status: 'DISBURSED',
        },
      });
      const advanceDeduction = disbursedAdvances.reduce(
        (s: number, a: any) => s + Number(a.amount ?? 0),
        0,
      );

      const baseSalary = Number(emp.baseSalary ?? 0);
      const transportAllowance = Number(emp.transportAllowance ?? 0);
      const housingAllowance = Number(emp.housingAllowance ?? 0);
      const bonusAmount = existing ? Number(existing.bonusAmount ?? 0) : 0;
      const overtimeAmount = existing ? Number(existing.overtimeAmount ?? 0) : 0;
      const otherDeduction = existing ? Number(existing.otherDeduction ?? 0) : 0;

      // Retenue absence simplifiée : (baseSalary / 26) * jours d'absence non payée
      const dailyRate = baseSalary / 26;
      const absenceDeduction = Math.round(dailyRate * unpaidAbsenceDays);

      const grossSalary =
        baseSalary + transportAllowance + housingAllowance + bonusAmount + overtimeAmount;
      const netSalary = Math.max(
        0,
        grossSalary - absenceDeduction - advanceDeduction - otherDeduction,
      );

      const payslipNumber =
        existing?.payslipNumber ??
        `PAIE-${period.replace('-', '')}-${String(seq++).padStart(4, '0')}`;

      const saved = await this.payslipRepo.upsert({
        where: { employeeId_period: { employeeId: emp.id, period } },
        create: {
          payslipNumber,
          employeeId: emp.id,
          shopId,
          period,
          status: 'DRAFT',
          baseSalary,
          transportAllowance,
          housingAllowance,
          bonusAmount,
          overtimeAmount,
          grossSalary,
          absenceDeduction,
          advanceDeduction,
          otherDeduction,
          netSalary,
          workedDays,
          unpaidAbsenceDays,
          lateMinutes,
          overtimeMinutes,
          paymentMethod: emp.paymentMethod ?? 'CASH',
        },
        update: {
          baseSalary,
          transportAllowance,
          housingAllowance,
          grossSalary,
          absenceDeduction,
          advanceDeduction,
          netSalary,
          workedDays,
          unpaidAbsenceDays,
          lateMinutes,
          overtimeMinutes,
        },
        include: { employee: { select: { id: true, fullName: true, jobTitle: true, email: true } } },
      });

      generated.push(saved);
    }

    return {
      shopId,
      period,
      count: generated.length,
      totalGross: generated.reduce((s, p) => s + Number(p.grossSalary), 0),
      totalNet: generated.reduce((s, p) => s + Number(p.netSalary), 0),
      payslips: generated,
    };
  }

  async findByShop(shopId: string, period?: string) {
    return this.payslipRepo.findMany({
      where: { shopId, ...(period ? { period } : {}) },
      include: { employee: { select: { id: true, fullName: true, jobTitle: true, email: true } } },
      orderBy: [{ period: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async findMine(userId: string) {
    const emp = await this.employeeRepo.findUnique({ where: { userId } });
    if (!emp) throw new NotFoundException("Aucune fiche employé associée à votre compte.");

    return this.payslipRepo.findMany({
      where: { employeeId: emp.id, status: { in: ['VALIDATED', 'PAID'] } },
      orderBy: { period: 'desc' },
    });
  }

  async updateDraft(id: string, dto: UpdatePayslipDraftDto) {
    const existing = await this.payslipRepo.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException(`Bulletin de paie "${id}" introuvable.`);
    if (existing.status !== 'DRAFT') {
      throw new BadRequestException(
        `Ce bulletin est ${existing.status} (verrouillé) et ne peut plus être modifié.`,
      );
    }

    const baseSalary = Number(existing.baseSalary);
    const transportAllowance = Number(existing.transportAllowance);
    const housingAllowance = Number(existing.housingAllowance);
    const bonusAmount = dto.bonusAmount ?? Number(existing.bonusAmount);
    const overtimeAmount = dto.overtimeAmount ?? Number(existing.overtimeAmount);
    const absenceDeduction = dto.absenceDeduction ?? Number(existing.absenceDeduction);
    const advanceDeduction = Number(existing.advanceDeduction);
    const otherDeduction = dto.otherDeduction ?? Number(existing.otherDeduction);

    const grossSalary =
      baseSalary + transportAllowance + housingAllowance + bonusAmount + overtimeAmount;
    const netSalary = Math.max(
      0,
      grossSalary - absenceDeduction - advanceDeduction - otherDeduction,
    );

    return this.payslipRepo.update({
      where: { id },
      data: {
        bonusAmount,
        overtimeAmount,
        absenceDeduction,
        otherDeduction,
        grossSalary,
        netSalary,
        ...(dto.paymentMethod ? { paymentMethod: dto.paymentMethod } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      },
      include: { employee: { select: { id: true, fullName: true, jobTitle: true, email: true } } },
    });
  }

  async validate(id: string, validatorUserId: string) {
    const existing = await this.payslipRepo.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException(`Bulletin de paie "${id}" introuvable.`);
    if (existing.status !== 'DRAFT') {
      throw new BadRequestException(`Ce bulletin est déjà ${existing.status}.`);
    }

    return this.payslipRepo.update({
      where: { id },
      data: { status: 'VALIDATED', validatedById: validatorUserId },
      include: { employee: { select: { id: true, fullName: true, jobTitle: true, email: true } } },
    });
  }

  /**
   * Marque le bulletin PAID :
   *  - passe les avances décaissées de la période au statut DEDUCTED,
   *  - crée automatiquement une Expense (catégorie SALARY) du montant net payé.
   */
  async pay(id: string, payerUserId: string, dto: PayPayslipDto) {
    const existing = await this.payslipRepo.findUnique({
      where: { id },
      include: { employee: { select: { fullName: true } } },
    });
    if (!existing) throw new NotFoundException(`Bulletin de paie "${id}" introuvable.`);
    if (existing.status === 'PAID') {
      throw new BadRequestException('Ce bulletin de paie est déjà marqué comme payé.');
    }

    return this.prisma.$transaction(async (tx: any) => {
      const netSalary = Number(existing.netSalary);
      let expenseId: string | null = null;

      if (netSalary > 0) {
        const expense = await tx.expense.create({
          data: {
            title: `Salaire ${existing.period} — ${existing.employee.fullName} (${existing.payslipNumber})`,
            category: 'SALARY',
            amount: netSalary,
            date: new Date(),
            description:
              dto.notes ||
              `Règlement salaire net période ${existing.period} (avances déjà comptabilisées au décaissement)`,
            shopId: existing.shopId,
            isAutoGenerated: true,
            isRecurring: false,
          },
        });
        expenseId = expense.id;
      }

      // Clôturer les avances décaissées sur cette période
      await tx.salaryAdvance.updateMany({
        where: {
          employeeId: existing.employeeId,
          targetMonth: existing.period,
          status: 'DISBURSED',
        },
        data: {
          status: 'DEDUCTED',
          payslipId: existing.id,
        },
      });

      return tx.payslip.update({
        where: { id },
        data: {
          status: 'PAID',
          paidAt: new Date(),
          validatedById: existing.validatedById ?? payerUserId,
          paymentMethod: dto.paymentMethod ?? existing.paymentMethod,
          expenseId,
          ...(dto.notes ? { notes: dto.notes } : {}),
        },
        include: { employee: { select: { id: true, fullName: true, jobTitle: true, email: true } } },
      });
    });
  }

  private async getPrintContext(id: string) {
    const payslip = await this.payslipRepo.findUnique({
      where: { id },
      include: {
        employee: true,
        shop: {
          select: { name: true, address: true, phone: true, email: true, taxId: true, currency: true },
        },
      },
    });
    if (!payslip) throw new NotFoundException(`Bulletin de paie "${id}" introuvable.`);
    return {
      payslip,
      employee: payslip.employee,
      shop: {
        name: payslip.shop.name,
        address: payslip.shop.address ?? null,
        phone: payslip.shop.phone ?? null,
        email: payslip.shop.email ?? null,
        taxId: payslip.shop.taxId ?? null,
        currency: payslip.shop.currency ?? 'XOF',
      },
    };
  }

  async generatePdf(id: string): Promise<{ buffer: Buffer; filename: string }> {
    const ctx = await this.getPrintContext(id);
    const buffer = await this.pdfGenerator.generate(ctx);
    return { buffer, filename: `${ctx.payslip.payslipNumber}.pdf` };
  }

  async sendByEmail(id: string, dto: SendPayslipEmailDto): Promise<{ sentTo: string }> {
    const ctx = await this.getPrintContext(id);
    const to = dto.email?.trim() || ctx.employee.email;
    if (!to) {
      throw new BadRequestException(
        "Aucune adresse email pour cet employé. Renseignez son email sur sa fiche ou dans la requête.",
      );
    }

    const buffer = await this.pdfGenerator.generate(ctx);
    await this.mailService.sendPayslipMail({
      to,
      employeeName: ctx.employee.fullName,
      shopName: ctx.shop.name,
      period: ctx.payslip.period,
      payslipNumber: ctx.payslip.payslipNumber,
      netSalary: Number(ctx.payslip.netSalary),
      paymentMethod: PAYMENT_LABELS[ctx.payslip.paymentMethod] ?? ctx.payslip.paymentMethod,
      pdf: buffer,
      filename: `${ctx.payslip.payslipNumber}.pdf`,
    });

    return { sentTo: to };
  }
}
