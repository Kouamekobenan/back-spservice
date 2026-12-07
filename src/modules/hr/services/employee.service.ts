import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { CreateEmployeeDto, FilterEmployeeDto, UpdateEmployeeDto } from '../dtos/employee.dto.js';

@Injectable()
export class EmployeeService {
  constructor(private readonly prisma: PrismaService) {}

  private get employeeRepo(): any {
    return (this.prisma as any).employeeProfile;
  }

  private format(raw: any) {
    return {
      id: raw.id,
      userId: raw.userId ?? null,
      shopId: raw.shopId,
      shopName: raw.shop?.name ?? null,
      fullName: raw.fullName,
      phone: raw.phone ?? null,
      email: raw.email ?? null,
      jobTitle: raw.jobTitle,
      contractType: raw.contractType,
      status: raw.status,
      hireDate: raw.hireDate,
      endDate: raw.endDate ?? null,
      baseSalary: Number(raw.baseSalary ?? 0),
      transportAllowance: Number(raw.transportAllowance ?? 0),
      housingAllowance: Number(raw.housingAllowance ?? 0),
      totalMonthlyGross:
        Number(raw.baseSalary ?? 0) +
        Number(raw.transportAllowance ?? 0) +
        Number(raw.housingAllowance ?? 0),
      paymentMethod: raw.paymentMethod,
      paymentAccount: raw.paymentAccount ?? null,
      idCardNumber: raw.idCardNumber ?? null,
      socialSecurityNumber: raw.socialSecurityNumber ?? null,
      emergencyContact: raw.emergencyContact ?? null,
      workDays: Array.isArray(raw.workDays) ? raw.workDays : [1, 2, 3, 4, 5, 6],
      shiftStart: raw.shiftStart ?? '08:00',
      shiftEnd: raw.shiftEnd ?? '18:00',
      lateToleranceMinutes: raw.lateToleranceMinutes ?? 10,
      boundDeviceId: raw.boundDeviceId ?? null,
      salesTarget: raw.salesTarget != null ? Number(raw.salesTarget) : null,
      user: raw.user
        ? { id: raw.user.id, username: raw.user.username, role: raw.user.role, isActive: raw.user.isActive }
        : null,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
    };
  }

  async create(dto: CreateEmployeeDto) {
    const shop = await this.prisma.shop.findUnique({ where: { id: dto.shopId }, select: { id: true } });
    if (!shop) throw new NotFoundException(`Boutique "${dto.shopId}" introuvable.`);

    if (dto.userId) {
      const user = await this.prisma.user.findUnique({ where: { id: dto.userId }, select: { id: true } });
      if (!user) throw new NotFoundException(`Utilisateur "${dto.userId}" introuvable.`);

      const existing = await this.employeeRepo.findUnique({ where: { userId: dto.userId } });
      if (existing) {
        throw new ConflictException(`Cet utilisateur possède déjà une fiche employé (${existing.fullName}).`);
      }
    }

    const created = await this.employeeRepo.create({
      data: {
        shopId: dto.shopId,
        userId: dto.userId ?? null,
        fullName: dto.fullName.trim(),
        phone: dto.phone?.trim() ?? null,
        email: dto.email?.trim() ?? null,
        jobTitle: dto.jobTitle?.trim() || 'Caissier',
        contractType: dto.contractType ?? 'CDI',
        hireDate: dto.hireDate ? new Date(dto.hireDate) : new Date(),
        endDate: dto.endDate ? new Date(dto.endDate) : null,
        baseSalary: dto.baseSalary,
        transportAllowance: dto.transportAllowance ?? 0,
        housingAllowance: dto.housingAllowance ?? 0,
        paymentMethod: dto.paymentMethod ?? 'CASH',
        paymentAccount: dto.paymentAccount?.trim() ?? null,
        idCardNumber: dto.idCardNumber?.trim() ?? null,
        socialSecurityNumber: dto.socialSecurityNumber?.trim() ?? null,
        emergencyContact: dto.emergencyContact?.trim() ?? null,
        workDays: dto.workDays ?? [1, 2, 3, 4, 5, 6],
        shiftStart: dto.shiftStart ?? '08:00',
        shiftEnd: dto.shiftEnd ?? '18:00',
        lateToleranceMinutes: dto.lateToleranceMinutes ?? 10,
        salesTarget: dto.salesTarget ?? null,
      },
      include: {
        shop: { select: { name: true } },
        user: { select: { id: true, username: true, role: true, isActive: true } },
      },
    });

    return this.format(created);
  }

