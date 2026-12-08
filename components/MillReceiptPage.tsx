import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ListOrdered, Loader2 } from 'lucide-react';
import { millReceiptsApi } from '../services/api';
import { getGstDocumentType, getItcEligibility, gstReturnSection, postingDiscountAccount, postingTdsAccount, postingTdsPercent, resolveDefaultTdsPercent } from '../constants/erpTransactionPostingRules';
import { getGstDefaultsForTransactionType } from '../constants/erpTransactionTypes';
import { AccountParty, ErpSession, MillPendingDispatch, MillReceipt, MillReceiptTakaRow } from '../types';
import { AccountNameField, partyAccountOptions } from './AccountNameField';
import { AccountsInformationDialog, AddPartyConfirmDialog } from './AccountsInformationDialog';
import { GstTypeSelect, useMissingGstPrompt } from './GstTypeField';
import { isNonGstType } from '../utils/partyGst';
import { DeleteEntryButton } from './DeleteEntryButton';
import { ErpFormShell } from './ErpFormShell';
import { ErpSaveButton } from './ErpSaveButton';
import { ErpPageBack } from './ErpPageBack';
import { PhotoEntryButton } from './PhotoEntryButton';
import { PhotoExtraction } from '../services/api';
import { PhotoPartyDetails, matchPhotoParty, photoPartyDetails, photoPartyState } from '../utils/photoEntry';
import { ErpTopMenu } from './ErpTopMenu';
import { MillReceiptTakaModal } from './MillReceiptTakaModal';
import { useVoucherJump } from '../hooks/useVoucherJump';
import { omitCopyFields } from '../hooks/useEntryCopyPaste';
import { stashContinueEntry, takeContinueEntry } from '../utils/continueEntry';

interface Props {
  onBack: () => void;
  erpSession?: ErpSession | null;
}

const today = () => new Date().toISOString().slice(0, 10);
const toNum = (v: string | number) => Number(v) || 0;
const round2 = (v: number) => Math.round((Number(v) || 0) * 100) / 100;
const roundRupee = (v: number) => {
  const n = round2(v);
  return Math.round(n + Math.sign(n) * Number.EPSILON);
};
const roundTdsRupee = (v: number) => {
  const n = round2(v);
  if (n <= 0) return 0;
  return Math.ceil(n - 1e-9);
};
const inputClass = 'w-full rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-sm font-semibold outline-none focus:border-teal-400';
const readonlyClass = 'w-full rounded-lg border border-gray-200 bg-gray-100 px-2.5 py-2 text-sm font-semibold';
const calcInputClass = 'w-full rounded-lg border border-teal-200 bg-white px-2.5 py-2 text-sm font-bold outline-none focus:border-teal-500';
const labelClass = 'mb-1 block text-[10px] font-black uppercase tracking-wide text-gray-500';

const formatDate = (value?: string | null) =>
  value ? new Date(value).toLocaleDateString('en-IN') : '-';

interface ReceiptLine {
  key: string;
  id?: string;
  greyDispatchId: string;
  lotNo: string;
  despNo: string;
  recChallan: string;
  marka: string;
  quality: string;
  printStyle: string;
  recTaka: string;
  recMts: string;
  greyMts: string;
  jobRate: string;
  takaDetails: MillReceiptTakaRow[];
}

const lineFromReceipt = (entry: MillReceipt): ReceiptLine => ({
  key: entry.id,
  id: entry.id,
  greyDispatchId: entry.greyDispatchId,
  lotNo: entry.lotNo || '',
  despNo: entry.despNo || '',
  recChallan: entry.recChallan || '',
  marka: entry.marka || '',
  quality: entry.quality || '',
  printStyle: entry.printStyle || '',
  recTaka: String(entry.recTaka ?? ''),
  recMts: String(entry.recMts ?? ''),
  greyMts: String(entry.greyMts ?? ''),
  jobRate: entry.jobRate ? String(entry.jobRate) : '',
  takaDetails: Array.isArray(entry.takaDetails) ? entry.takaDetails : []
});

const lineShort = (line: ReceiptLine) => round2(Math.max(0, toNum(line.greyMts) - toNum(line.recMts)));
const lineJobAmount = (line: ReceiptLine) => round2(toNum(line.recMts) * toNum(line.jobRate));

