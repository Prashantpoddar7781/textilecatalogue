/**
 * Credit / debit notes from Empire TRANSACTION TYPES.
 * GST notes: CREDIT NOTE (ON SALES) P91, CREDIT NOTE (ON PURCHASES) P92,
 * DEBIT NOTE (ON SALES) S91, DEBIT NOTE (ON PURCHASES) S92.
 * 194Q notes: DEBIT NOTE (TDS) S66 and CREDIT NOTE (TDS) P66 stay off the GST note pick list.
 */
export interface CreditDebitNoteType {
  value: string;
  series: string;
  seriesCode: string;
  label: string;
  noteKind: 'credit' | 'debit';
  noteSide: 'sales' | 'purchase' | 'tds';
  partyType: 'customer' | 'supplier';
}

export const CREDIT_DEBIT_NOTE_TYPES: CreditDebitNoteType[] = [
  {
    value: 'CREDIT NOTE (ON SALES)',
    series: 'CREDIT NOTE (ON SALES)',
    seriesCode: 'P91',
    label: 'CREDIT NOTE (ON SALES)',
    noteKind: 'credit',
    noteSide: 'sales',
    partyType: 'customer'
  },
  {
    value: 'CREDIT NOTE (ON PURCHASES)',
    series: 'CREDIT NOTE (ON PURCHASES)',
    seriesCode: 'P92',
    label: 'CREDIT NOTE (ON PURCHASES)',
    noteKind: 'credit',
    noteSide: 'purchase',
    partyType: 'supplier'
  },
  {
    value: 'DEBIT NOTE (ON SALES)',
    series: 'DEBIT NOTE (ON SALES)',
    seriesCode: 'S91',
    label: 'DEBIT NOTE (ON SALES)',
    noteKind: 'debit',
    noteSide: 'sales',
    partyType: 'customer'
  },
  {
    value: 'DEBIT NOTE (ON PURCHASES)',
    series: 'DEBIT NOTE (ON PURCHASES)',
    seriesCode: 'S92',
    label: 'DEBIT NOTE (ON PURCHASES)',
    noteKind: 'debit',
    noteSide: 'purchase',
    partyType: 'supplier'
  }
];

/** 194Q notes. Their own entry screen, not the GST credit/debit note form. */
export const TDS_NOTE_TYPES: CreditDebitNoteType[] = [
  {
    value: 'DEBIT NOTE (TDS)',
    series: 'DEBIT NOTE (TDS)',
    seriesCode: 'S66',
    label: 'DEBIT NOTE (TDS)',
    noteKind: 'debit',
    noteSide: 'tds',
    partyType: 'supplier'
  },
  {
    value: 'CREDIT NOTE (TDS)',
    series: 'CREDIT NOTE (TDS)',
    seriesCode: 'P66',
    label: 'CREDIT NOTE (TDS)',
    noteKind: 'credit',
    noteSide: 'tds',
    partyType: 'supplier'
  }
];

const ALL_NOTE_TYPES: CreditDebitNoteType[] = [...CREDIT_DEBIT_NOTE_TYPES, ...TDS_NOTE_TYPES];

export const INDIAN_STATES = [
  'Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar',
  'Chandigarh', 'Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa',
  'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka',
  'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya',
  'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu',
  'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal'
];

const SLUG_ALIASES: Record<string, string> = {
  credit_note_sales: 'CREDIT NOTE (ON SALES)',
  'credit-note-sales': 'CREDIT NOTE (ON SALES)',
  credit_note_purchase: 'CREDIT NOTE (ON PURCHASES)',
  'credit-note-purchase': 'CREDIT NOTE (ON PURCHASES)',
  debit_note_sales: 'DEBIT NOTE (ON SALES)',
  'debit-note-sales': 'DEBIT NOTE (ON SALES)',
  debit_note_purchase: 'DEBIT NOTE (ON PURCHASES)',
  'debit-note-purchase': 'DEBIT NOTE (ON PURCHASES)',
  debit_note_tds: 'DEBIT NOTE (TDS)',
  'debit-note-tds': 'DEBIT NOTE (TDS)',
  credit_note_tds: 'CREDIT NOTE (TDS)',
  'credit-note-tds': 'CREDIT NOTE (TDS)'
};

export function parseNoteType(value?: string | null): CreditDebitNoteType | undefined {
  const text = String(value || '').trim();
  if (!text) return CREDIT_DEBIT_NOTE_TYPES[0];
  const aliased = SLUG_ALIASES[text] || SLUG_ALIASES[text.replace(/-/g, '_')] || text;
  const exact = ALL_NOTE_TYPES.find(
    type => type.value === aliased || type.series === aliased || type.seriesCode === aliased.toUpperCase()
  );
  if (exact) return exact;
  const lower = text.toLowerCase();
  if (lower.includes('tds')) {
    return TDS_NOTE_TYPES.find(type => type.noteKind === (lower.includes('credit') ? 'credit' : 'debit'));
  }
  if (lower.includes('credit') && lower.includes('sales')) return CREDIT_DEBIT_NOTE_TYPES[0];
  if (lower.includes('credit') && lower.includes('purchase')) return CREDIT_DEBIT_NOTE_TYPES[1];
  if (lower.includes('debit') && lower.includes('sales')) return CREDIT_DEBIT_NOTE_TYPES[2];
  if (lower.includes('debit') && lower.includes('purchase')) return CREDIT_DEBIT_NOTE_TYPES[3];
  return undefined;
}

export function parseNoteTypeFromPath(pathSegment: string): CreditDebitNoteType | undefined {
  return parseNoteType(pathSegment);
}

export function noteTypeFromKindSide(noteKind?: string | null, noteSide?: string | null): CreditDebitNoteType {
  if (String(noteSide || '').toLowerCase() === 'tds') {
    return parseNoteType(noteKind === 'credit' ? 'CREDIT NOTE (TDS)' : 'DEBIT NOTE (TDS)') || TDS_NOTE_TYPES[0];
  }
  return parseNoteType(`${noteKind || ''} note (${noteSide || ''})`) || CREDIT_DEBIT_NOTE_TYPES[0];
}

/** Empire keeps an older year at 100000, 200000, 500000 plus the printed voucher. 500010 is 10. */
export function printedNoteVoucher(value: number | string | null | undefined): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n >= 100000 ? n % 100000 : Math.trunc(n);
}

export function formatNoteNumber(series: string, voucherNumber: number | string | null | undefined): string {
  const printed = printedNoteVoucher(voucherNumber);
  const voucher = printed ? String(printed) : String(voucherNumber ?? '').trim();
  if (!voucher) return '';
  const type = parseNoteType(series);
  if (type?.seriesCode === 'P91') return `${voucher}/C`;
  if (type?.seriesCode === 'S91') return `${voucher}/D`;
  if (type?.seriesCode === 'S66') return `${voucher}/TDS`;
  return voucher;
}

/** Bill-wise settlement: sales CN / purchase DN reduce the party; sales DN / purchase CN add. */
export function getAdjustDirection(
  noteKind: 'credit' | 'debit' | string | null | undefined,
  noteSide?: 'sales' | 'purchase' | string | null
): 'add' | 'deduct' {
  const kind = String(noteKind || '').toLowerCase();
  const side = String(noteSide || '').toLowerCase();
  if (side === 'purchase' || side === 'tds') {
    return kind === 'debit' ? 'deduct' : 'add';
  }
  return kind === 'credit' ? 'deduct' : 'add';
}
