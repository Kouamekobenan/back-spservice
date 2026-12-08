import { Injectable } from '@nestjs/common';
import { getBrowser } from '../../../common/print/browser.pool.js';

export interface PayslipPrintContext {
  payslip: any;
  employee: any;
  shop: {
    name: string;
    address: string | null;
    phone: string | null;
    email: string | null;
    taxId: string | null;
    currency: string;
  };
}

const fmt = (n: number, currency = 'XOF') =>
  new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(Math.round(Number(n) || 0));

const PAYMENT_LABELS: Record<string, string> = {
  CASH: 'Espèces',
  MOBILE_MONEY: 'Mobile Money',
  BANK_TRANSFER: 'Virement bancaire',
};

const STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Brouillon',
  VALIDATED: 'Validé',
  PAID: 'Payé',
};

@Injectable()
export class PayslipPdfGenerator {
  async generate(ctx: PayslipPrintContext): Promise<Buffer> {
    const html = this.buildHtml(ctx);
    const browser = await getBrowser();
    const page = await browser.newPage();
    try {
      await page.setContent(html, { waitUntil: 'domcontentloaded' });
      const pdfBytes = await page.pdf({
        format: 'A4',
        printBackground: true,
        margin: { top: '16mm', right: '14mm', bottom: '16mm', left: '14mm' },
      });
      return Buffer.from(pdfBytes);
    } finally {
      await page.close();
    }
  }