export const MillReceiptPage: React.FC<Props> = ({ onBack, erpSession }) => {
  const editId = useMemo(() => new URLSearchParams(window.location.search).get('edit'), []);
  const isEditMode = Boolean(editId);

  const [companyName, setCompanyName] = useState('');
  const [continued] = useState(() => takeContinueEntry());
  const [millName, setMillName] = useState(continued?.partyName || '');
  const [mills, setMills] = useState<string[]>([]);
  const [millParties, setMillParties] = useState<Array<{
    name: string;
    gstNumber?: string | null;
    panNumber?: string | null;
    suggestedTdsPercent?: number | null;
  }>>([]);
  const [tdsPercentTouched, setTdsPercentTouched] = useState(false);
  const [entryType, setEntryType] = useState('JOB WORK');
  const [processType, setProcessType] = useState<'FINISH' | 'RETURN'>('FINISH');
  const isReturn = processType === 'RETURN';
  const gstDocumentType = getGstDocumentType(entryType);
  const gstReturn = gstReturnSection(entryType);
  const itcEligibility = getItcEligibility(entryType);
  const tdsAccount = postingTdsAccount(entryType);
  const masterTdsPercent = postingTdsPercent(entryType);
  const discountAccount = postingDiscountAccount(entryType);
  const [hsnCode, setHsnCode] = useState(
    () => getGstDefaultsForTransactionType('JOB WORK').hsnCode
  );
  const [stateCode, setStateCode] = useState('');
  const [placeOfSupply, setPlaceOfSupply] = useState('');
  const [gstTypeLabel, setGstTypeLabel] = useState('');
  const [millGstin, setMillGstin] = useState('');
  const [partyMsme, setPartyMsme] = useState('');
  const [voucherNo, setVoucherNo] = useState('1');
  const [receiptDate, setReceiptDate] = useState(today());
  const [billNo, setBillNo] = useState('');
  const [remarks, setRemarks] = useState('');

  const [lotNo, setLotNo] = useState('');
  const [greyDispatchId, setGreyDispatchId] = useState('');
  const [despNo, setDespNo] = useState('');
  const [recChallan, setRecChallan] = useState('');
  const [marka, setMarka] = useState('');
  const [quality, setQuality] = useState('');
  const [printStyle, setPrintStyle] = useState('');
  const [recTaka, setRecTaka] = useState('');
  const [recMts, setRecMts] = useState('');
  const [greyMts, setGreyMts] = useState('');
  const [shortMts, setShortMts] = useState('0');
  const [shortPct, setShortPct] = useState('0');
  const [jobRate, setJobRate] = useState('');
  const [jobAmount, setJobAmount] = useState(0);

  const [rdPerMtr, setRdPerMtr] = useState('');
  const [rdLessAddAmt, setRdLessAddAmt] = useState('');
  const [discountPercent, setDiscountPercent] = useState('');
  const [discountAmount, setDiscountAmount] = useState(0);
  const [otherLess, setOtherLess] = useState('');
  const [otherAdd, setOtherAdd] = useState('');
  const [gstRate, setGstRate] = useState(
    () => String(getGstDefaultsForTransactionType('JOB WORK').gstRate)
  );
  const [cgstRate, setCgstRate] = useState('0');
  const [cgstAmount, setCgstAmount] = useState('0');
  const [sgstRate, setSgstRate] = useState('0');
  const [sgstAmount, setSgstAmount] = useState('0');
  const [igstRate, setIgstRate] = useState('0');
  const [igstAmount, setIgstAmount] = useState('0');
  const [grossAmount, setGrossAmount] = useState(0);
  const [invoiceValue, setInvoiceValue] = useState(0);
  const [taxableAmount, setTaxableAmount] = useState(0);
  const [tdsOnAmt, setTdsOnAmt] = useState('');
  const [tdsPercent, setTdsPercent] = useState('');
  const [tdsAmount, setTdsAmount] = useState('0');
  const [netAfterTds, setNetAfterTds] = useState(0);
  const [tdsOnAmtTouched, setTdsOnAmtTouched] = useState(false);

  const [pendingDispatches, setPendingDispatches] = useState<MillPendingDispatch[]>([]);
  const [availableTakas, setAvailableTakas] = useState<MillReceiptTakaRow[]>([]);
  const [selectedTakaDetails, setSelectedTakaDetails] = useState<MillReceiptTakaRow[]>([]);
  const [lines, setLines] = useState<ReceiptLine[]>([]);
  const [activeLineKey, setActiveLineKey] = useState<string | null>(null);
  const [pickedDispatchIds, setPickedDispatchIds] = useState<string[]>([]);
  const [takaPreset, setTakaPreset] = useState<number[] | null>(null);
  const [linesMill, setLinesMill] = useState('');
  const [despPickerOpen, setDespPickerOpen] = useState(false);
  const [lotPromptOpen, setLotPromptOpen] = useState(false);
  const [lotDraft, setLotDraft] = useState('');
  const [takaModalOpen, setTakaModalOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [dispatchesLoading, setDispatchesLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(continued?.notice || '');
  const [nextBlank, setNextBlank] = useState<number | null>(continued?.voucher ?? null);
  const millVoucherJump = useVoucherJump({
    module: 'mill-receipt',
    currentId: isEditMode ? editId : null,
    shownNumber: voucherNo,
    nextBlank,
    onMissing: (voucher, info) => {
      if (isEditMode) {
        stashContinueEntry({ partyName: millName, voucher, notice: info.message });
        window.location.href = '/erp/mill-receipt';
        return;
      }
      setVoucherNo(String(voucher));
      if (info.message) setSuccess(info.message);
    },
    onNotice: message => { if (message) setSuccess(message); },
    onError: setError
  });

  const lineTotals = useMemo(() => {
    const recTakaSum = lines.reduce((sum, line) => sum + toNum(line.recTaka), 0);
    const grey = round2(lines.reduce((sum, line) => sum + toNum(line.greyMts), 0));
    const rec = round2(lines.reduce((sum, line) => sum + toNum(line.recMts), 0));
    const job = isReturn ? 0 : round2(lines.reduce((sum, line) => sum + lineJobAmount(line), 0));
    return { recTaka: recTakaSum, grey, rec, short: round2(Math.max(0, grey - rec)), job };
  }, [lines, isReturn]);

  useEffect(() => {
    if (isReturn) {
      setJobAmount(0);
      setGrossAmount(0);
      return;
    }
    const amt = lines.length ? lineTotals.job : round2(toNum(recMts) * toNum(jobRate));
    setJobAmount(amt);
    setGrossAmount(round2(amt + toNum(rdLessAddAmt)));
  }, [lines.length, lineTotals.job, recMts, jobRate, rdLessAddAmt, isReturn]);

  const billTotals = useMemo(() => {
    const gross = isReturn
      ? 0
      : (lines.length
        ? round2(lineTotals.job + toNum(rdLessAddAmt))
        : round2(toNum(recMts) * toNum(jobRate) + toNum(rdLessAddAmt)));
    const discountAmt = round2(gross * toNum(discountPercent) / 100);
    const taxable = round2(Math.max(0, gross - discountAmt + toNum(otherAdd) - toNum(otherLess)));
    const gstPct = toNum(gstRate);
    const interstate = toNum(igstRate) > 0 && toNum(cgstRate) === 0 && toNum(sgstRate) === 0;
    const halfRate = gstPct / 2;
    const cgstPct = interstate ? 0 : halfRate;
    const sgstPct = interstate ? 0 : halfRate;
    const igstPct = interstate ? gstPct : 0;
    const cgstAmt = interstate ? 0 : round2(taxable * halfRate / 100);
    const sgstAmt = interstate ? 0 : round2(taxable * halfRate / 100);
    const igstAmt = interstate ? round2(taxable * gstPct / 100) : 0;
    const exact = round2(taxable + cgstAmt + sgstAmt + igstAmt);
    const invoice = roundRupee(exact);
    const roundOff = round2(invoice - exact);
    const tdsBase = tdsOnAmtTouched && toNum(tdsOnAmt) > 0 ? toNum(tdsOnAmt) : taxable;
    const tdsAmt = roundTdsRupee(tdsBase * toNum(tdsPercent) / 100);
    return {
      gross,
      discountAmt,
      taxable,
      cgstPct,
      sgstPct,
      igstPct,
      cgstAmt,
      sgstAmt,
      igstAmt,
      invoice,
      roundOff,
      tdsBase,
      tdsAmt,
      net: round2(invoice - tdsAmt)
    };
  }, [
    isReturn, lines.length, lineTotals.job, rdLessAddAmt, recMts, jobRate,
    discountPercent, otherAdd, otherLess, gstRate, igstRate, cgstRate, sgstRate,
    tdsOnAmtTouched, tdsOnAmt, tdsPercent
  ]);

  useEffect(() => {
    const grey = toNum(greyMts);
    const rec = toNum(recMts);
    const short = round2(Math.max(0, grey - rec));
    setShortMts(String(short));
    setShortPct(String(grey > 0 ? round2((short / grey) * 100) : 0));
  }, [greyMts, recMts]);

  // TDS On Amt follows taxable (after discount). TDS and the invoice round to the rupee, as on Empire.
  useEffect(() => {
    if (isReturn) {
      setTdsAmount('0');
      setNetAfterTds(0);
      return;
    }
    if (!tdsOnAmtTouched) {
      const nextBase = taxableAmount > 0 ? String(round2(taxableAmount)) : '';
      if (nextBase !== tdsOnAmt) setTdsOnAmt(nextBase);
    }
    const base = tdsOnAmtTouched && toNum(tdsOnAmt) > 0 ? toNum(tdsOnAmt) : taxableAmount;
    const amt = roundTdsRupee(base * toNum(tdsPercent) / 100);
    const invoice = roundRupee(invoiceValue);
    if (invoiceValue > 0 && invoice !== invoiceValue) setInvoiceValue(invoice);
    setTdsAmount(String(amt));
    setNetAfterTds(round2(invoice - amt));
  }, [tdsOnAmt, tdsPercent, taxableAmount, invoiceValue, tdsOnAmtTouched, isReturn]);

  const recalcGst = useCallback(async () => {
    if (isReturn) {
      setJobAmount(0);
      setGrossAmount(0);
      setDiscountAmount(0);
      setTaxableAmount(0);
      setInvoiceValue(0);
      setCgstAmount('0');
      setSgstAmount('0');
      setIgstAmount('0');
      setTdsAmount('0');
      setNetAfterTds(0);
      return;
    }
    const liveJob = lines.length ? lineTotals.job : jobAmount;
    const liveGross = lines.length ? round2(lineTotals.job + toNum(rdLessAddAmt)) : grossAmount;
    if (!(liveGross > 0) && !toNum(recMts)) return;
    try {
      const { totals } = await millReceiptsApi.calculate({
        recMts: lines.length ? lineTotals.rec : toNum(recMts),
        jobRate: toNum(jobRate),
        jobAmount: liveJob,
        rdLessAddAmt: toNum(rdLessAddAmt),
        grossAmount: liveGross,
        discountPercent: discountPercent || undefined,
        otherLess: toNum(otherLess),
        otherAdd: toNum(otherAdd),
        gstRate: toNum(gstRate),
        gstType: gstTypeLabel,
        millGstin,
        placeOfSupply,
        stateCode,
        tdsOnAmt: tdsOnAmtTouched && toNum(tdsOnAmt) > 0 ? toNum(tdsOnAmt) : undefined,
        tdsOnAmtManual: tdsOnAmtTouched,
        tdsPercent: tdsPercent || undefined
      });
      setDiscountAmount(Number(totals.discountAmount) || 0);
      setGstTypeLabel(String(totals.gstTypeLabel || totals.gstType || ''));
      setCgstRate(String(totals.cgstRate ?? 0));
      setCgstAmount(String(totals.cgstAmount ?? 0));
      setSgstRate(String(totals.sgstRate ?? 0));
      setSgstAmount(String(totals.sgstAmount ?? 0));
      setIgstRate(String(totals.igstRate ?? 0));
      setIgstAmount(String(totals.igstAmount ?? 0));
      setInvoiceValue(Number(totals.invoiceValue) || 0);
      setTaxableAmount(Number(totals.taxableAmount) || 0);
      if (!tdsOnAmtTouched && Number(totals.taxableAmount) > 0) {
        setTdsOnAmt(String(round2(Number(totals.taxableAmount))));
      }
      if (totals.placeOfSupply) setPlaceOfSupply(String(totals.placeOfSupply));
      if (totals.stateCode) setStateCode(String(totals.stateCode));
    } catch {
      // keep local values
    }
  }, [lines.length, lineTotals.job, lineTotals.rec, recMts, jobRate, jobAmount, rdLessAddAmt, grossAmount, discountPercent, otherLess, otherAdd, gstRate, gstTypeLabel, millGstin, placeOfSupply, stateCode, tdsOnAmt, tdsPercent, tdsOnAmtTouched, isReturn]);

  useEffect(() => {
    const timer = setTimeout(() => { void recalcGst(); }, 300);
    return () => clearTimeout(timer);
  }, [recalcGst]);

  useEffect(() => {
    if (!isReturn) return;
    setJobRate('');
    setJobAmount(0);
    setRdPerMtr('');
    setRdLessAddAmt('');
    setDiscountPercent('');
    setDiscountAmount(0);
    setOtherLess('');
    setOtherAdd('');
    setTdsOnAmt('');
    setTdsPercent('');
    setTdsAmount('0');
    setTdsOnAmtTouched(false);
    setGrossAmount(0);
    setTaxableAmount(0);
    setInvoiceValue(0);
    setNetAfterTds(0);
    setCgstAmount('0');
    setSgstAmount('0');
    setIgstAmount('0');
    // For return, rec mts = grey mts (no finish short)
    if (toNum(greyMts) > 0) setRecMts(String(toNum(greyMts)));
  }, [isReturn, greyMts]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const meta = await millReceiptsApi.getMeta();
        if (cancelled) return;
        setCompanyName(meta.companyName || '');
        setNextBlank(Number(meta.nextVoucherNo) || null);
        if (!isEditMode) setVoucherNo(String(continued?.voucher || meta.nextVoucherNo || 1));
        const startType = meta.entryTypes?.[0] || entryType;
        const typeDefaults = getGstDefaultsForTransactionType(
          startType,
          Number(meta.defaultGstRate) || 5,
          meta.defaultHsnCode || ''
        );
        setHsnCode(typeDefaults.hsnCode);
        setGstRate(String(typeDefaults.gstRate));
        setMills(meta.mills || []);
        setMillParties(meta.millParties || []);
        if (meta.entryTypes?.[0]) setEntryType(meta.entryTypes[0]);

        if (isEditMode && editId) {
          const { entry, lines: savedLines } = await millReceiptsApi.getById(editId);
          if (cancelled) return;
          const voucherRows = savedLines?.length ? savedLines : [entry];
          const sumField = (key: keyof MillReceipt) =>
            round2(voucherRows.reduce((sum, row) => sum + (Number(row[key]) || 0), 0));
          setCompanyName(entry.companyName || meta.companyName || '');
          setMillName(entry.millName || '');
          setMillGstin(entry.millGstin || '');
          setPartyMsme(entry.partyMsme || '');
          const savedType = entry.entryType || 'JOB WORK';
          setEntryType(savedType);
          setProcessType((entry.processType || 'FINISH').toUpperCase() === 'RETURN' ? 'RETURN' : 'FINISH');
          setHsnCode(
            entry.hsnCode
            || getGstDefaultsForTransactionType(savedType, Number(meta.defaultGstRate) || 5, meta.defaultHsnCode || '').hsnCode
          );
          setVoucherNo(String(entry.voucherNo ?? ''));
          setReceiptDate(entry.receiptDate ? entry.receiptDate.slice(0, 10) : today());
          setBillNo(entry.billNo || '');
          setPlaceOfSupply(entry.placeOfSupply || '');
          setStateCode(entry.stateCode || '');
          setGstTypeLabel(entry.gstType || '');
          setLotNo(entry.lotNo || '');
          setGreyDispatchId(entry.greyDispatchId || '');
          setDespNo(entry.despNo || '');
          setRecChallan(entry.recChallan || '');
          setMarka(entry.marka || '');
          setQuality(entry.quality || '');
          setPrintStyle(entry.printStyle || '');
          setRecTaka(String(entry.recTaka || ''));
          setRecMts(String(entry.recMts || ''));
          setGreyMts(String(entry.greyMts || ''));
          setShortMts(String(entry.shortMts || '0'));
          setShortPct(String(entry.shortPct || '0'));
          setJobRate(String(voucherRows.find(row => row.jobRate)?.jobRate || entry.jobRate || ''));
          setJobAmount(sumField('jobAmount'));
          setRdPerMtr(String(voucherRows.find(row => Number(row.rdPerMtr))?.rdPerMtr || entry.rdPerMtr || ''));
          setRdLessAddAmt(sumField('rdLessAddAmt') ? String(sumField('rdLessAddAmt')) : '');
          setDiscountPercent(String(entry.discountPercent || ''));
          setDiscountAmount(sumField('discountAmount'));
          setOtherLess(sumField('otherLess') ? String(sumField('otherLess')) : '');
          setOtherAdd(sumField('otherAdd') ? String(sumField('otherAdd')) : '');
          setGstRate(String(entry.gstRate ?? 5));
          setCgstRate(String(entry.cgstRate ?? 0));
          setCgstAmount(String(entry.cgstAmount ?? 0));
          setSgstRate(String(entry.sgstRate ?? 0));
          setSgstAmount(String(entry.sgstAmount ?? 0));
          setIgstRate(String(entry.igstRate ?? 0));
          setIgstAmount(String(entry.igstAmount ?? 0));
          setGrossAmount(sumField('grossAmount'));
          setTaxableAmount(sumField('taxableAmount'));
          setInvoiceValue(sumField('invoiceValue'));
          const taxable = sumField('taxableAmount') || sumField('jobAmount');
          const pct = Number(entry.tdsPercent) || 0;
          let onAmt = sumField('tdsOnAmt');
          if (pct > 0 && onAmt <= 0) onAmt = taxable;
          const tdsAmt = sumField('tdsAmount') > 0
            ? sumField('tdsAmount')
            : round2(onAmt * pct / 100);
          setTdsOnAmt(onAmt > 0 ? String(onAmt) : (taxable ? String(taxable) : ''));
          setTdsPercent(pct ? String(pct) : '');
          setTdsAmount(String(tdsAmt));
          setNetAfterTds(sumField('netAfterTds') || round2(sumField('invoiceValue') - tdsAmt));
          setCgstAmount(String(sumField('cgstAmount')));
          setSgstAmount(String(sumField('sgstAmount')));
          setIgstAmount(String(sumField('igstAmount')));
          setTdsOnAmtTouched(false);
          setTdsPercentTouched(pct > 0);
          setRemarks(entry.remarks || '');
          setLines(voucherRows.map(lineFromReceipt));
          setActiveLineKey(voucherRows[0]?.id || null);
          setLinesMill(entry.millName || '');
          setSelectedTakaDetails(Array.isArray(voucherRows[0]?.takaDetails) ? voucherRows[0].takaDetails : []);
        }
      } catch (err: any) {
        if (!cancelled) setError(err.message || 'Could not load mill receipt.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [editId, isEditMode]);

  const [pendingNewParty, setPendingNewParty] = useState('');
  const { askIfMissing, dialog: missingGstDialog } = useMissingGstPrompt();
  const [showAddConfirm, setShowAddConfirm] = useState(false);
  const [showAccountsDialog, setShowAccountsDialog] = useState(false);
  const [newPartyDetails, setNewPartyDetails] = useState<PhotoPartyDetails | null>(null);

  const applyPhoto = (x: PhotoExtraction) => {
    const notes: string[] = [];
    const match = matchPhotoParty(millParties, x);
    if (match) {
      setMillName(match.name);
      if (match.gstNumber) setMillGstin(match.gstNumber);
      applyMillPartyDefaults(match.name);
    } else if (x.party.name) {
      setMillName(x.party.name);
      if (x.party.gstin) {
        setMillGstin(x.party.gstin);
        setStateCode(x.party.gstin.slice(0, 2));
      }
      const pos = photoPartyState(x);
      if (pos) setPlaceOfSupply(pos);
      setNewPartyDetails(photoPartyDetails(x));
      applyMillPartyDefaults(x.party.name);
      notes.push(`"${x.party.name}" is not in your party master — add it with the details from the bill.`);
    }
    if (x.docNo) setBillNo(x.docNo);
    if (x.docDate) setReceiptDate(x.docDate);
    if (x.remarks) setRemarks(x.remarks);
    const hsn = x.hsn || x.lines.find(line => line.hsn)?.hsn;
    if (hsn) setHsnCode(hsn);
    const rate = x.gstRate || x.lines.find(line => line.gstRate)?.gstRate;
    if (rate) setGstRate(String(rate));
    if (x.discountPercent) setDiscountPercent(String(x.discountPercent));
    if (x.otherAdd) setOtherAdd(String(x.otherAdd));
    if (x.otherLess) setOtherLess(String(x.otherLess));
    const first = x.lines[0];
    if (x.challanNo) setRecChallan(x.challanNo);
    if (x.lotNo) setLotNo(x.lotNo);
    const takas = first?.takas || x.takaCount;
    const mts = first?.mts || x.totalMts;
    if (takas) setRecTaka(String(takas));
    if (mts) setRecMts(String(Math.round(mts * 100) / 100));
    if (first?.rate) setJobRate(String(first.rate));
    notes.push('Use Open Despatch to pick the grey despatch this lot came from — the bill values above are kept for checking.');
    if (x.lines.length > 1) notes.push(`The bill has ${x.lines.length} lots — the first lot was filled; add the others one by one.`);
    return notes;
  };

  const applyMillPartyDefaults = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const match = millParties.find(m => m.name.toLowerCase() === trimmed.toLowerCase());
    if (match) {
      const applyMatch = () => {
        if (match.gstNumber && !millGstin) setMillGstin(match.gstNumber);
        if (!tdsPercentTouched) {
          const pct = resolveDefaultTdsPercent(entryType, match.suggestedTdsPercent);
          setTdsPercent(pct != null ? String(pct) : '');
        }
      };
      if (!String(match.gstNumber || '').trim()) {
        askIfMissing(match, applyMatch, () => setMillName(''));
        return;
      }
      applyMatch();
      return;
    }
    setPendingNewParty(trimmed);
    setShowAddConfirm(true);
  };

  const onPartySaved = (party: AccountParty) => {
    setMillName(party.name);
    if (party.gstNumber) setMillGstin(party.gstNumber);
    setMillParties(prev => {
      if (prev.some(row => row.name.toLowerCase() === party.name.toLowerCase())) return prev;
      return [...prev, {
        name: party.name,
        gstNumber: party.gstNumber || undefined,
        suggestedTdsPercent: undefined
      } as any];
    });
  };

  const resetLine = () => {
    setGreyDispatchId('');
    setDespNo('');
    setRecChallan('');
    setMarka('');
    setQuality('');
    setPrintStyle('');
    setRecTaka('');
    setRecMts('');
    setGreyMts('');
    setShortMts('0');
    setShortPct('0');
    setJobRate('');
    setSelectedTakaDetails([]);
    setAvailableTakas([]);
  };

  const loadPendingDispatches = async (lotOverride?: string) => {
    if (!millName.trim()) {
      setError('Select Mill A/C first.');
      return;
    }
    const effectiveLot = (lotOverride ?? lotNo).trim();
    if (!effectiveLot) {
      setLotDraft('');
      setLotPromptOpen(true);
      return;
    }
    if (lotOverride) setLotNo(effectiveLot);
    setDispatchesLoading(true);
    setError('');
    try {
      const { entries } = await millReceiptsApi.getPendingDispatches(millName.trim());
      const typedLot = effectiveLot.trim().toLowerCase();
      const all = entries || [];
      const matched = typedLot
        ? all.filter(row => String(row.millLotNo || '').trim().toLowerCase() === typedLot)
        : all;
      setPendingDispatches(all);
      setPickedDispatchIds([]);
      setDespPickerOpen(true);
      if (!all.length) setError('No pending grey dispatches for this mill.');
      else if (typedLot && !matched.length) {
        setError(`No pending dispatch for lot ${effectiveLot}. Tick the challans on this mill bill.`);
      }
    } catch (err: any) {
      setError(err.message || 'Could not load pending dispatches.');
    } finally {
      setDispatchesLoading(false);
    }
  };

  const openLineTakas = async (line: ReceiptLine) => {
    setActiveLineKey(line.key);
    setError('');
    try {
      const { availableRows } = await millReceiptsApi.getAvailableTakas(line.greyDispatchId, line.id);
      const saved = new Map(line.takaDetails.map(row => [row.srNo, row.recMts]));
      const merged = (availableRows || []).map(row => (
        saved.has(row.srNo) ? { ...row, recMts: saved.get(row.srNo) ?? row.recMts } : row
      ));
      setAvailableTakas(merged);
      setTakaPreset(line.takaDetails.length ? line.takaDetails.map(row => row.srNo) : null);
      if (!merged.length) {
        setError('No taka left to receive on this dispatch.');
        return;
      }
      setTakaModalOpen(true);
    } catch (err: any) {
      setError(err.message || 'Could not load taka details.');
    }
  };

  const addDispatches = async (dispatches: MillPendingDispatch[]) => {
    const fresh = dispatches.filter(dispatch => !lines.some(line => line.greyDispatchId === dispatch.id));
    if (!fresh.length) {
      setError('Those challans are already on this voucher.');
      return;
    }
    let start = 1;
    try {
      const { nextRecCard } = await millReceiptsApi.getNextRecCard();
      start = nextRecCard || 1;
    } catch {
      // Save still assigns the next rec card if this preview fails.
    }
    const used = lines.map(line => Number(line.recChallan) || 0);
    const next = Math.max(start, ...used.map(num => num + 1), 1);
    const sharedRate = lines.find(line => toNum(line.jobRate) > 0)?.jobRate || jobRate || '';
    const added: ReceiptLine[] = fresh.map((dispatch, index) => ({
      key: `${dispatch.id}-${Date.now()}-${index}`,
      greyDispatchId: dispatch.id,
      lotNo: dispatch.millLotNo || lotNo.trim(),
      despNo: String(dispatch.challanNo || dispatch.srNo || ''),
      recChallan: String(next + index),
      marka: dispatch.ourMarka || '',
      quality: dispatch.quality || '',
      printStyle: '',
      recTaka: String(dispatch.pendingTaka || dispatch.despTaka || ''),
      greyMts: String(dispatch.pendingMts || dispatch.despMts || ''),
      recMts: String(dispatch.pendingMts || dispatch.despMts || ''),
      jobRate: sharedRate,
      takaDetails: []
    }));
    setLines(prev => [...prev, ...added]);
    setLinesMill(millName.trim());
    setActiveLineKey(added[0].key);
    setGreyDispatchId(added[0].greyDispatchId);
    setDespNo(added[0].despNo);
    setRecChallan(added[0].recChallan);
    setLotNo(added[0].lotNo || lotNo);
    setPickedDispatchIds([]);
    setDespPickerOpen(false);
    setError('');
    await openLineTakas(added[0]);
  };

  const applyTakas = (rows: MillReceiptTakaRow[]) => {
    setSelectedTakaDetails(rows);
    const recTakaValue = String(rows.length);
    const greyValue = String(round2(rows.reduce((sum, row) => sum + row.greyMts, 0)));
    const recValue = String(round2(rows.reduce((sum, row) => sum + row.recMts, 0)));
    setRecTaka(recTakaValue);
    setGreyMts(greyValue);
    setRecMts(recValue);
    if (!activeLineKey) return;
    setLines(prev => prev.map(line => line.key === activeLineKey ? {
      ...line,
      takaDetails: rows,
      recTaka: recTakaValue,
      greyMts: greyValue,
      recMts: recValue
    } : line));
  };

  const openTakaSelector = async () => {
    const line = lines.find(row => row.key === activeLineKey) || lines[0];
    if (!line) {
      setError('Add a dispatch challan first.');
      return;
    }
    await openLineTakas(line);
  };

  const heldId = useRef(editId || '');

  const buildPayload = () => {
    const effectiveTdsOn = isReturn
      ? 0
      : (tdsOnAmtTouched && toNum(tdsOnAmt) > 0 ? toNum(tdsOnAmt) : taxableAmount);
    const effectiveTdsPct = isReturn ? 0 : toNum(tdsPercent);
    const effectiveTdsAmt = isReturn ? 0 : round2(effectiveTdsOn * effectiveTdsPct / 100);
    return {
        companyName,
        millName: millName.trim(),
        millGstin: millGstin || undefined,
        partyMsme: partyMsme || undefined,
        entryType,
        processType,
        hsnCode,
        voucherNo: toNum(voucherNo),
        receiptDate,
        billNo: billNo || undefined,
        placeOfSupply: placeOfSupply || undefined,
        stateCode: stateCode || undefined,
        rdPerMtr: isReturn ? 0 : toNum(rdPerMtr),
        rdLessAddAmt: isReturn ? 0 : toNum(rdLessAddAmt),
        discountPercent: isReturn ? 0 : toNum(discountPercent),
        otherLess: isReturn ? 0 : toNum(otherLess),
        otherAdd: isReturn ? 0 : toNum(otherAdd),
        gstRate: toNum(gstRate),
        gstType: gstTypeLabel || undefined,
        tdsOnAmt: effectiveTdsOn,
        tdsOnAmtManual: tdsOnAmtTouched,
        tdsPercent: effectiveTdsPct,
        tdsAmount: effectiveTdsAmt,
        remarks: remarks || undefined,
        lines: lines.map(line => ({
          id: line.id,
          greyDispatchId: line.greyDispatchId,
          lotNo: line.lotNo.trim(),
          despNo: line.despNo || undefined,
          recChallan: line.recChallan || undefined,
          marka: line.marka || undefined,
          quality: line.quality || undefined,
          printStyle: line.printStyle || undefined,
          recTaka: toNum(line.recTaka),
          recMts: isReturn ? toNum(line.greyMts) : toNum(line.recMts),
          greyMts: toNum(line.greyMts),
          jobRate: isReturn ? 0 : toNum(line.jobRate),
          takaDetails: line.takaDetails
        }))
    };
  };

  const handleSave = async (options?: { stay?: boolean }) => {
    if (!millName.trim()) {
      setError('Mill A/C is required.');
      return false;
    }
    if (!lines.length) {
      setError('Select at least one dispatch challan.');
      return false;
    }
    if (lines.some(line => !line.lotNo.trim())) {
      setError('Each challan needs a lot number.');
      return false;
    }
    if (!isReturn && lines.some(line => !toNum(line.recMts))) {
      setError('Enter finish metres for every challan.');
      return false;
    }
    if (isReturn && lines.some(line => !toNum(line.greyMts))) {
      setError('Select returned takas for every challan.');
      return false;
    }
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const existing = Boolean((isEditMode && editId) || heldId.current);
      const payload = buildPayload();
      const saved = await millReceiptsApi.saveBatch(payload);
      const savedLines = (saved.entries || []).map(lineFromReceipt);
      const challanCount = savedLines.length || lines.length;
      const firstId = saved.entries?.[0]?.id || heldId.current;
      if (existing) {
        setLines(savedLines);
        setSuccess(
          isReturn
            ? `Mill return updated with ${challanCount} challan${challanCount === 1 ? '' : 's'}. Not posted to ledger.`
            : `Mill receipt ${voucherNo} updated with ${challanCount} challan${challanCount === 1 ? '' : 's'}.`
        );
        if (options?.stay && firstId) heldId.current = firstId;
      } else {
        setSuccess(
          isReturn
            ? `Mill return saved with ${challanCount} challan${challanCount === 1 ? '' : 's'}. Grey restored to godown; not posted to ledger.`
            : `Mill receipt ${voucherNo} saved with ${challanCount} challan${challanCount === 1 ? '' : 's'}.`
        );
        if (options?.stay && firstId) {
          heldId.current = firstId;
          return true;
        }
        const meta = await millReceiptsApi.getMeta();
        setVoucherNo(String(meta.nextVoucherNo || 1));
        setLotNo('');
        setBillNo('');
        setRemarks('');
        setTdsPercent('');
        setTdsOnAmt('');
        setTdsOnAmtTouched(false);
        setTdsPercentTouched(false);
        setProcessType('FINISH');
        setLines([]);
        setActiveLineKey(null);
        setLinesMill('');
        resetLine();
        setSelectedTakaDetails([]);
      }
      return true;
    } catch (err: any) {
      setError(err.message || 'Could not save mill receipt.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const copiedMillBody = (snapshot: unknown) => {
    const body = omitCopyFields(snapshot as Record<string, unknown>, ['voucherNo']);
    const lines = Array.isArray((body as { lines?: unknown[] }).lines)
      ? ((body as { lines: Record<string, any>[] }).lines).map(line => {
        const { id, ...rest } = line;
        return rest;
      })
      : [];
    return { ...body, lines };
  };

  const pasteCopiedEntry = async (snapshot: unknown) => {
    const saved = await millReceiptsApi.saveBatch(copiedMillBody(snapshot));
    const id = saved.entries?.[0]?.id;
    if (!id) throw new Error('Could not open the copied mill receipt.');
    window.location.href = `/erp/mill-receipt?edit=${id}`;
  };

  const deleteDocument = async () => {
    if (!editId) return;
    try {
      await millReceiptsApi.delete(editId);
      window.location.href = '/erp/mill-receipt';
    } catch (err: any) {
      setError(err.message || 'Could not delete this entry.');
    }
  };

  const orderedPending = useMemo(() => {
    const typed = lotNo.trim().toLowerCase();
    return [...pendingDispatches].sort((a, b) => {
      const aMatch = typed && String(a.millLotNo || '').trim().toLowerCase() === typed ? 0 : 1;
      const bMatch = typed && String(b.millLotNo || '').trim().toLowerCase() === typed ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      return (Number(a.challanNo) || 0) - (Number(b.challanNo) || 0);
    });
  }, [pendingDispatches, lotNo]);
  const selectablePending = orderedPending.filter(row => !lines.some(line => line.greyDispatchId === row.id));

  const millPartyMatch = millParties.find(m => m.name.toLowerCase() === millName.trim().toLowerCase());
  const panTdsPercent = millPartyMatch?.suggestedTdsPercent;
  const autoTdsPercent = resolveDefaultTdsPercent(entryType, panTdsPercent);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F6F7FB]">
        <Loader2 className="h-8 w-8 animate-spin text-teal-700" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F6F7FB]">
      <ErpTopMenu
        title={isEditMode ? 'Edit Mill Receipt' : 'Mill Receipt Entry'}
        erpSession={erpSession}
        showSessionActions
        onBackToCatalogue={onBack}
      />

      <main className="mx-auto max-w-7xl px-4 py-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <ErpPageBack onBack={onBack} />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => { window.location.href = '/erp/reports/mill-receipt'; }}
              className="rounded-xl border bg-white px-3 py-2 text-xs font-black uppercase tracking-wide text-teal-800"
            >
              Mill Receipt Report
            </button>
            <button
              type="button"
              onClick={() => void loadPendingDispatches()}
              className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-3 py-2 text-xs font-black uppercase tracking-wide text-white"
            >
              <ListOrdered className="h-3.5 w-3.5" />
              Open Despatch
            </button>
            <PhotoEntryButton kind="mill_receipt" onApply={applyPhoto} disabled={loading} />
          </div>
        </div>

        {error && <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</div>}
        {success && <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">{success}</div>}

        <ErpFormShell
          onSave={() => void handleSave()}
          saving={saving}
          entryCopy={{
            key: entryType,
            label: `${entryType} ${voucherNo || ''}`.trim(),
            saved: Boolean((isEditMode && editId) || heldId.current),
            canCopy: () => Boolean(millName.trim() && lines.length),
            capture: () => buildPayload(),
            save: () => handleSave({ stay: true }),
            paste: pasteCopiedEntry,
            onError: message => setError(message)
          }}
        >
          <section className="rounded-2xl border bg-white p-4 shadow-sm md:p-5">
            <div className="mb-4 flex items-center justify-between">
              <h1 className="text-lg font-black uppercase tracking-wide text-gray-900">
                {isEditMode ? 'Edit Mill Receipt' : 'Mill Receipt Entry'}
              </h1>
              <div className="flex items-center gap-2">
                {isEditMode && <DeleteEntryButton onDelete={deleteDocument} disabled={saving} />}
                <span className={`rounded-full px-3 py-1 text-[10px] font-black uppercase tracking-widest ${
                  isEditMode ? 'bg-amber-50 text-amber-800' : 'bg-teal-50 text-teal-800'
                }`}>
                {isEditMode ? 'Edit Mode' : 'Add Mode'}
                </span>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-4 lg:grid-cols-6">
              <div className="md:col-span-2">
                <label className={labelClass}>Company</label>
                <input className={inputClass} value={companyName} onChange={e => setCompanyName(e.target.value)} />
              </div>
              <div className="md:col-span-2">
                <label className={labelClass}>Mill A/C</label>
                <AccountNameField
                  className={inputClass}
                  value={millName}
                  options={partyAccountOptions(millParties)}
                  placeholder="Select mill"
                  onChange={setMillName}
                  onBlur={name => {
                    applyMillPartyDefaults(name);
                    if (linesMill && name.trim().toLowerCase() !== linesMill.toLowerCase()) {
                      setLines([]);
                      setActiveLineKey(null);
                      setLinesMill('');
                      resetLine();
                    }
                  }}
                />
              </div>
              <div>
                <label className={labelClass}>Type</label>
                <input className={readonlyClass} value={entryType} readOnly />
              </div>
              <div>
                <label className={labelClass}>HSN (Jobwork)</label>
                <input className={inputClass} value={hsnCode} onChange={e => setHsnCode(e.target.value)} />
              </div>
              <div>
                <label className={labelClass}>State</label>
                <input className={inputClass} value={stateCode} onChange={e => setStateCode(e.target.value)} placeholder="24" />
              </div>
              <div>
                <label className={labelClass}>GST Type</label>
                <GstTypeSelect
                  className={inputClass}
                  value={gstTypeLabel}
                  onChange={value => {
                    setGstTypeLabel(value);
                    if (isNonGstType(value)) setGstRate('0');
                    else if (toNum(gstRate) === 0) {
                      setGstRate(String(getGstDefaultsForTransactionType(entryType).gstRate));
                    }
                  }}
                />
              </div>
              <div>
                <label className={labelClass}>GST Document{gstReturn !== 'NONE' ? ` · ${gstReturn}` : ''}{itcEligibility ? ` · ITC ${itcEligibility}` : ''}</label>
                <input className={readonlyClass} value={gstDocumentType || '—'} readOnly />
              </div>
              <div>
                <label className={labelClass}>Voucher</label>
                <input
                  className={inputClass}
                  value={voucherNo}
                  onChange={e => setVoucherNo(e.target.value)}
                  {...millVoucherJump.voucherFieldProps}
                />
              </div>
              <div>
                <label className={labelClass}>Date</label>
                <input type="date" className={inputClass} value={receiptDate} onChange={e => setReceiptDate(e.target.value)} />
              </div>
              <div>
                <label className={labelClass}>Bill No. (G.P.)</label>
                <input className={inputClass} value={billNo} onChange={e => setBillNo(e.target.value)} />
              </div>
              <div>
                <label className={labelClass}>Party MSME</label>
                <input className={inputClass} value={partyMsme} onChange={e => setPartyMsme(e.target.value)} />
              </div>
              <div className="md:col-span-2">
                <label className={labelClass}>Mill GSTIN</label>
                <input className={inputClass} value={millGstin} onChange={e => setMillGstin(e.target.value)} />
              </div>
              <div className="md:col-span-2 lg:col-span-4">
                <label className={labelClass}>Remark</label>
                <input className={inputClass} value={remarks} onChange={e => setRemarks(e.target.value)} />
              </div>
            </div>
          </section>

          <section className="mt-4 overflow-hidden rounded-2xl border bg-white shadow-sm">
            <div className="border-b bg-teal-50 px-4 py-3">
              <p className="mb-2 text-xs font-semibold text-teal-900">
                One voucher can hold every dispatch on the mill bill. Tick the challans, then type finish metres from the bill. Rec cards continue in the order you add them.
              </p>
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-[140px]">
                  <label className={labelClass}>Lot No. (manual)</label>
                  <input
                    className={inputClass}
                    value={lotNo}
                    onChange={e => setLotNo(e.target.value)}
                    onBlur={() => {
                      if (lotNo.trim() && millName.trim() && !lines.length) void loadPendingDispatches();
                    }}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void loadPendingDispatches();
                      }
                    }}
                    placeholder="Enter lot no."
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void loadPendingDispatches()}
                  disabled={dispatchesLoading}
                  className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-black uppercase tracking-wide text-white disabled:opacity-60"
                >
                  {dispatchesLoading ? 'Loading…' : 'Choose Despatch'}
                </button>
                <button
                  type="button"
                  onClick={() => void openTakaSelector()}
                  className="rounded-xl border border-teal-300 bg-white px-4 py-2 text-xs font-black uppercase tracking-wide text-teal-800"
                >
                  Taka Details
                </button>
                <div className="min-w-[120px]">
                  <label className={labelClass}>Process</label>
                  <select
                    className={`${inputClass} font-black ${isReturn ? 'border-amber-300 bg-amber-50 text-amber-900' : 'text-teal-900'}`}
                    value={processType}
                    onChange={e => setProcessType(e.target.value === 'RETURN' ? 'RETURN' : 'FINISH')}
                  >
                    <option value="FINISH">FINISH</option>
                    <option value="RETURN">RETURN</option>
                  </select>
                </div>
              </div>
            </div>

            <div data-erp-line-grid className="overflow-x-auto">
              <table className="min-w-full text-left text-xs">
                <thead className="border-b bg-gray-50 text-[10px] uppercase text-gray-500">
                  <tr>
                    <th className="px-2 py-2">Lot No</th>
                    <th className="px-2 py-2">Desp. N</th>
                    <th className="px-2 py-2">Rec Card</th>
                    <th className="px-2 py-2">Marka</th>
                    <th className="px-2 py-2">Grey Qual</th>
                    <th className="px-2 py-2">Print Style</th>
                    <th className="px-2 py-2 text-right">Tak</th>
                    <th className="px-2 py-2 text-right">Rec Mts</th>
                    <th className="px-2 py-2 text-right">Grey</th>
                    <th className="px-2 py-2 text-right">Short</th>
                    <th className="px-2 py-2 text-right">Job Ra</th>
                    <th className="px-2 py-2 text-right">Job Amt</th>
                    <th className="px-2 py-2">Taka</th>
                    <th className="px-2 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {lines.map(line => (
                    <tr key={line.key} data-erp-line data-erp-line-filled className={`border-b ${line.key === activeLineKey ? 'bg-teal-50/60' : ''}`}>
                      <td className="px-2 py-2 font-semibold">{line.lotNo || '-'}</td>
                      <td className="px-2 py-2 font-bold text-teal-800">{line.despNo || '-'}</td>
                      <td className="px-2 py-2">
                        <input
                          className={inputClass}
                          value={line.recChallan}
                          onChange={e => setLines(prev => prev.map(row => row.key === line.key ? { ...row, recChallan: e.target.value } : row))}
                          placeholder="Auto"
                          title="Next rec card in sequence"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          className={inputClass}
                          value={line.marka}
                          onChange={e => setLines(prev => prev.map(row => row.key === line.key ? { ...row, marka: e.target.value } : row))}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          className={inputClass}
                          value={line.quality}
                          onChange={e => setLines(prev => prev.map(row => row.key === line.key ? { ...row, quality: e.target.value } : row))}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          className={inputClass}
                          value={line.printStyle}
                          onChange={e => setLines(prev => prev.map(row => row.key === line.key ? { ...row, printStyle: e.target.value } : row))}
                        />
                      </td>
                      <td className="px-2 py-2 text-right font-bold">{line.recTaka || '0'}</td>
                      <td className="px-2 py-2 text-right font-bold">{toNum(line.recMts).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                      <td className="px-2 py-2 text-right">{toNum(line.greyMts).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                      <td className="px-2 py-2 text-right text-rose-700">{lineShort(line).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                      <td className="px-2 py-2">
                        <input
                          className={calcInputClass}
                          type="number"
                          step="0.01"
                          value={line.jobRate}
                          disabled={isReturn}
                          readOnly={isReturn}
                          onChange={e => {
                            const value = e.target.value;
                            setJobRate(value);
                            setLines(prev => prev.map(row => {
                              if (row.key === line.key) return { ...row, jobRate: value };
                              if (!toNum(row.jobRate)) return { ...row, jobRate: value };
                              return row;
                            }));
                          }}
                        />
                      </td>
                      <td className="px-2 py-2 text-right font-black">{(isReturn ? 0 : lineJobAmount(line)).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                      <td className="px-2 py-2">
                        <button
                          type="button"
                          onClick={() => void openLineTakas(line)}
                          className="rounded-lg border border-teal-300 px-2 py-1 text-[10px] font-black uppercase text-teal-800"
                        >
                          Taka
                        </button>
                      </td>
                      <td className="px-2 py-2">
                        <button
                          type="button"
                          onClick={() => {
                            setLines(prev => prev.filter(row => row.key !== line.key));
                            if (activeLineKey === line.key) setActiveLineKey(null);
                          }}
                          className="rounded-lg px-2 py-1 text-[10px] font-black uppercase text-rose-700 hover:bg-rose-50"
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                  {!lines.length && (
                    <tr>
                      <td colSpan={14} className="px-3 py-6 text-center text-sm text-gray-500">
                        No challans yet. Type a lot from the mill bill and choose the dispatch challans.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {lines.some(line => !line.takaDetails.length) && !isReturn && (
              <div className="border-t bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900">
                Open Taka on each challan and type the finish metres from the mill bill. Rec cards stay in the order you added the challans.
              </div>
            )}
            {isReturn && (
              <div className="border-t bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900">
                RETURN / reprocess: mill sent grey back without dyeing. Select returned takas — no job charges, not posted to mill ledger, grey restored to godown.
              </div>
            )}
          </section>

          <section className="mt-4 grid gap-3 rounded-2xl border bg-white p-4 shadow-sm md:grid-cols-4 lg:grid-cols-6">
            <div>
              <label className={labelClass}>Rec. Taka</label>
              <input className={readonlyClass} value={lines.length ? String(lineTotals.recTaka) : (recTaka || '0')} readOnly />
            </div>
            <div>
              <label className={labelClass}>Rec. Grey</label>
              <input className={readonlyClass} value={(lines.length ? lineTotals.grey : toNum(greyMts)).toFixed(2)} readOnly />
            </div>
            <div>
              <label className={labelClass}>Rec. Mts</label>
              <input className={readonlyClass} value={(lines.length ? lineTotals.rec : toNum(recMts)).toFixed(2)} readOnly />
            </div>
            <div>
              <label className={labelClass}>RD Per Mtr</label>
              <input className={inputClass} type="number" step="0.01" value={rdPerMtr} onChange={e => setRdPerMtr(e.target.value)} />
            </div>
            <div>
              <label className={labelClass}>RD Less/Add Amt</label>
              <input className={inputClass} type="number" step="0.01" value={rdLessAddAmt} onChange={e => setRdLessAddAmt(e.target.value)} />
            </div>
            <div>
              <label className={labelClass}>Gross Amt</label>
              <input className={readonlyClass} value={billTotals.gross.toFixed(2)} readOnly />
            </div>
            <div>
              <label className={labelClass}>Disc %</label>
              <input className={inputClass} type="number" step="0.01" value={discountPercent} onChange={e => setDiscountPercent(e.target.value)} />
            </div>
            <div>
              <label className={labelClass}>Disc Amt</label>
              <input className={readonlyClass} value={billTotals.discountAmt.toFixed(2)} readOnly />
            </div>
            {discountAccount && (
              <div>
                <label className={labelClass}>Disc A/C</label>
                <input className={readonlyClass} value={discountAccount} readOnly />
              </div>
            )}
            <div>
              <label className={labelClass}>Oth Less</label>
              <input className={inputClass} type="number" step="0.01" value={otherLess} onChange={e => setOtherLess(e.target.value)} />
            </div>
            <div>
              <label className={labelClass}>Oth Add</label>
              <input className={inputClass} type="number" step="0.01" value={otherAdd} onChange={e => setOtherAdd(e.target.value)} />
            </div>
            <div>
              <label className={labelClass}>CGST %</label>
              <input className={readonlyClass} value={billTotals.cgstPct || 0} readOnly />
            </div>
            <div>
              <label className={labelClass}>CGST Amt</label>
              <input className={readonlyClass} value={billTotals.cgstAmt.toFixed(2)} readOnly />
            </div>
            <div>
              <label className={labelClass}>SGST %</label>
              <input className={readonlyClass} value={billTotals.sgstPct || 0} readOnly />
            </div>
            <div>
              <label className={labelClass}>SGST Amt</label>
              <input className={readonlyClass} value={billTotals.sgstAmt.toFixed(2)} readOnly />
            </div>
            <div>
              <label className={labelClass}>IGST %</label>
              <input className={readonlyClass} value={billTotals.igstPct || 0} readOnly />
            </div>
            <div>
              <label className={labelClass}>IGST Amt</label>
              <input className={readonlyClass} value={billTotals.igstAmt.toFixed(2)} readOnly />
            </div>
            <div>
              <label className={labelClass}>GST Rate</label>
              <input className={inputClass} type="number" step="0.01" value={gstRate} onChange={e => setGstRate(e.target.value)} />
            </div>
            <div>
              <label className={labelClass}>Round Off</label>
              <input className={readonlyClass} value={billTotals.roundOff.toFixed(2)} readOnly />
            </div>
            <div>
              <label className={labelClass}>Invoice Value</label>
              <input className={readonlyClass} value={billTotals.invoice.toFixed(2)} readOnly />
            </div>
            <div>
              <label className={labelClass}>TDS A/C</label>
              <input className={readonlyClass} value={tdsAccount || '—'} readOnly />
            </div>
            <div>
              <label className={labelClass}>TDS On Amt</label>
              <input
                className={inputClass}
                type="number"
                step="0.01"
                value={tdsOnAmtTouched ? tdsOnAmt : (billTotals.taxable > 0 ? String(billTotals.taxable) : '')}
                onChange={e => {
                  setTdsOnAmtTouched(true);
                  setTdsOnAmt(e.target.value);
                }}
              />
            </div>
            <div>
              <label className={labelClass}>TDS %</label>
              <input
                className={calcInputClass}
                type="number"
                step="0.01"
                value={tdsPercent}
                onChange={e => {
                  setTdsPercentTouched(true);
                  setTdsPercent(e.target.value);
                }}
                placeholder={tdsAccount ? 'Auto from master / PAN' : '—'}
              />
              {!tdsPercentTouched && masterTdsPercent != null && (
                <p className="mt-1 text-[10px] font-semibold text-teal-700">
                  Auto from Transaction Types → {masterTdsPercent}%
                </p>
              )}
              {!tdsPercentTouched && masterTdsPercent == null && panTdsPercent != null && (
                <p className="mt-1 text-[10px] font-semibold text-teal-700">
                  Auto from PAN → {panTdsPercent}%{tdsAccount ? ` · ${tdsAccount}` : ''}
                </p>
              )}
              {!tdsPercentTouched && tdsAccount && millName.trim() && autoTdsPercent == null && (
                <p className="mt-1 text-[10px] font-semibold text-amber-700">TDS A/C from master — enter TDS % (no PAN)</p>
              )}
            </div>
            <div>
              <label className={labelClass}>TDS Amt</label>
              <input className={readonlyClass} value={billTotals.tdsAmt.toFixed(2)} readOnly />
            </div>
            <div>
              <label className={labelClass}>Net After TDS</label>
              <input className={readonlyClass} value={billTotals.net.toFixed(2)} readOnly />
            </div>
          </section>

          <div className="mt-4 flex justify-end">
            <ErpSaveButton
              saving={saving}
              label={
                isEditMode
                  ? (isReturn ? 'Update Mill Return' : 'Update Mill Receipt')
                  : (isReturn ? 'Save Mill Return' : 'Save Mill Receipt')
              }
            />
          </div>
        </ErpFormShell>
      </main>

      {lotPromptOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <h3 className="text-sm font-black uppercase tracking-wide text-gray-900">Lot No. is blank</h3>
            <p className="mt-2 text-sm text-gray-600">Please enter Lot No.:</p>
            <input
              autoFocus
              className={`${inputClass} mt-3`}
              value={lotDraft}
              onChange={e => setLotDraft(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && lotDraft.trim()) {
                  setLotPromptOpen(false);
                  void loadPendingDispatches(lotDraft.trim());
                }
              }}
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setLotPromptOpen(false)} className="rounded-xl border px-4 py-2 text-sm font-bold">Cancel</button>
              <button
                type="button"
                onClick={() => {
                  if (!lotDraft.trim()) return;
                  setLotPromptOpen(false);
                  void loadPendingDispatches(lotDraft.trim());
                }}
                className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-black text-white"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}

      {despPickerOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4">
          <div className="flex max-h-[85vh] w-full max-w-4xl flex-col rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <div>
                <h3 className="text-sm font-black uppercase">Pending Grey Dispatches</h3>
                <p className="text-xs text-gray-500">{millName} · tick every challan on this mill bill{lotNo ? ` · lot ${lotNo} first` : ''}</p>
              </div>
              <button type="button" onClick={() => setDespPickerOpen(false)} className="rounded-lg px-3 py-1.5 text-sm font-bold hover:bg-gray-100">Close</button>
            </div>
            <div className="flex-1 overflow-y-auto">
              <table className="min-w-full text-left text-xs">
                <thead className="sticky top-0 border-b bg-gray-50 text-[10px] uppercase text-gray-500">
                  <tr>
                    <th className="px-3 py-2">
                      <input
                        type="checkbox"
                        aria-label="Select all challans"
                        checked={selectablePending.length > 0 && selectablePending.every(row => pickedDispatchIds.includes(row.id))}
                        onChange={() => {
                          const allPicked = selectablePending.every(row => pickedDispatchIds.includes(row.id));
                          setPickedDispatchIds(allPicked ? [] : selectablePending.map(row => row.id));
                        }}
                      />
                    </th>
                    <th className="px-3 py-2">Desp No</th>
                    <th className="px-3 py-2">Lot</th>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Quality</th>
                    <th className="px-3 py-2 text-right">Desp Mts</th>
                    <th className="px-3 py-2 text-right">Pending</th>
                    <th className="px-3 py-2">Pur Sr</th>
                  </tr>
                </thead>
                <tbody>
                  {orderedPending.map(d => {
                    const already = lines.some(line => line.greyDispatchId === d.id);
                    const picked = pickedDispatchIds.includes(d.id);
                    const lotMatch = lotNo.trim() && String(d.millLotNo || '').trim().toLowerCase() === lotNo.trim().toLowerCase();
                    return (
                      <tr
                        key={d.id}
                        className={`border-b ${already ? 'bg-gray-50 text-gray-400' : 'cursor-pointer hover:bg-teal-50'} ${lotMatch && !already ? 'bg-teal-50/40' : ''}`}
                        onClick={() => {
                          if (already) return;
                          setPickedDispatchIds(prev => prev.includes(d.id) ? prev.filter(id => id !== d.id) : [...prev, d.id]);
                        }}
                      >
                        <td className="px-3 py-2">
                          {already ? (
                            <span className="text-[10px] font-black uppercase">Added</span>
                          ) : (
                            <input
                              type="checkbox"
                              checked={picked}
                              onChange={() => {
                                setPickedDispatchIds(prev => prev.includes(d.id) ? prev.filter(id => id !== d.id) : [...prev, d.id]);
                              }}
                              onClick={e => e.stopPropagation()}
                              aria-label={`Select challan ${d.challanNo || d.srNo || ''}`}
                            />
                          )}
                        </td>
                        <td className="px-3 py-2 font-black text-teal-800">{d.challanNo || d.srNo || '-'}</td>
                        <td className="px-3 py-2 font-semibold">{d.millLotNo || '-'}</td>
                        <td className="px-3 py-2">{formatDate(d.dispatchDate)}</td>
                        <td className="px-3 py-2">{d.quality || '-'}</td>
                        <td className="px-3 py-2 text-right">{d.despMts.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                        <td className="px-3 py-2 text-right font-bold text-teal-800">{d.pendingMts.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                        <td className="px-3 py-2">{d.purSr ?? '-'}</td>
                      </tr>
                    );
                  })}
                  {!orderedPending.length && (
                    <tr>
                      <td colSpan={8} className="px-3 py-8 text-center text-sm text-gray-500">No pending dispatches for this mill.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between border-t px-4 py-3">
              <p className="text-xs font-semibold text-gray-500">{pickedDispatchIds.length} challan{pickedDispatchIds.length === 1 ? '' : 's'} selected</p>
              <button
                type="button"
                disabled={!pickedDispatchIds.length}
                onClick={() => {
                  const chosen = orderedPending.filter(row => pickedDispatchIds.includes(row.id));
                  void addDispatches(chosen);
                }}
                className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-black text-white disabled:opacity-50"
              >
                Add selected challans
              </button>
            </div>
          </div>
        </div>
      )}

      <MillReceiptTakaModal
        open={takaModalOpen}
        rows={availableTakas}
        mode={processType}
        presetSrNos={takaPreset}
        onClose={() => setTakaModalOpen(false)}
        onApply={applyTakas}
      />

      {missingGstDialog}
      <AddPartyConfirmDialog
        open={showAddConfirm}
        partyName={pendingNewParty}
        onNo={() => setShowAddConfirm(false)}
        onYes={() => {
          setShowAddConfirm(false);
          setShowAccountsDialog(true);
        }}
      />
      <AccountsInformationDialog
        open={showAccountsDialog}
        initialName={pendingNewParty}
        initialDetails={newPartyDetails}
        context="mill"
        suggestedAccountType="CREDITORS FOR JOBWORK"
        onClose={() => setShowAccountsDialog(false)}
        onSaved={onPartySaved}
      />
    </div>
  );
};
