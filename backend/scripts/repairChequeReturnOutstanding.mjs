/**
 * A bounced receipt no longer pays its bills. Empire paid=Y must not keep
 * that bill off outstanding when no live receipt still covers it.
 *
 *   node backend/scripts/repairChequeReturnOutstanding.mjs
 */
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { PrismaClient } from '@prisma/client';
import { isChequeReturnedEntry } from '../constants/bankCashSeries.js';
import { releaseBouncedBillOutstanding, sameAccountName } from '../utils/orderBilling.js';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, '..', '.env') });
const prisma = new PrismaClient();

const entries = await prisma.bankEntry.findMany({
  where: { remarks: { contains: 'CHEQUE RETN' } },
  select: { userId: true, partyName: true, remarks: true, billAllocations: true, amount: true }
});
const byUser = new Map();
const ordersByUser = new Map();
for (const entry of entries) {
  if (!isChequeReturnedEntry(entry)) continue;
  const list = byUser.get(entry.userId) || [];
  if (Array.isArray(entry.billAllocations) && entry.billAllocations.length) {
    list.push(...entry.billAllocations);
  } else {
    if (!ordersByUser.has(entry.userId)) {
      ordersByUser.set(entry.userId, await prisma.order.findMany({
        where: { userId: entry.userId },
        select: { id: true, typeBillNumber: true, transactionType: true, buyerName: true, einvoiceRaw: true }
      }));
    }
    const orders = ordersByUser.get(entry.userId);
    const partyOrders = orders.filter(order => sameAccountName(order.buyerName, entry.partyName)
      && !/CHALLAN/i.test(String(order.transactionType || '')));
    const nos = String(entry.remarks || '').match(/BILL NOS\.\s*(.+)$/i);
    if (nos) {
      for (const token of nos[1].split(',')) {
        const printed = token.replace(/\*/g, '').replace(/\/[A-Z]+$/i, '').trim();
        const hit = partyOrders.find(order => String(order.typeBillNumber) === printed || String(Number(order.typeBillNumber) % 100000) === printed);
        if (hit) list.push({ billId: hit.id, billType: 'order' });
      }
    } else {
      const amount = Math.round(Number(entry.amount) || 0);
      const hits = partyOrders.filter(order => {
        const stamped = Number(order.einvoiceRaw?.saleCredit) || 0;
        return stamped > 0 && Math.round(stamped) === amount;
      });
      if (hits.length === 1) list.push({ billId: hits[0].id, billType: 'order' });
    }
  }
  byUser.set(entry.userId, list);
}
const released = [];
for (const [userId, allocations] of byUser) {
  const rows = await releaseBouncedBillOutstanding(prisma, userId, allocations);
  released.push(...rows);
}
console.log(JSON.stringify({ users: byUser.size, released }, null, 2));
await prisma.$disconnect();