  async findAll(filters: FilterEmployeeDto) {
    const where: Record<string, any> = {};
    if (filters.shopId) where.shopId = filters.shopId;
    if (filters.status) where.status = filters.status;
    if (filters.search?.trim()) {
      const q = filters.search.trim();
      where.OR = [
        { fullName: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q, mode: 'insensitive' } },
        { jobTitle: { contains: q, mode: 'insensitive' } },
      ];
    }

    const list = await this.employeeRepo.findMany({
      where,
      include: {
        shop: { select: { name: true } },
        user: { select: { id: true, username: true, role: true, isActive: true } },
      },
      orderBy: { fullName: 'asc' },
    });

    return list.map((e: any) => this.format(e));
  }

  async findById(id: string) {
    const found = await this.employeeRepo.findUnique({
      where: { id },
      include: {
        shop: { select: { name: true } },
        user: { select: { id: true, username: true, role: true, isActive: true } },
      },
    });
    if (!found) throw new NotFoundException(`Employé "${id}" introuvable.`);
    return this.format(found);
  }

  async findByUserId(userId: string) {
    const found = await this.employeeRepo.findUnique({
      where: { userId },
      include: {
        shop: { select: { name: true } },
        user: { select: { id: true, username: true, role: true, isActive: true } },
      },
    });
    if (!found) {
      throw new NotFoundException(
        "Aucune fiche employé n'est associée à votre compte. Contactez votre administrateur.",
      );
    }
    return this.format(found);
  }

  async update(id: string, dto: UpdateEmployeeDto) {
    const existing = await this.employeeRepo.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException(`Employé "${id}" introuvable.`);

    if (dto.userId && dto.userId !== existing.userId) {
      const conflict = await this.employeeRepo.findUnique({ where: { userId: dto.userId } });
      if (conflict && conflict.id !== id) {
        throw new BadRequestException(`Cet utilisateur est déjà lié à l'employé ${conflict.fullName}.`);
      }
    }

    const updated = await this.employeeRepo.update({
      where: { id },
      data: {
        ...(dto.shopId !== undefined ? { shopId: dto.shopId } : {}),
        ...(dto.userId !== undefined ? { userId: dto.userId } : {}),
        ...(dto.fullName !== undefined ? { fullName: dto.fullName.trim() } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
        ...(dto.email !== undefined ? { email: dto.email } : {}),
        ...(dto.jobTitle !== undefined ? { jobTitle: dto.jobTitle } : {}),
        ...(dto.contractType !== undefined ? { contractType: dto.contractType } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.hireDate !== undefined ? { hireDate: new Date(dto.hireDate) } : {}),
        ...(dto.endDate !== undefined ? { endDate: dto.endDate ? new Date(dto.endDate) : null } : {}),
        ...(dto.baseSalary !== undefined ? { baseSalary: dto.baseSalary } : {}),
        ...(dto.transportAllowance !== undefined ? { transportAllowance: dto.transportAllowance } : {}),
        ...(dto.housingAllowance !== undefined ? { housingAllowance: dto.housingAllowance } : {}),
        ...(dto.paymentMethod !== undefined ? { paymentMethod: dto.paymentMethod } : {}),
        ...(dto.paymentAccount !== undefined ? { paymentAccount: dto.paymentAccount } : {}),
        ...(dto.idCardNumber !== undefined ? { idCardNumber: dto.idCardNumber } : {}),
        ...(dto.socialSecurityNumber !== undefined ? { socialSecurityNumber: dto.socialSecurityNumber } : {}),
        ...(dto.emergencyContact !== undefined ? { emergencyContact: dto.emergencyContact } : {}),
        ...(dto.workDays !== undefined ? { workDays: dto.workDays } : {}),
        ...(dto.shiftStart !== undefined ? { shiftStart: dto.shiftStart } : {}),
        ...(dto.shiftEnd !== undefined ? { shiftEnd: dto.shiftEnd } : {}),
        ...(dto.lateToleranceMinutes !== undefined ? { lateToleranceMinutes: dto.lateToleranceMinutes } : {}),
        ...(dto.salesTarget !== undefined ? { salesTarget: dto.salesTarget } : {}),
        ...(dto.boundDeviceId !== undefined ? { boundDeviceId: dto.boundDeviceId } : {}),
      },
      include: {
        shop: { select: { name: true } },
        user: { select: { id: true, username: true, role: true, isActive: true } },
      },
    });

    return this.format(updated);
  }

  /**
   * Liste les comptes User actifs qui n'ont pas encore de fiche EmployeeProfile.
   * Si shopId est fourni, filtre sur les utilisateurs ayant accès à cette boutique (UserShopAccess).
   */
  async findUnlinkedUsers(shopId?: string) {
    const existingProfiles = await this.employeeRepo.findMany({
      where: { userId: { not: null } },
      select: { userId: true },
    });
    const linkedUserIds = existingProfiles.map((p: any) => p.userId).filter(Boolean);

    const where: Record<string, any> = {
      isActive: true,
      ...(linkedUserIds.length > 0 ? { id: { notIn: linkedUserIds } } : {}),
      ...(shopId ? { shopAccesses: { some: { shopId } } } : {}),
    };

    const users = await this.prisma.user.findMany({
      where,
      select: {
        id: true,
        username: true,
        name: true,
        phone: true,
        email: true,
        role: true,
        shopAccesses: { select: { shopId: true, roleInShop: true } },
      },
      orderBy: { name: 'asc' },
    });

    return users;
  }

  /**
   * Importe en 1 clic tous les utilisateurs actifs d'une boutique qui n'ont pas encore de fiche RH.
   */
  async syncFromUsers(shopId: string, defaultBaseSalary = 0) {
    const shop = await this.prisma.shop.findUnique({ where: { id: shopId }, select: { id: true, name: true } });
    if (!shop) throw new NotFoundException(`Boutique "${shopId}" introuvable.`);

    const unlinked = await this.findUnlinkedUsers(shopId);
    const ROLE_TITLES: Record<string, string> = {
      SUPER_ADMIN: 'Administrateur Général',
      ADMIN: 'Administrateur',
      MANAGER: 'Gérant',
      CASHIER: 'Caissier',
      AUDITOR: 'Auditeur',
    };

    const created: any[] = [];
    for (const u of unlinked) {
      const roleInShop = u.shopAccesses.find((a) => a.shopId === shopId)?.roleInShop ?? u.role;
      const emp = await this.employeeRepo.create({
        data: {
          shopId,
          userId: u.id,
          fullName: u.name || u.username,
          phone: u.phone ?? null,
          email: u.email ?? null,
          jobTitle: ROLE_TITLES[roleInShop] ?? 'Employé',
          contractType: 'CDI',
          baseSalary: defaultBaseSalary,
          workDays: [1, 2, 3, 4, 5, 6],
          shiftStart: '08:00',
          shiftEnd: '18:00',
          lateToleranceMinutes: 10,
        },
        include: {
          shop: { select: { name: true } },
          user: { select: { id: true, username: true, role: true, isActive: true } },
        },
      });
      created.push(this.format(emp));
    }

    return {
      shopId: shop.id,
      shopName: shop.name,
      createdCount: created.length,
      message:
        created.length > 0
          ? `${created.length} utilisateur(s) converti(s) en fiche(s) employé.`
          : 'Tous les utilisateurs de cette boutique ont déjà une fiche employé.',
      employees: created,
    };
  }
}
