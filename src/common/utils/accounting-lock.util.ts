import { ForbiddenException } from '@nestjs/common';

/**
 * Vérifie que la période comptable (YYYY-MM) correspondant à `date`
 * n'est pas clôturée pour `shopId`.
 * Lève une ForbiddenException si la période est verrouillée.
 */
export async function assertAccountingPeriodOpen(
  prisma: any,
  shopId: string | null | undefined,
  date: Date | string | null | undefined,
): Promise<void> {
  if (!prisma || !shopId || !date) return;
  const lockModel = prisma.accountingPeriodLock;
  if (!lockModel) return;

  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return;

  const period = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  const lock = await lockModel.findUnique({
    where: { shopId_period: { shopId, period } },
    select: { id: true, lockedAt: true },
  });

  if (lock) {
    throw new ForbiddenException(
      `Période comptable ${period} clôturée depuis le ${new Date(lock.lockedAt).toLocaleDateString('fr-FR')}. Modification ou annulation rétroactive interdite.`,
    );
  }
}
