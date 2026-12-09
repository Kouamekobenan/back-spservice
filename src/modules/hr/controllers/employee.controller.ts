import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../auth/guards/role.guard.js';
import { ShopAccessGuard } from '../../auth/guards/shop-access.guard.js';
import { Roles } from '../../auth/decorators/roles.decorators.js';
import { EmployeeService } from '../services/employee.service.js';
import {
  CreateEmployeeDto,
  FilterEmployeeDto,
  SyncEmployeesFromUsersDto,
  UpdateEmployeeDto,
} from '../dtos/employee.dto.js';

@ApiTags('RH — Personnel (Employés)')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard, ShopAccessGuard)
@Controller('hr/employees')
export class EmployeeController {
  constructor(private readonly employeeService: EmployeeService) {}

  @Post()
  @Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
  @ApiOperation({ summary: 'Créer une fiche employé (salaire mensuel + planning)' })
  @ApiBody({ type: CreateEmployeeDto })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  create(@Body() dto: CreateEmployeeDto) {
    return this.employeeService.create(dto);
  }

  @Get('me')
  @ApiOperation({ summary: 'Consulter ma propre fiche employé (salaire, horaires, boutique)' })
  getMe(@Req() req: any) {
    const userId = req?.user?.userId ?? req?.user?.id;
    return this.employeeService.findByUserId(userId);
  }

  @Get('unlinked-users')
  @Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
  @ApiOperation({
    summary: 'Lister les utilisateurs existants qui n’ont pas encore de fiche employé',
    description: 'Utile pour lier un utilisateur existant ou prévisualiser avant import en 1 clic.',
  })
  findUnlinkedUsers(@Query('shopId') shopId?: string) {
    return this.employeeService.findUnlinkedUsers(shopId);
  }

  @Post('sync-from-users')
  @Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
  @ApiBody({ type: SyncEmployeesFromUsersDto })
  @ApiOperation({
    summary: 'Importer en 1 clic tous les utilisateurs existants d’une boutique en fiches employés',
    description:
      'Crée une fiche EmployeeProfile pour chaque User actif de la boutique sans fiche RH, sans toucher aux comptes existants.',
  })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  syncFromUsers(@Body() dto: SyncEmployeesFromUsersDto) {
    return this.employeeService.syncFromUsers(dto.shopId, dto.defaultBaseSalary ?? 0);
  }

  @Get()
  @Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
  @ApiOperation({ summary: 'Lister les employés (filtrable par boutique, statut, recherche)' })
  findAll(@Query() filters: FilterEmployeeDto) {
    return this.employeeService.findAll(filters);
  }

  @Get(':id')
  @Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
  @ApiParam({ name: 'id' })
  @ApiOperation({ summary: 'Détail d’une fiche employé' })
  findOne(@Param('id') id: string) {
    return this.employeeService.findById(id);
  }

  @Patch(':id')
  @Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
  @ApiParam({ name: 'id' })
  @ApiBody({ type: UpdateEmployeeDto })
  @ApiOperation({ summary: 'Modifier une fiche employé (salaire, planning, réinitialiser appareil...)' })
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  update(@Param('id') id: string, @Body() dto: UpdateEmployeeDto) {
    return this.employeeService.update(id, dto);
  }
}