  private buildHtml(ctx: PayslipPrintContext): string {
    const { payslip, employee, shop } = ctx;
    const cur = shop.currency || 'XOF';
    const earnings = [
      { label: 'Salaire mensuel de base', amount: Number(payslip.baseSalary) },
      { label: 'Indemnité de transport', amount: Number(payslip.transportAllowance) },
      { label: 'Indemnité de logement', amount: Number(payslip.housingAllowance) },
      { label: 'Primes & Commissions', amount: Number(payslip.bonusAmount) },
      { label: 'Heures supplémentaires', amount: Number(payslip.overtimeAmount) },
    ].filter((r) => r.amount > 0);

    const deductions = [
      {
        label: `Retenue absences non payées (${Number(payslip.unpaidAbsenceDays)} j)`,
        amount: Number(payslip.absenceDeduction),
      },
      { label: 'Déduction avances sur salaire', amount: Number(payslip.advanceDeduction) },
      { label: 'Autres retenues', amount: Number(payslip.otherDeduction) },
    ].filter((r) => r.amount > 0);

    const rowsHtml = [
      ...earnings.map(
        (e) => `<tr><td>${e.label}</td><td class="text-right text-green">+ ${fmt(e.amount, cur)}</td><td class="text-right">—</td></tr>`,
      ),
      ...deductions.map(
        (d) => `<tr><td>${d.label}</td><td class="text-right">—</td><td class="text-right text-red">- ${fmt(d.amount, cur)}</td></tr>`,
      ),
    ].join('');

    const totalDeductions =
      Number(payslip.absenceDeduction) +
      Number(payslip.advanceDeduction) +
      Number(payslip.otherDeduction);

    return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <title>Bulletin de Paie ${payslip.payslipNumber}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: 'Helvetica Neue', Arial, sans-serif; font-size: 11px; color: #1e293b; background: #fff; }
    .header { display: flex; justify-content: space-between; border-bottom: 3px solid #0f172a; padding-bottom: 16px; margin-bottom: 20px; }
    .shop-name { font-size: 20px; font-weight: 800; color: #0f172a; }
    .shop-meta { font-size: 10px; color: #475569; margin-top: 4px; line-height: 1.5; }
    .doc-box { text-align: right; }
    .doc-title { font-size: 18px; font-weight: 800; color: #0f172a; text-transform: uppercase; }
    .doc-sub { font-size: 11px; color: #1d4ed8; font-weight: 700; margin-top: 4px; }
    .doc-meta { font-size: 10px; color: #64748b; margin-top: 4px; line-height: 1.5; }
    .grid { display: flex; gap: 16px; margin-bottom: 20px; }
    .card { flex: 1; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; }
    .card-title { font-size: 9px; font-weight: 700; text-transform: uppercase; color: #64748b; margin-bottom: 6px; }
    .card-name { font-size: 13px; font-weight: 700; color: #0f172a; margin-bottom: 4px; }
    .card-line { font-size: 10px; color: #475569; line-height: 1.5; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 18px; }
    th { background: #0f172a; color: #fff; padding: 9px 10px; text-align: left; font-size: 9.5px; text-transform: uppercase; }
    td { padding: 9px 10px; border-bottom: 1px solid #e2e8f0; font-size: 10.5px; }
    tr:nth-child(even) td { background: #f8fafc; }
    .text-right { text-align: right; }
    .text-green { color: #15803d; font-weight: 600; }
    .text-red { color: #dc2626; font-weight: 600; }
    .totals { display: flex; justify-content: flex-end; margin-bottom: 24px; }
    .totals-box { width: 290px; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; }
    .t-row { display: flex; justify-content: space-between; padding: 8px 14px; border-bottom: 1px solid #e2e8f0; font-size: 11px; }
    .t-net { background: #0f172a; color: #fff; font-size: 14px; font-weight: 800; border-bottom: none; padding: 12px 14px; }
    .notes { background: #f8fafc; border-left: 3px solid #3b82f6; padding: 10px 14px; font-size: 10px; color: #334155; margin-bottom: 24px; }
    .sigs { display: flex; gap: 36px; margin-top: 24px; }
    .sig { flex: 1; border: 1px dashed #cbd5e1; border-radius: 8px; padding: 12px; height: 85px; font-size: 9.5px; color: #475569; font-weight: 700; }
    .footer { margin-top: 28px; border-top: 1px solid #e2e8f0; padding-top: 10px; text-align: center; font-size: 9px; color: #94a3b8; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="shop-name">${shop.name}</div>
      <div class="shop-meta">
        ${shop.address ? `<div>${shop.address}</div>` : ''}
        ${shop.phone ? `<div>Tél : ${shop.phone}</div>` : ''}
        ${shop.taxId ? `<div>N° Fiscal / RCCM : ${shop.taxId}</div>` : ''}
      </div>
    </div>
    <div class="doc-box">
      <div class="doc-title">Bulletin de Paie</div>
      <div class="doc-sub">Période : ${payslip.period}</div>
      <div class="doc-meta">
        <div>N° ${payslip.payslipNumber}</div>
        <div>Statut : <strong>${STATUS_LABELS[payslip.status] ?? payslip.status}</strong></div>
      </div>
    </div>
  </div>

  <div class="grid">
    <div class="card">
      <div class="card-title">Salarié</div>
      <div class="card-name">${employee.fullName}</div>
      <div class="card-line">
        <div>Poste : <strong>${employee.jobTitle}</strong> (${employee.contractType})</div>
        ${employee.phone ? `<div>Tél : ${employee.phone}</div>` : ''}
        ${employee.idCardNumber ? `<div>Pièce d'identité : ${employee.idCardNumber}</div>` : ''}
      </div>
    </div>
    <div class="card">
      <div class="card-title">Activité & Règlement</div>
      <div class="card-line">
        <div>Jours pointés présents : <strong>${payslip.workedDays} j</strong></div>
        <div>Retards cumulés : <strong>${payslip.lateMinutes} min</strong></div>
        <div>Heures sup. : <strong>${Math.round((payslip.overtimeMinutes / 60) * 10) / 10} h</strong></div>
        <div>Mode de paiement : <strong>${PAYMENT_LABELS[payslip.paymentMethod] ?? payslip.paymentMethod}</strong>${employee.paymentAccount ? ` (${employee.paymentAccount})` : ''}</div>
      </div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th>Rubrique</th>
        <th class="text-right" style="width:140px;">Gains</th>
        <th class="text-right" style="width:140px;">Retenues</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>

  <div class="totals">
    <div class="totals-box">
      <div class="t-row"><span>Total Gains (Brut simplifié)</span><strong>${fmt(payslip.grossSalary, cur)}</strong></div>
      <div class="t-row"><span>Total Retenues & Avances</span><strong>- ${fmt(totalDeductions, cur)}</strong></div>
      <div class="t-row t-net"><span>NET À PAYER</span><span>${fmt(payslip.netSalary, cur)}</span></div>
    </div>
  </div>

  ${payslip.notes ? `<div class="notes"><strong>Notes :</strong> ${payslip.notes}</div>` : ''}

  <div class="sigs">
    <div class="sig">Cachet & Signature Employeur (${shop.name})</div>
    <div class="sig">Signature de l'Employé (Reçu pour solde de la période)</div>
  </div>

  <div class="footer">
    Bulletin de paie simplifié généré par SP Service — Conservez ce document sans limitation de durée.
  </div>
</body>
</html>`;
  }
}
