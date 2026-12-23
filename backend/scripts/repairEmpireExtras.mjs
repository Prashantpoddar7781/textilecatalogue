/**
 * Stamp Empire IRN / ack / QR, and bring in haste, transport, parcel labels
 * and opening finish stock. Live books are not wiped. A bill that already
 * has an IRN stays. A master name already saved stays.
 *
 *   powershell -File backend/scripts/exportEmpirePoonam.ps1 -MdbPath "...\BACKUP.MDB" -OutDir "$env:TEMP\poonam-empire-22dec"
 *   $env:EMPIRE_EXPORT_DIR = "$env:TEMP\poonam-empire-22dec"
 *   node backend/scripts/repairEmpireExtras.mjs
 */
import dotenv from 'dotenv';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { PrismaClient } from '@prisma/client';
import { applyEmpireEinvoice } from '../utils/empireEinvoice.js';
import { applyEmpireMasters } from '../utils/empireMasters.js';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, '..', '.env') });

const LOGIN = 'poonamcreation1012@gmail.com';
const EXPORT_DIR = process.env.EMPIRE_EXPORT_DIR || path.join(os.tmpdir(), 'poonam-empire-22dec');
const prisma = new PrismaClient();

function readTsv(name) {
  const file = path.join(EXPORT_DIR, `${name}.tsv`);
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(line => line.length);
  if (!lines.length) return [];
  const headers = lines[0].split('\t');
  return lines.slice(1).map(line => {
    const cols = line.split('\t');
    const row = {};
    headers.forEach((header, index) => { row[header] = cols[index] ?? ''; });
    return row;
  });
}

async function main() {
  const user = await prisma.user.findFirst({ where: { email: LOGIN }, select: { id: true } });
  if (!user) throw new Error('Poonam company was not found');
  const einv = readTsv('bills_einv');
  const bills = readTsv('bills');
  const irn = await applyEmpireEinvoice(prisma, user.id, einv, bills);
  const masters = await applyEmpireMasters(prisma, user.id, {
    haste: readTsv('haste'),
    transports: readTsv('transports'),
    labels: readTsv('labels'),
    qopstock: readTsv('qopstock')
  });
  const filled = await prisma.order.count({
    where: { userId: user.id, manualType: 'erp_sales', einvoiceIrn: { not: null } }
  });
  const notes = await prisma.creditDebitNote.count({
    where: { userId: user.id, einvoiceIrn: { not: null } }
  });
  console.log(JSON.stringify({ irn, masters, liveOrderIrn: filled, liveNoteIrn: notes }, null, 2));
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
}).then(async () => {
  await prisma.$disconnect();
});
