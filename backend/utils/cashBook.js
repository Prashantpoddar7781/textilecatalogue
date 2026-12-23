import { buildUnifiedPartyLedger } from './accountLedger.js';

function editPathOf(row) {
  if (row.sourceType === 'bank_entry' && row.sourceId) return `/erp/bank?edit=${row.sourceId}`;
  if (row.sourceType === 'journal_voucher' && row.sourceId) return `/erp/journal?edit=${row.sourceId}`;
  return '';
}

export async function buildCashBook(prisma, userId, { fromDate, toDate } = {}) {
  const ledger = await buildUnifiedPartyLedger(prisma, userId, {
    partyName: 'CASH A/C',
    fromDate: fromDate || null,
    toDate: toDate || null
  });
  const rows = (ledger?.ledger || []).map(row => ({
    id: row.id,
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    date: row.date,
    voucherNumber: row.voucherNumber || '',
    particulars: row.account || row.particulars || '',
    remarks: row.remarks || row.particulars || '',
    receipt: Number(row.debitAmount) || 0,
    payment: Number(row.creditAmount) || 0,
    runningBalance: Number(row.runningBalance) || 0,
    balanceType: row.balanceType || 'DR',
    editPath: editPathOf(row)
  }));
  const receipts = rows.reduce((sum, row) => sum + row.receipt, 0);
  const payments = rows.reduce((sum, row) => sum + row.payment, 0);
  return {
    account: 'CASH A/C',
    fromDate: fromDate || null,
    toDate: toDate || null,
    openingBalance: Number(ledger?.openingBalance) || 0,
    openingBalanceType: ledger?.openingBalanceType || 'DR',
    closingBalance: Number(ledger?.runningBalance) || 0,
    closingBalanceType: ledger?.balanceType || 'DR',
    receipts,
    payments,
    rows
  };
}
