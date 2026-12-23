/**
 * MASTER.EMAIL is the account email. The first export selected it, but the
 * account tables had no email column, so To stayed blank on a mailed voucher.
 * Fills an empty customer.email and supplier.email. An email already typed stays.
 *
 *   node backend/scripts/repairPartyEmail.mjs
 *   EMAIL_TSV defaults to %TEMP%\poonam-email.tsv
 */
import dotenv from 'dotenv';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { PrismaClient } from '@prisma/client';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, '..', '.env') });

const LOGIN = 'poonamcreation1012@gmail.com';
const tsvPath = process.env.EMAIL_TSV || path.join(os.tmpdir(), 'poonam-email.tsv');
const prisma = new PrismaClient();

function normName(value) {
  return String(value || '')
    .replace(/\s*\.\s*/g, '.')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

function emailOf(value) {
  const email = String(value || '').trim().toLowerCase();
  return email.includes('@') ? email : '';
}

function readMaster() {
  const lines = fs.readFileSync(tsvPath, 'utf8').split(/\r?\n/).filter(line => line.length);
  const headers = lines[0].split('\t').map(header => header.trim());
  const map = new Map();
  for (const line of lines.slice(1)) {
    const cells = line.split('\t');
    const row = Object.fromEntries(headers.map((header, index) => [header, cells[index] || '']));
    const name = normName(row.NAME);
    const email = emailOf(row.EMAIL);
    if (name && email && !map.has(name)) map.set(name, email);
  }
  return map;
}

const emails = readMaster();
const user = await prisma.user.findUnique({ where: { email: LOGIN } });
if (!user) throw new Error('Company login was not found.');

let filled = 0;
const [customers, suppliers] = await Promise.all([
  prisma.customer.findMany({ where: { userId: user.id }, select: { id: true, organizationName: true, email: true } }),
  prisma.supplier.findMany({ where: { userId: user.id }, select: { id: true, name: true, email: true } })
]);

for (const row of customers) {
  const email = emails.get(normName(row.organizationName));
  if (!email || row.email) continue;
  await prisma.customer.update({ where: { id: row.id }, data: { email } });
  filled += 1;
}
for (const row of suppliers) {
  const email = emails.get(normName(row.name));
  if (!email || row.email) continue;
  await prisma.supplier.update({ where: { id: row.id }, data: { email } });
  filled += 1;
}

console.log(`Master emails ${emails.size}. Filled ${filled} empty accounts.`);
await prisma.$disconnect();
