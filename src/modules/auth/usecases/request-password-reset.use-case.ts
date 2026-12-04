import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../../prisma/prisma.service';
import { MailService } from '../../mail/mail.service';
import {
  PASSWORD_RESET_PURPOSE,
  PASSWORD_RESET_TTL_MINUTES,
  passwordResetSecret,
} from './password-reset.util';

const caseInsensitive = () =>
  process.env.DATABASE_PROVIDER === 'sqlite' ? {} : { mode: 'insensitive' as const };

const MAX_REQUESTS_PER_HOUR = 3;

@Injectable()
export class RequestPasswordResetUseCase {
  private readonly logger = new Logger(RequestPasswordResetUseCase.name);
  private readonly attempts = new Map<string, number[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly mailService: MailService,
  ) {}

  // Réponse volontairement identique que le compte existe ou non (anti-énumération)
  private readonly genericResponse = {
    message: 'Si un compte correspond à cet email, un lien de réinitialisation vient de lui être envoyé.',
  };

  async execute(email: string): Promise<{ message: string }> {
    const key = (email ?? '').trim().toLowerCase();
    if (!key || this.isRateLimited(key)) return this.genericResponse;

    try {
      const user = await this.prisma.user.findFirst({
        where: { isActive: true, email: { equals: key, ...caseInsensitive() } },
      });
      if (!user || !user.email) return this.genericResponse;

      const token = this.jwtService.sign(
        { sub: user.id, purpose: PASSWORD_RESET_PURPOSE },
        {
          secret: passwordResetSecret(user.passwordHash),
          expiresIn: `${PASSWORD_RESET_TTL_MINUTES}m`,
        },
      );

      const base = (process.env.FRONTEND_URL ?? 'https://stockpro-delta.vercel.app').replace(/\/$/, '');
      const resetUrl = `${base}/reset-password?token=${encodeURIComponent(token)}`;

      await this.mailService.sendResetPasswordMail({
        to: user.email,
        name: user.name,
        resetUrl,
        expiresInMinutes: PASSWORD_RESET_TTL_MINUTES,
      });
    } catch (err: any) {
      this.logger.error(`Échec demande de réinitialisation : ${err?.message ?? err}`);
    }
    return this.genericResponse;
  }

  private isRateLimited(key: string): boolean {
    const now = Date.now();
    const recent = (this.attempts.get(key) ?? []).filter((t) => now - t < 60 * 60 * 1000);
    if (recent.length >= MAX_REQUESTS_PER_HOUR) {
      this.attempts.set(key, recent);
      return true;
    }
    recent.push(now);
    this.attempts.set(key, recent);
    return false;
  }
}
