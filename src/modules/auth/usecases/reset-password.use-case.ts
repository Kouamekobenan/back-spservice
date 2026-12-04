import { BadRequestException, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuthService } from '../services/auth.service';
import { PASSWORD_RESET_PURPOSE, passwordResetSecret } from './password-reset.util';

@Injectable()
export class ResetPasswordUseCase {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly authService: AuthService,
  ) {}

  async execute(token: string, newPassword: string): Promise<{ message: string }> {
    const invalid = () => new BadRequestException('Lien invalide ou expiré. Refaites une demande.');

    const decoded = this.jwtService.decode(token) as { sub?: string; purpose?: string } | null;
    if (!decoded?.sub || decoded.purpose !== PASSWORD_RESET_PURPOSE) throw invalid();

    const user = await this.prisma.user.findUnique({ where: { id: decoded.sub } });
    if (!user || !user.isActive) throw invalid();

    try {
      this.jwtService.verify(token, { secret: passwordResetSecret(user.passwordHash) });
    } catch {
      throw invalid();
    }

    const passwordHash = await this.authService.hashPassword(newPassword);
    await this.prisma.user.update({
      where: { id: user.id },
      // refreshToken à null : déconnecte les sessions existantes
      data: { passwordHash, refreshToken: null },
    });

    return { message: 'Mot de passe modifié avec succès. Vous pouvez vous connecter.' };
  }
}
