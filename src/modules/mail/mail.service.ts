import { Injectable, Logger } from '@nestjs/common';
import { MailerService } from '@nestjs-modules/mailer';
import * as Handlebars from 'handlebars';
import { readFileSync } from 'fs';
import { join } from 'path';

export interface WelcomeMailOptions {
  to: string;
  name: string;
  shopName: string;
  role: string;
}

export interface ResetPasswordMailOptions {
  to: string;
  name: string;
  resetUrl: string;
  expiresInMinutes: number;
}

export interface LowStockAlertMailOptions {
  to: string;
  shopName: string;
  products: { name: string; currentStock: number; unit: string }[];
}

export interface SaleReceiptMailOptions {
  to: string;
  customerName: string;
  shopName: string;
  receiptNumber: string;
  items: { name: string; qty: number; unitPrice: number; total: number }[];
  totalAmount: number;
  paymentMethod: string;
  date: string;
  /** Reste à payer (vente partiellement payée / à crédit) */
  balanceDue?: number;
}

export interface QuoteMailOptions {
  to: string;
  customerName: string;
  shopName: string;
  shopPhone?: string | null;
  quoteNumber: string;
  totalAmount: number;
  validUntil?: string | null;
  message?: string | null;
  pdf: Buffer;
  filename: string;
}

export interface DebtReminderMailOptions {
  to: string;
  customerName: string;
  shopName: string;
  shopPhone?: string | null;
  totalDebt: number;
  lastPaymentDate?: string | null;
  message?: string | null;
}

export interface PayslipMailOptions {
  to: string;
  employeeName: string;
  shopName: string;
  period: string;
  payslipNumber: string;
  netSalary: number;
  paymentMethod: string;
  pdf: Buffer;
  filename: string;
}

export interface DiscountAlertMailOptions {
  to: string;
  shopName: string;
  receiptNumber: string;
  cashierName: string;
  beneficiaryName: string;
  beneficiaryPhone?: string | null;
  discountReason: string;
  totalDiscount: number;
  grossAmount: number;
  totalAmount: number;
  discountPct: number;
  date: string;
}

export interface SystemHealthAlertMailOptions {
  to: string;
  overallStatus: string;
  healthScore: number;
  environment: string;
  dbSizeMb: string;
  ramRssMb: number;
  alerts: Array<{
    severity: string;
    code: string;
    message: string;
    recommendation: string;
  }>;
  checkedAt: string;
}

interface InternalMailPayload {
  to: string;
  subject: string;
  template: string;
  context: Record<string, any>;
  attachments?: Array<{ filename: string; content: Buffer; contentType: string }>;
}

const fmtMoney = (n: number) => Math.round(Number(n) || 0).toLocaleString('fr-FR');

// Instance Handlebars dédiée pour l'envoi via l'API HTTP Brevo (port 443)
const hbs = Handlebars.create();
hbs.registerHelper('gt', (a: number, b: number) => a > b);
hbs.registerHelper('lt', (a: number, b: number) => a < b);
hbs.registerHelper('gte', (a: number, b: number) => a >= b);
hbs.registerHelper('lte', (a: number, b: number) => a <= b);
hbs.registerHelper('eq', (a: any, b: any) => a === b);

