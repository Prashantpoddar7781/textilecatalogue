/**
 * Starting bank reconciliation for the books already here.
 * A bank or NBFC voucher dated before 1 Dec 2026 is matched on its own date.
 * Two HDFC payments stay unmatched: 719 KAIRAVADE ENTERPRISE of 4,267 on 7 Nov 2026,
 * and 770 NENCY FASHION of 6,974 on 30 Nov 2026. December and later stay unmatched.
 * A date already typed is left as it is.
 *
 *   node backend/scripts/repairBankRecon.mjs
 */
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { Prisma, PrismaClient } from '@prisma/client';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, '..', '.env') });

const EMAIL = 'poonamcreation1012@gmail.com';
const CUTOFF = new Date('2026-12-01T00:00:00+05:30');
const prisma = new PrismaClient();

function isBank(accountType) {
  const type = String(accountType || '').trim().toUpperCase();
  return type === 'BANK' || type.includes('NBFC');
}

await prisma.$executeRawUnsafe('ALTER TABLE "BankEntry" ADD COLUMN IF NOT EXISTS "reconDate" TIMESTAMP(3)');

const user = await prisma.user.findFirst({ where: { email: EMAIL }, select: { id: true } });
if (!user) throw new Error(`No user ${EMAIL}`);

const [suppliers, customers] = await Promise.all([
  prisma.supplier.findMany({ where: { userId: user.id }, select: { name: true, accountType: true } }),
  prisma.customer.findMany({ where: { userId: user.id }, select: { organizationName: true, accountType: true } })
]);
const bankNames = [
  ...suppliers.filter(row => isBank(row.accountType)).map(row => row.name),
  ...customers.filter(row => isBank(row.accountType)).map(row => row.organizationName)
].map(name => String(name || '').trim()).filter(Boolean);
const keys = [...new Set(bankNames.map(name => name.toLowerCase()))];
console.log('bank accounts', bankNames.join(', ') || '(none)');
if (!keys.length) throw new Error('No bank or NBFC account.');

const exceptions = await prisma.bankEntry.findMany({
  where: {
    userId: user.id,
    OR: [
      { voucherNumber: '719', partyName: { contains: 'KAIRAVADE', mode: 'insensitive' }, amount: { gte: 4266, lte: 4268 } },
      { voucherNumber: '770', partyName: { contains: 'NENCY', mode: 'insensitive' }, amount: { gte: 6973, lte: 6975 } }
    ]
  },
  select: { id: true, voucherNumber: true, partyName: true, amount: true, entryDate: true, bankName: true }
});
if (exceptions.length !== 2) {
  console.log(exceptions);
  throw new Error(`Expected the two unmatched November payments, found ${exceptions.length}.`);
}
for (const row of exceptions) {
  console.log('leave open', row.entryDate.toISOString().slice(0, 10), row.voucherNumber, row.amount, row.bankName, row.partyName);
}

const updated = await prisma.$executeRaw`
  UPDATE "BankEntry"
  SET "reconDate" = "entryDate"
  WHERE "userId" = ${user.id}
    AND "reconDate" IS NULL
    AND "entryDate" < ${CUTOFF}
    AND lower(btrim("bankName")) IN (${Prisma.join(keys)})
    AND "id" NOT IN (${Prisma.join(exceptions.map(row => row.id))})
`;
console.log('matched', updated);

const open = await prisma.$queryRaw`
  SELECT COUNT(*)::int AS count
  FROM "BankEntry"
  WHERE "userId" = ${user.id}
    AND "reconDate" IS NULL
    AND lower(btrim("bankName")) IN (${Prisma.join(keys)})
`;
console.log('still unmatched', open[0].count);
await prisma.$disconnect();
