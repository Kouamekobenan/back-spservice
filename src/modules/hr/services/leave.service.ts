import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { CreateLeaveRequestDto, ReviewLeaveRequestDto } from '../dtos/leave-advance-perf.dto.js';

@Injectable()
export class LeaveService {
  constructor(private readonly prisma: PrismaService) {}

  private get leaveRepo(): any {
    return (this.prisma as any).leaveRequest;
  }

  private get employeeRepo(): any {
    return (this.prisma as any).employeeProfile;
  }

  async create(requesterUserId: string, requesterRole: string, dto: CreateLeaveRequestDto) {
    let employee: any;
    const isAdminOrManager = ['SUPER_ADMIN', 'ADMIN', 'MANAGER'].includes(requesterRole);

    if (dto.employeeId && isAdminOrManager) {
      employee = await this.employeeRepo.findUnique({ where: { id: dto.employeeId } });
    } else {
      employee = await this.employeeRepo.findUnique({ where: { userId: requesterUserId } });
    }

    if (!employee) {
      throw new NotFoundException("Fiche employé introuvable pour cette demande d'absence/congé.");
    }

    const start = new Date(dto.startDate);
    const end = new Date(dto.endDate);
    if (end < start) {
      throw new BadRequestException('La date de fin doit être postérieure ou égale à la date de début.');
    }

    const computedDays = Math.max(
      1,
      Math.round((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)) + 1,
    );
    const daysCount = dto.daysCount ?? computedDays;

    // Une absence injustifiée saisie par un manager est automatiquement validée
    const autoApprove = dto.type === 'UNJUSTIFIED_ABSENCE' && isAdminOrManager;

    return this.leaveRepo.create({
      data: {
        employeeId: employee.id,
        shopId: employee.shopId,
        type: dto.type,
        startDate: start,
        endDate: end,
        daysCount,
        reason: dto.reason ?? null,
        status: autoApprove ? 'APPROVED' : 'PENDING',
        reviewedById: autoApprove ? requesterUserId : null,
      },
      include: { employee: { select: { id: true, fullName: true, jobTitle: true } } },
    });
  }

  async findMine(userId: string) {
    const employee = await this.employeeRepo.findUnique({ where: { userId } });
    if (!employee) throw new NotFoundException("Aucune fiche employé associée à votre compte.");

    return this.leaveRepo.findMany({
      where: { employeeId: employee.id },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findByShop(shopId: string, status?: string) {
    return this.leaveRepo.findMany({
      where: {
        shopId,
        ...(status ? { status } : {}),
      },
      include: { employee: { select: { id: true, fullName: true, jobTitle: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async review(id: string, reviewerUserId: string, dto: ReviewLeaveRequestDto) {
    const existing = await this.leaveRepo.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException(`Demande de congé "${id}" introuvable.`);
    if (existing.status !== 'PENDING') {
      throw new BadRequestException(`Cette demande a déjà été traitée (statut : ${existing.status}).`);
    }

    return this.leaveRepo.update({
      where: { id },
      data: {
        status: dto.status,
        reviewedById: reviewerUserId,
        reviewNote: dto.reviewNote ?? null,
      },
      include: { employee: { select: { id: true, fullName: true, jobTitle: true } } },
    });
  }
}