function parseFromHeader(rawFrom?: string): { name?: string; email: string } {
  const cleaned = (rawFrom ?? '').trim().replace(/^["']|["']$/g, '');
  const match = cleaned.match(/^(.*)<([^>]+)>$/);
  if (match) {
    const name = match[1].trim().replace(/^["']|["']$/g, '');
    const email = match[2].trim();
    return name ? { name, email } : { email };
  }
  return { email: cleaned };
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly templateCache = new Map<string, Handlebars.TemplateDelegate>();

  constructor(private readonly mailer: MailerService) {}

  private renderTemplate(templateName: string, context: Record<string, any>): string {
    let compiled = this.templateCache.get(templateName);
    if (!compiled) {
      const filePath = join(__dirname, 'templates', `${templateName}.hbs`);
      const source = readFileSync(filePath, 'utf-8');
      compiled = hbs.compile(source);
      this.templateCache.set(templateName, compiled);
    }
    return compiled(context);
  }

  /**
   * Envoie le mail via l'API HTTP Brevo (port 443, jamais bloqué par Render)
   * si BREVO_API_KEY est configurée, sinon bascule automatiquement sur SMTP (nodemailer).
   */
  private async deliver(payload: InternalMailPayload): Promise<void> {
    const brevoApiKey = process.env.BREVO_API_KEY?.trim();

    if (brevoApiKey) {
      const htmlContent = this.renderTemplate(payload.template, payload.context);
      const sender = parseFromHeader(process.env.MAIL_FROM);
      if (!sender.email) {
        throw new Error('MAIL_FROM est manquant pour envoyer via l\'API Brevo');
      }

      const body: Record<string, any> = {
        sender,
        to: [{ email: payload.to }],
        subject: payload.subject,
        htmlContent,
      };

      if (payload.attachments?.length) {
        body.attachment = payload.attachments.map((att) => ({
          name: att.filename,
          content: att.content.toString('base64'),
        }));
      }

      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': brevoApiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`Brevo API error (${res.status}): ${errText}`);
      }
      return;
    }

    // Fallback SMTP classique (nodemailer)
    await this.mailer.sendMail({
      to: payload.to,
      subject: payload.subject,
      template: payload.template,
      context: payload.context,
      ...(payload.attachments?.length ? { attachments: payload.attachments } : {}),
    });
  }

  async sendWelcomeMail(options: WelcomeMailOptions): Promise<void> {
    try {
      await this.deliver({
        to: options.to,
        subject: `Bienvenue sur SP Service — ${options.shopName}`,
        template: 'welcome/welcome',
        context: {
          name: options.name,
          shopName: options.shopName,
          role: options.role,
          year: new Date().getFullYear(),
        },
      });
    } catch (error) {
      this.logger.error(`Échec envoi welcome mail à ${options.to}`, error);
      throw error;
    }
  }

  async sendResetPasswordMail(options: ResetPasswordMailOptions): Promise<void> {
    try {
      await this.deliver({
        to: options.to,
        subject: 'SP Service — Réinitialisation de mot de passe',
        template: 'reset-password/reset-password',
        context: {
          name: options.name,
          resetUrl: options.resetUrl,
          expiresInMinutes: options.expiresInMinutes,
          year: new Date().getFullYear(),
        },
      });
    } catch (error) {
      this.logger.error(`Échec envoi reset-password à ${options.to}`, error);
      throw error;
    }
  }

  async sendLowStockAlert(options: LowStockAlertMailOptions): Promise<void> {
    try {
      await this.deliver({
        to: options.to,
        subject: `[Alerte Stock] ${options.shopName} — Produits en rupture`,
        template: 'low-stock/low-stock',
        context: {
          shopName: options.shopName,
          products: options.products,
          count: options.products.length,
          date: new Date().toLocaleDateString('fr-FR'),
          year: new Date().getFullYear(),
        },
      });
    } catch (error) {
      this.logger.error(`Échec envoi low-stock alert`, error);
      throw error;
    }
  }

  async sendSaleReceipt(options: SaleReceiptMailOptions): Promise<void> {
    try {
      await this.deliver({
        to: options.to,
        subject: `Reçu #${options.receiptNumber} — ${options.shopName}`,
        template: 'sale-receipt/sale-receipt',
        context: {
          customerName: options.customerName,
          shopName: options.shopName,
          receiptNumber: options.receiptNumber,
          items: options.items.map((i) => ({
            name: i.name,
            qty: i.qty,
            unitPrice: fmtMoney(i.unitPrice),
            total: fmtMoney(i.total),
          })),
          totalAmount: fmtMoney(options.totalAmount),
          paymentMethod: options.paymentMethod,
          balanceDue: options.balanceDue && options.balanceDue > 0 ? fmtMoney(options.balanceDue) : '',
          date: options.date,
          year: new Date().getFullYear(),
        },
      });
    } catch (error) {
      this.logger.error(`Échec envoi reçu vente #${options.receiptNumber}`, error);
      throw error;
    }
  }

  async sendQuoteMail(options: QuoteMailOptions): Promise<void> {
    try {
      await this.deliver({
        to: options.to,
        subject: `Devis ${options.quoteNumber} — ${options.shopName}`,
        template: 'quote/quote',
        context: {
          customerName: options.customerName,
          shopName: options.shopName,
          shopPhone: options.shopPhone ?? '',
          quoteNumber: options.quoteNumber,
          totalAmount: fmtMoney(options.totalAmount),
          validUntil: options.validUntil ?? '',
          message: options.message ?? '',
          year: new Date().getFullYear(),
        },
        attachments: [
          { filename: options.filename, content: options.pdf, contentType: 'application/pdf' },
        ],
      });
    } catch (error) {
      this.logger.error(`Échec envoi devis ${options.quoteNumber} à ${options.to}`, error);
      throw error;
    }
  }

  async sendDebtReminder(options: DebtReminderMailOptions): Promise<void> {
    try {
      await this.deliver({
        to: options.to,
        subject: `Rappel de paiement — ${options.shopName}`,
        template: 'debt-reminder/debt-reminder',
        context: {
          customerName: options.customerName,
          shopName: options.shopName,
          shopPhone: options.shopPhone ?? '',
          totalDebt: fmtMoney(options.totalDebt),
          lastPaymentDate: options.lastPaymentDate ?? '',
          message: options.message ?? '',
          year: new Date().getFullYear(),
        },
      });
    } catch (error) {
      this.logger.error(`Échec envoi rappel crédit à ${options.to}`, error);
      throw error;
    }
  }

  async sendReportMail(options: { to: string; subject: string; template: string; context: Record<string, any> }): Promise<void> {
    try {
      await this.deliver({
        to: options.to,
        subject: options.subject,
        template: options.template,
        context: options.context,
      });
    } catch (error) {
      this.logger.error(`Échec envoi rapport à ${options.to}`, error);
      throw error;
    }
  }

  async sendPayslipMail(options: PayslipMailOptions): Promise<void> {
    try {
      await this.deliver({
        to: options.to,
        subject: `Bulletin de Paie ${options.period} — ${options.shopName}`,
        template: 'payslip/payslip',
        context: {
          employeeName: options.employeeName,
          shopName: options.shopName,
          period: options.period,
          payslipNumber: options.payslipNumber,
          netSalary: fmtMoney(options.netSalary),
          paymentMethod: options.paymentMethod,
          year: new Date().getFullYear(),
        },
        attachments: [
          { filename: options.filename, content: options.pdf, contentType: 'application/pdf' },
        ],
      });
    } catch (error) {
      this.logger.error(`Échec envoi bulletin de paie ${options.payslipNumber} à ${options.to}`, error);
      throw error;
    }
  }

  async sendDiscountAlert(options: DiscountAlertMailOptions): Promise<void> {
    try {
      await this.deliver({
        to: options.to,
        subject: `[Alerte Remise] ${fmtMoney(options.totalDiscount)} FCFA — ${options.shopName} (${options.cashierName})`,
        template: 'discount-alert/discount-alert',
        context: {
          shopName: options.shopName,
          receiptNumber: options.receiptNumber,
          cashierName: options.cashierName,
          beneficiaryName: options.beneficiaryName,
          beneficiaryPhone: options.beneficiaryPhone ?? '',
          discountReason: options.discountReason,
          totalDiscount: fmtMoney(options.totalDiscount),
          grossAmount: fmtMoney(options.grossAmount),
          totalAmount: fmtMoney(options.totalAmount),
          discountPct: options.discountPct,
          date: options.date,
          year: new Date().getFullYear(),
        },
      });
    } catch (error) {
      this.logger.error(`Échec envoi alerte remise #${options.receiptNumber} à ${options.to}`, error);
      throw error;
    }
  }

  async sendSystemHealthAlert(options: SystemHealthAlertMailOptions): Promise<void> {
    try {
      await this.deliver({
        to: options.to,
        subject: `[Santé Système — ${options.overallStatus}] Score ${options.healthScore}/100 (${options.alerts.length} alerte(s))`,
        template: 'system-health-alert/system-health-alert',
        context: {
          overallStatus: options.overallStatus,
          healthScore: options.healthScore,
          environment: options.environment,
          dbSizeMb: options.dbSizeMb,
          ramRssMb: options.ramRssMb,
          alerts: options.alerts,
          checkedAt: options.checkedAt,
          year: new Date().getFullYear(),
        },
      });
    } catch (error) {
      this.logger.error(`Échec envoi alerte santé système à ${options.to}`, error);
      throw error;
    }
  }
}
