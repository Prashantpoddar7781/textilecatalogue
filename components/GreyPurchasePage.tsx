import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ListOrdered, Loader2 } from 'lucide-react';
import { GREY_QUALITY_OPTIONS } from '../constants/greyQualities';
import { getGstDefaultsForTransactionType } from '../constants/erpTransactionTypes';
import { postingPartyAccountType, formatSeriesBillNumber, getGstDocumentType, getItcEligibility, gstReturnSection, postingDiscountAccount, postingSummary } from '../constants/erpTransactionPostingRules';
import { greyPurchasesApi, purchasesApi, salesOrdersApi } from '../services/api';
import { isWrongGstNumber, normalizeGstNumber } from '../services/gstValidation';
import { AccountParty, ErpSession, GreyPurchaseLine, GreyTakaDetailRow, SalesItemMaster, Supplier } from '../types';
import { AccountNameField, partyAccountOptions } from './AccountNameField';
import { AccountsInformationDialog, AddPartyConfirmDialog } from './AccountsInformationDialog';
import { GstTypeSelect, useMissingGstPrompt } from './GstTypeField';
import { gstTypeFromGstin, isNonGstType } from '../utils/partyGst';
import { ErpPageBack } from './ErpPageBack';
import { PhotoEntryButton } from './PhotoEntryButton';
import { PhotoExtraction } from '../services/api';
import { PhotoPartyDetails, matchPhotoParty, photoPartyDetails, photoPartyState } from '../utils/photoEntry';
import { ErpTopMenu } from './ErpTopMenu';
import { DeleteEntryButton } from './DeleteEntryButton';
import { ErpFormShell } from './ErpFormShell';
import { ErpSaveButton } from './ErpSaveButton';
import { TakaDetailsModal } from './TakaDetailsModal';
import { MasterNameInput } from './MasterNameInput';
import { QualityInformationDialog } from './QualityInformationDialog';
import { partyDhara } from '../utils/partyBillingTerms';
import { useVoucherJump } from '../hooks/useVoucherJump';
import { copyLines } from '../hooks/useEntryCopyPaste';
import { stashContinueEntry, takeContinueEntry } from '../utils/continueEntry';
import { parseVoucherNumber } from '../utils/parseVoucherNumber';

interface Props {
  onBack: () => void;
  erpSession?: ErpSession | null;
}

const today = () => new Date().toISOString().slice(0, 10);
const toNum = (v: string | number) => Number(v) || 0;
const round2 = (v: number) => Math.round((Number(v) || 0) * 100) / 100;
const money = (v: number) => round2(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inputClass = 'w-full rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-sm font-semibold outline-none focus:border-indigo-400';
const labelClass = 'mb-1 block text-[10px] font-black uppercase tracking-wide text-gray-500';
const calcInputClass = 'w-full rounded-lg border border-violet-200 bg-white px-2.5 py-2 text-sm font-bold outline-none focus:border-violet-400';
const readonlyClass = 'w-full rounded-lg border border-gray-200 bg-gray-100 px-2.5 py-2 text-sm font-semibold';

export const GreyPurchasePage: React.FC<Props> = ({ onBack, erpSession }) => {
  const editId = useMemo(() => new URLSearchParams(window.location.search).get('edit'), []);
  const requestedVoucher = useMemo(
    () => parseVoucherNumber(new URLSearchParams(window.location.search).get('voucher')),
    []
  );
  const isEditMode = Boolean(editId);
  const GREY_TYPE = 'GREY PURCHASE';
  const gstDocumentType = getGstDocumentType(GREY_TYPE);
  const gstReturn = gstReturnSection(GREY_TYPE);
  const itcEligibility = getItcEligibility(GREY_TYPE);
  const discountAccount = postingDiscountAccount(GREY_TYPE);

  const [companyName, setCompanyName] = useState('');
  const [businessState, setBusinessState] = useState('');
  const [states, setStates] = useState<string[]>([]);
  const [stateCodes, setStateCodes] = useState<Array<{ code: string; name: string }>>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierId, setSupplierId] = useState('');
  const [continued] = useState(() => takeContinueEntry());
  const [partyName, setPartyName] = useState(continued?.partyName || '');
  const [partyGstin, setPartyGstin] = useState('');
  const [partyMsme, setPartyMsme] = useState('');
  const [gstFromMaster, setGstFromMaster] = useState(false);
  const { askIfMissing, dialog: missingGstDialog } = useMissingGstPrompt();
  const [quality, setQuality] = useState('');
  const [srNo, setSrNo] = useState('1');
  const [typeBillNumber, setTypeBillNumber] = useState<number | null>(null);
  const [voucherInput, setVoucherInput] = useState('');
  const [orderNo, setOrderNo] = useState('0');
  const [hsnCode, setHsnCode] = useState('');
  const [billNo, setBillNo] = useState('');
  const [brokerName, setBrokerName] = useState('');
  const [billDate, setBillDate] = useState(today());
  const [checkerName, setCheckerName] = useState('');
  const [recTaka, setRecTaka] = useState('');
  const [recMts, setRecMts] = useState('');
  const [purRate, setPurRate] = useState('');
  const [remarks, setRemarks] = useState('');
  const [grossAmount, setGrossAmount] = useState(0);
  const [discountPercent, setDiscountPercent] = useState('');
  const [discountAmount, setDiscountAmount] = useState(0);
  const [taxableBeforeOther, setTaxableBeforeOther] = useState(0);
  const [otherAddBefore, setOtherAddBefore] = useState('');
  const [otherLessBefore, setOtherLessBefore] = useState('');
  const [taxableAmount, setTaxableAmount] = useState(0);
  const [stateCode, setStateCode] = useState('');
  const [placeOfSupply, setPlaceOfSupply] = useState('');
  const [gstTypeLabel, setGstTypeLabel] = useState('');
  const [gstRate, setGstRate] = useState('5');
  const [cgstRate, setCgstRate] = useState('0');
  const [cgstAmount, setCgstAmount] = useState('0');
  const [sgstRate, setSgstRate] = useState('0');
  const [sgstAmount, setSgstAmount] = useState('0');
  const [igstRate, setIgstRate] = useState('0');
  const [igstAmount, setIgstAmount] = useState('0');
  const [payableAmount, setPayableAmount] = useState(0);
  const [otherAddAfter, setOtherAddAfter] = useState('');
  const [otherLessAfter, setOtherLessAfter] = useState('');
  const [netAmount, setNetAmount] = useState(0);
  const [roundOff, setRoundOff] = useState(0);
  const [paid, setPaid] = useState(false);
  const [paidDate, setPaidDate] = useState('');
  const [despatchMts, setDespatchMts] = useState('0');
  const [takaDetails, setTakaDetails] = useState<GreyTakaDetailRow[]>([]);
  const [takaModalOpen, setTakaModalOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [pendingNewParty, setPendingNewParty] = useState('');
  const [showAddConfirm, setShowAddConfirm] = useState(false);
  const [showAccountsDialog, setShowAccountsDialog] = useState(false);
  const [allowUnknownParty, setAllowUnknownParty] = useState(false);
  const [newPartyDetails, setNewPartyDetails] = useState<PhotoPartyDetails | null>(null);
  const [qualityItems, setQualityItems] = useState<SalesItemMaster[]>([]);
  const [qualityPrompt, setQualityPrompt] = useState('');
  const [qualityDialogOpen, setQualityDialogOpen] = useState(false);
  const [success, setSuccess] = useState(continued?.notice || '');
  const [nextBlank, setNextBlank] = useState<number | null>(continued?.voucher ?? null);
  const voucherJump = useVoucherJump({
    module: 'grey-purchase',
    transactionType: GREY_TYPE,
    currentId: isEditMode ? editId : null,
    shownNumber: typeBillNumber,
    nextBlank,
    onMissing: (voucher, info) => {
      if (editId) {
        stashContinueEntry({ partyName, voucher, notice: info.message });
        window.location.href = `/erp/grey-purchase?voucher=${voucher}`;
        return;
      }
      if (Number(typeBillNumber) === voucher) {
        setVoucherInput(formatSeriesBillNumber(GREY_TYPE, voucher) || String(voucher));
        if (info.message) setSuccess(info.message);
        return;
      }
      setTypeBillNumber(voucher);
      if (info.message) setSuccess(info.message);
    },
    onNotice: message => { if (message) setSuccess(message); },
    onError: setError
  });
  useEffect(() => {
    setVoucherInput(formatSeriesBillNumber(GREY_TYPE, typeBillNumber) || '');
  }, [typeBillNumber]);

  const gstInvalid = isWrongGstNumber(partyGstin);
  const needsManualState = !normalizeGstNumber(partyGstin) && !placeOfSupply;

  // Gross = Rec. Mts × Pur Rate (taka is count of pieces making up those meters)
  useEffect(() => {
    setGrossAmount(round2(toNum(recMts) * toNum(purRate)));
  }, [recMts, purRate]);

  // Disc amt auto from disc %
  useEffect(() => {
    const pct = toNum(discountPercent);
    setDiscountAmount(round2(grossAmount * pct / 100));
  }, [discountPercent, grossAmount]);

  const itemLines: GreyPurchaseLine[] = useMemo(() => {
    const lineGross = grossAmount;
    const lineNet = netAmount;
    if (!quality && !toNum(recTaka) && !toNum(recMts) && !lineGross) {
      return [];
    }
    return [{
      quality: quality || '-',
      taka: toNum(recTaka),
      mts: toNum(recMts),
      rate: toNum(purRate),
      grossAmount: lineGross,
      netAmount: lineNet,
      remark: remarks || null
    }];
  }, [quality, recTaka, recMts, purRate, grossAmount, netAmount, remarks]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const [meta, suppliersRes] = await Promise.all([
          greyPurchasesApi.getMeta(),
          purchasesApi.getSuppliers()
        ]);
        if (cancelled) return;
        setCompanyName(meta.companyName || '');
        setBusinessState(meta.businessState || '');
        setStates(meta.states || []);
        setStateCodes(meta.stateCodes || []);
        if (!isEditMode) setSrNo(String(meta.nextSrNo || 1));
        setNextBlank(meta.nextTypeBillNumber || null);
        if (!isEditMode) setTypeBillNumber(continued?.voucher || requestedVoucher || meta.nextTypeBillNumber || null);
        if (!isEditMode) {
          const d = getGstDefaultsForTransactionType(
            'GREY PURCHASE',
            meta.defaultGstRate ?? 5,
            meta.defaultHsnCode || '5407'
          );
          setHsnCode(d.hsnCode);
          setGstRate(String(d.gstRate));
        }
        setPlaceOfSupply(meta.businessState || '');
        setSuppliers(suppliersRes.suppliers || []);
        salesOrdersApi.getItems().then(result => {
          if (!cancelled) setQualityItems(result.items || []);
        }).catch(() => undefined);

        if (isEditMode && editId) {
          const { entry } = await greyPurchasesApi.getById(editId);
          if (cancelled) return;
          setCompanyName(entry.companyName || meta.companyName || '');
          setSupplierId(entry.supplierId || '');
          setPartyName(entry.partyName);
          setPartyGstin(entry.partyGstin || '');
          setPartyMsme(entry.partyMsme || '');
          setQuality(entry.quality || '');
          setSrNo(String(entry.srNo ?? ''));
          setTypeBillNumber(entry.typeBillNumber ?? entry.srNo ?? null);
          setOrderNo(entry.orderNo || '0');
          setHsnCode(entry.hsnCode || meta.defaultHsnCode || '');
          setBillNo(entry.billNo || '');
          setBrokerName(entry.brokerName || '');
          setBillDate(entry.billDate ? entry.billDate.slice(0, 10) : today());
          setCheckerName(entry.checkerName || '');
          setRecTaka(String(entry.recTaka || ''));
          setRecMts(String(entry.recMts || ''));
          setPurRate(String(entry.purRate || ''));
          setRemarks(entry.remarks || '');
          setDiscountPercent(String(entry.discountPercent || ''));
          setOtherAddBefore(String(entry.otherAddBefore || ''));
          setOtherLessBefore(String(entry.otherLessBefore || ''));
          setOtherAddAfter(String(entry.otherAddAfter || ''));
          setOtherLessAfter(String(entry.otherLessAfter || ''));
          setStateCode(entry.stateCode || '');
          setPlaceOfSupply(entry.placeOfSupply || meta.businessState || '');
          setGstRate(String(entry.gstRate ?? 5));
          setPaid(entry.paid);
          setPaidDate(entry.paidDate ? entry.paidDate.slice(0, 10) : '');
          setDespatchMts(String(entry.despatchMts || '0'));
          setTakaDetails(Array.isArray(entry.takaDetails) ? entry.takaDetails : []);
          if (entry.supplierId) {
            const match = (suppliersRes.suppliers || []).find(s => s.id === entry.supplierId);
            if (match?.gstNumber) setGstFromMaster(true);
          }
        }
      } catch (err: any) {
        if (!cancelled) setError(err.message || 'Could not load grey purchase.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [editId, isEditMode]);

  const knownSupplier = (name: string) =>
    suppliers.find(s => s.name.toLowerCase() === name.trim().toLowerCase());

  const knownQualityName = (name: string) => {
    const key = name.trim().toLowerCase();
    if (!key) return '';
    const legacy = GREY_QUALITY_OPTIONS.find(option => option.toLowerCase() === key);
    if (legacy) return legacy;
    const item = qualityItems.find(row =>
      String(row.finishType || '').toUpperCase() === 'GREY'
      && (row.name.toLowerCase() === key || row.mainScreen.toLowerCase() === key)
    );
    return item?.name || '';
  };

  const askQuality = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const canonical = knownQualityName(trimmed);
    if (canonical) {
      if (canonical !== quality) setQuality(canonical);
      return;
    }
    setQualityPrompt(trimmed);
  };

  const promptIfNewParty = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (knownSupplier(trimmed)) return;
    setPendingNewParty(trimmed);
    setShowAddConfirm(true);
  };

  const commitParty = (supplier: Supplier) => {
    setSupplierId(supplier.id);
    setPartyName(supplier.name);
    if (supplier.gstNumber) {
      setPartyGstin(supplier.gstNumber);
      setGstFromMaster(true);
      const code = supplier.gstNumber.replace(/[^0-9A-Za-z]/g, '').slice(0, 2);
      setGstTypeLabel(gstTypeFromGstin(supplier.gstNumber, businessState));
      setStateCode(code);
      const matched = stateCodes.find(s => s.code === code);
      if (matched) setPlaceOfSupply(matched.name);
      else if (supplier.state) setPlaceOfSupply(supplier.state);
    } else {
      setGstFromMaster(false);
      if (supplier.state) {
        setPlaceOfSupply(supplier.state);
        const matched = stateCodes.find(s => s.name.toLowerCase() === supplier.state!.toLowerCase());
        if (matched) setStateCode(matched.code);
      }
    }
    if (supplier.msmeType) setPartyMsme(supplier.msmeType);
    setBrokerName(supplier.brokerName || '');
    if (!isEditMode) setDiscountPercent(String(partyDhara(supplier) || ''));
  };

  const applyParty = (supplier: Supplier | null) => {
    if (!supplier) {
      setSupplierId('');
      setGstFromMaster(false);
      return;
    }
    if (!String(supplier.gstNumber || '').trim()) {
      askIfMissing(supplier, () => commitParty(supplier), () => {
        setPartyName('');
        setSupplierId('');
        setPartyGstin('');
        setGstFromMaster(false);
      });
      return;
    }
    commitParty(supplier);
  };

  const applyPhoto = (x: PhotoExtraction) => {
    const notes: string[] = [];
    const match = matchPhotoParty<Supplier>(suppliers, x);
    if (match) {
      applyParty(match);
    } else if (x.party.name) {
      applyParty(null);
      setPartyName(x.party.name);
      if (x.party.gstin) {
        setPartyGstin(x.party.gstin);
        setStateCode(x.party.gstin.slice(0, 2));
      }
      const pos = photoPartyState(x);
      if (pos) setPlaceOfSupply(pos);
      setPendingNewParty(x.party.name);
      setNewPartyDetails(photoPartyDetails(x));
      setShowAddConfirm(true);
      notes.push(`"${x.party.name}" is not in your party master — add it with the details from the bill.`);
    }
    if (x.docNo) setBillNo(x.docNo);
    if (x.docDate) setBillDate(x.docDate);
    if (x.broker) setBrokerName(x.broker);
    if (x.remarks) setRemarks(x.remarks);
    const hsn = x.hsn || x.lines.find(line => line.hsn)?.hsn;
    if (hsn) setHsnCode(hsn);
    const rate = x.gstRate || x.lines.find(line => line.gstRate)?.gstRate;
    if (rate) setGstRate(String(rate));
    const takas = x.takaCount || x.lines.reduce((s, line) => s + line.takas, 0);
    const mts = x.totalMts || x.lines.reduce((s, line) => s + line.mts, 0);
    if (takas) setRecTaka(String(takas));
    if (mts) setRecMts(String(Math.round(mts * 100) / 100));
    const rated = x.lines.filter(line => line.rate > 0);
    if (rated.length) {
      setPurRate(String(rated[0].rate));
      if (new Set(rated.map(line => line.rate)).size > 1) {
        notes.push('The bill has more than one rate — the first rate was used; check the amount.');
      }
    }
    const qualityName = x.lines.find(line => line.description)?.description;
    if (qualityName) {
      const known = GREY_QUALITY_OPTIONS.find(q => q.toLowerCase() === qualityName.toLowerCase());
      setQuality(known || qualityName);
    }
    if (x.discountPercent) setDiscountPercent(String(x.discountPercent));
    if (x.otherAdd) setOtherAddBefore(String(x.otherAdd));
    if (x.otherLess) setOtherLessBefore(String(x.otherLess));
    if (x.lines.length > 1) notes.push('Taka-wise metres can be entered in Taka Details if needed.');
    return notes;
  };

  const onPartySaved = (party: AccountParty) => {
    const supplier: Supplier = {
      id: party.id,
      userId: '',
      name: party.name,
      gstNumber: party.gstNumber,
      panNumber: party.panNumber,
      mobileNumber: party.mobileNumber,
      address: party.address,
      city: party.city,
      state: party.state,
      pincode: party.pincode,
      msmeType: party.msmeType,
      accountType: party.accountType,
      dhara: party.dhara,
      graceDays: party.graceDays,
      interestRate: party.interestRate,
      brokerName: party.brokerName,
      createdAt: '',
      updatedAt: ''
    };
    setSuppliers(prev => (prev.some(row => row.id === party.id) ? prev : [...prev, supplier]));
    setAllowUnknownParty(false);
    applyParty(supplier);
  };

  const recalculate = useCallback(async () => {
    try {
      const { totals } = await greyPurchasesApi.calculate({
        grossAmount,
        discountPercent: toNum(discountPercent),
        discountAmount,
        otherAddBefore: toNum(otherAddBefore),
        otherLessBefore: toNum(otherLessBefore),
        otherAddAfter: toNum(otherAddAfter),
        otherLessAfter: toNum(otherLessAfter),
        gstRate: toNum(gstRate),
        gstType: gstTypeLabel,
        placeOfSupply,
        stateCode,
        partyGstin,
        supplierState: placeOfSupply
      });
      setTaxableBeforeOther(Number(totals.taxableBeforeOther ?? totals.taxableAmount ?? 0));
      setTaxableAmount(Number(totals.taxableAmount ?? 0));
      if (totals.stateCode) setStateCode(String(totals.stateCode));
      if (totals.placeOfSupply) setPlaceOfSupply(String(totals.placeOfSupply));
      setGstTypeLabel(String(totals.gstTypeLabel || totals.gstType || ''));
      setCgstRate(String(totals.cgstRate ?? 0));
      setCgstAmount(String(totals.cgstAmount ?? 0));
      setSgstRate(String(totals.sgstRate ?? 0));
      setSgstAmount(String(totals.sgstAmount ?? 0));
      setIgstRate(String(totals.igstRate ?? 0));
      setIgstAmount(String(totals.igstAmount ?? 0));
      setPayableAmount(Number(totals.payableAmount ?? 0));
      setRoundOff(Number(totals.roundOff ?? 0));
      setNetAmount(Number(totals.netAmount ?? 0));
    } catch {
      // keep current values
    }
  }, [
    discountAmount, discountPercent, grossAmount, gstRate, otherAddAfter, otherAddBefore,
    otherLessAfter, otherLessBefore, partyGstin, placeOfSupply, stateCode, gstTypeLabel
  ]);

  useEffect(() => {
    const timer = setTimeout(() => { void recalculate(); }, 250);
    return () => clearTimeout(timer);
  }, [recalculate]);

  const onStateCodeChange = (code: string) => {
    setStateCode(code);
    const matched = stateCodes.find(s => s.code === code);
    if (matched) setPlaceOfSupply(matched.name);
  };

  const onPlaceOfSupplyChange = (name: string) => {
    setPlaceOfSupply(name);
    const matched = stateCodes.find(s => s.name === name);
    if (matched) setStateCode(matched.code);
  };

  const heldId = useRef(editId || '');

  const buildPayload = () => ({
        companyName,
        supplierId: supplierId || undefined,
        partyName: partyName.trim(),
        partyGstin: normalizeGstNumber(partyGstin) || undefined,
        partyMsme: partyMsme || undefined,
        quality,
        srNo: toNum(srNo),
        typeBillNumber: parseVoucherNumber(voucherInput) || typeBillNumber || undefined,
        orderNo,
        hsnCode,
        billNo,
        brokerName,
        billDate,
        checkerName,
        recTaka: toNum(recTaka),
        recMts: toNum(recMts),
        purRate: toNum(purRate),
        takaDetails,
        lineItems: itemLines,
        grossAmount,
        discountPercent: toNum(discountPercent),
        discountAmount,
        otherAddBefore: toNum(otherAddBefore),
        otherLessBefore: toNum(otherLessBefore),
        otherAddAfter: toNum(otherAddAfter),
        otherLessAfter: toNum(otherLessAfter),
        placeOfSupply,
        stateCode,
        gstRate: toNum(gstRate),
        gstType: gstTypeLabel || undefined,
        paid,
        paidDate: paidDate || undefined,
        despatchMts: toNum(despatchMts),
        remarks
  });

  const handleSave = async (options?: { stay?: boolean }) => {
    if (!partyName.trim()) {
      setError('Party A/C is required.');
      return false;
    }
    if (!knownSupplier(partyName) && !allowUnknownParty) {
      promptIfNewParty(partyName);
      return false;
    }
    if (needsManualState) {
      setError('Select state / GST type source: party GSTIN or state.');
      return false;
    }
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const payload = buildPayload();
      const id = (isEditMode && editId) || heldId.current;
      if (id) {
        await greyPurchasesApi.update(id, payload);
        setSuccess('Grey purchase updated.');
        if (options?.stay) heldId.current = id;
      } else {
        const created = await greyPurchasesApi.create(payload);
        const voucher = formatSeriesBillNumber('GREY PURCHASE', created.entry?.typeBillNumber ?? typeBillNumber);
        setSuccess(voucher
          ? `Grey purchase saved as ${voucher} and posted to godown inventory.`
          : 'Grey purchase saved and posted to godown inventory.');
        if (options?.stay) {
          heldId.current = created.entry.id;
          return true;
        }
        setBillNo('');
        setRecTaka('');
        setRecMts('');
        setPurRate('');
        setDiscountPercent('');
        setOtherAddBefore('');
        setOtherLessBefore('');
        setOtherAddAfter('');
        setOtherLessAfter('');
        setRemarks('');
        setQuality('');
        setTakaDetails([]);
        const meta = await greyPurchasesApi.getMeta();
        setSrNo(String(meta.nextSrNo || 1));
        setTypeBillNumber(meta.nextTypeBillNumber ?? null);
      }
      return true;
    } catch (err: any) {
      setError(err.message || 'Could not save grey purchase.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const copiedGreyBody = (snapshot: unknown) => {
    const body = snapshot as Record<string, any>;
    const { typeBillNumber: _voucher, srNo: _sr, ...rest } = body;
    return { ...rest, lineItems: copyLines(rest.lineItems) };
  };

  const pasteCopiedEntry = async (snapshot: unknown) => {
    const created = await greyPurchasesApi.create(copiedGreyBody(snapshot));
    window.location.href = `/erp/grey-purchase?edit=${created.entry.id}`;
  };

  const applyCopiedHere = async (snapshot: unknown) => {
    if (!editId) {
      await pasteCopiedEntry(snapshot);
      return;
    }
    await greyPurchasesApi.update(editId, copiedGreyBody(snapshot));
    window.location.href = `/erp/grey-purchase?edit=${editId}`;
  };

  const deleteDocument = async () => {
    if (!editId) return;
    try {
      await greyPurchasesApi.delete(editId);
      window.location.href = '/erp/grey-purchase';
    } catch (err: any) {
      setError(err.message || 'Could not delete this entry.');
    }
  };

  const isLocal = !/inter|central|igst/i.test(gstTypeLabel);

  return (
    <div className="min-h-screen bg-[#F6F7FB]">
      <ErpTopMenu
        title="Grey Purchase Entry"
        erpSession={erpSession}
        onBackToCatalogue={() => { window.location.href = '/'; }}
      />

      <main className="mx-auto max-w-[1400px] px-4 py-5">
        <div className="mb-4 flex items-center justify-between">
          <ErpPageBack onBack={onBack} className="flex items-center gap-2 text-sm font-bold text-gray-600 hover:text-gray-900" />
          <div className="flex items-center gap-3">
            <PhotoEntryButton kind="grey_purchase" onApply={applyPhoto} disabled={loading} />
            {isEditMode && <DeleteEntryButton onDelete={deleteDocument} disabled={saving} />}
            <p className="text-xs font-black uppercase tracking-wide text-violet-700">
              {isEditMode ? 'Edit Grey Purchase' : 'Grey Purchase'}
            </p>
          </div>
        </div>

        {error && <div className="mb-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</div>}
        {success && <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">{success}</div>}

        {loading ? (
          <div className="flex items-center justify-center py-20 text-sm text-gray-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Loading...
          </div>
        ) : (
          <>
          <ErpFormShell
            onSave={() => { void handleSave(); }}
            saving={saving}
            className="space-y-4"
            entryCopy={{
              key: GREY_TYPE,
              label: `GREY PURCHASE ${formatSeriesBillNumber(GREY_TYPE, typeBillNumber) || voucherInput || ''}`.trim(),
              saved: Boolean((isEditMode && editId) || heldId.current),
              canCopy: () => Boolean(partyName.trim() && (toNum(recMts) > 0 || toNum(grossAmount) > 0 || itemLines.some(line => String(line.quality || '').trim()))),
              capture: () => {
                const payload = buildPayload();
                return { ...payload, lineItems: copyLines(payload.lineItems) };
              },
              save: () => handleSave({ stay: true }),
              paste: pasteCopiedEntry,
              applyHere: applyCopiedHere,
              onError: message => setError(message)
            }}
          >
            <form onSubmit={e => e.preventDefault()} className="space-y-4">
            <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
              <div className="grid gap-3 md:grid-cols-4 xl:grid-cols-6">
                <label className="xl:col-span-2">
                  <span className={labelClass}>Company</span>
                  <input className={inputClass} value={companyName} onChange={e => setCompanyName(e.target.value)} />
                </label>
                <label className="xl:col-span-2">
                  <span className={labelClass}>Party A/C</span>
                  <AccountNameField
                    className={inputClass}
                    value={partyName}
                    options={partyAccountOptions(suppliers)}
                    required
                    onChange={name => {
                      setPartyName(name);
                      setAllowUnknownParty(false);
                      const match = knownSupplier(name);
                      applyParty(match || null);
                    }}
                    onBlur={promptIfNewParty}
                  />
                </label>
                <label>
                  <span className={labelClass}>Voucher No.</span>
                  <input
                    className={inputClass}
                    value={voucherInput}
                    onChange={e => setVoucherInput(e.target.value)}
                    {...voucherJump.voucherFieldProps}
                  />
                </label>
                <label className="xl:col-span-2">
                  <span className={labelClass}>GST Document{gstReturn !== 'NONE' ? ` · ${gstReturn}` : ''}{itcEligibility ? ` · ITC ${itcEligibility}` : ''}</span>
                  <input className={readonlyClass} value={gstDocumentType || '—'} readOnly />
                </label>
                <label className="xl:col-span-2">
                  <span className={labelClass}>Posts To</span>
                  <input className={readonlyClass} value={postingSummary(GREY_TYPE)} readOnly />
                </label>
                <label>
                  <span className={labelClass}>Quality</span>
                  <input
                    list="grey-quality-list"
                    className={inputClass}
                    value={quality}
                    onChange={e => setQuality(e.target.value)}
                    onBlur={e => askQuality(e.target.value)}
                    placeholder="Type or pick a quality"
                  />
                  <datalist id="grey-quality-list">
                    {Array.from(new Set([
                      ...GREY_QUALITY_OPTIONS,
                      ...qualityItems.filter(row => String(row.finishType || '').toUpperCase() === 'GREY').map(row => row.name)
                    ])).map(name => <option key={name} value={name} />)}
                  </datalist>
                </label>
                <label>
                  <span className={labelClass}>HSN Code</span>
                  <input className={inputClass} value={hsnCode} onChange={e => setHsnCode(e.target.value)} />
                </label>
                <label>
                  <span className={labelClass}>Sr. No.</span>
                  <input className={inputClass} value={srNo} onChange={e => setSrNo(e.target.value)} />
                </label>
                <label>
                  <span className={labelClass}>Order No.</span>
                  <input className={inputClass} value={orderNo} onChange={e => setOrderNo(e.target.value)} />
                </label>
                <label>
                  <span className={labelClass}>Party Bill No.</span>
                  <input className={inputClass} value={billNo} onChange={e => setBillNo(e.target.value)} />
                </label>
                <label>
                  <span className={labelClass}>Broker</span>
                  <MasterNameInput
                    className={inputClass}
                    listId="grey-purchase-brokers"
                    value={brokerName}
                    onChange={setBrokerName}
                    suggestPattern={/broker|brok/i}
                    suggestedAccountType={postingPartyAccountType('PURCHASE (COMM)') || 'CREDITORS FOR BROKERAGE'}
                    context="other"
                  />
                </label>
                <label>
                  <span className={labelClass}>Date</span>
                  <input type="date" className={inputClass} value={billDate} onChange={e => setBillDate(e.target.value)} />
                </label>
                <label>
                  <span className={labelClass}>Checker</span>
                  <input className={inputClass} value={checkerName} onChange={e => setCheckerName(e.target.value)} />
                </label>
                <label className="xl:col-span-2">
                  <span className={labelClass}>Party GSTIN {gstFromMaster ? '(from master)' : ''}</span>
                  <input
                    className={`${inputClass} ${gstInvalid ? 'border-amber-400 bg-amber-50' : ''}`}
                    value={partyGstin}
                    onChange={e => {
                      setPartyGstin(e.target.value.toUpperCase());
                      setGstFromMaster(false);
                      const code = e.target.value.replace(/[^0-9A-Za-z]/g, '').slice(0, 2);
                      if (code.length === 2) {
                        setStateCode(code);
                        const matched = stateCodes.find(s => s.code === code);
                        if (matched) setPlaceOfSupply(matched.name);
                      }
                    }}
                    maxLength={15}
                  />
                  {gstInvalid && (
                    <span className="mt-1 flex items-center gap-1 text-xs font-bold text-amber-700">
                      <AlertCircle className="h-3.5 w-3.5" />
                      Wrong GST number
                    </span>
                  )}
                </label>
                <label>
                  <span className={labelClass}>Party MSME</span>
                  <input className={inputClass} value={partyMsme} onChange={e => setPartyMsme(e.target.value)} />
                </label>
              </div>
            </section>

            <section className="rounded-2xl border border-violet-200 bg-violet-50/70 p-4 shadow-sm">
              <p className="mb-3 text-[10px] font-black uppercase tracking-widest text-violet-700">Bill Amount · Calculation Series</p>
              <div className="grid gap-3 md:grid-cols-4 xl:grid-cols-6">
                <label>
                  <span className={labelClass}>Rec. Taka</span>
                  <div className="flex gap-1">
                    <input
                      className={calcInputClass}
                      type="number"
                      step="0.01"
                      data-erp-enter-custom
                      value={recTaka}
                      onChange={e => setRecTaka(e.target.value)}
                      onKeyDown={e => {
                        if (e.key !== 'Enter') return;
                        e.preventDefault();
                        e.stopPropagation();
                        setTakaModalOpen(true);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setTakaModalOpen(true)}
                      className="flex shrink-0 items-center gap-1 rounded-lg border border-violet-300 bg-white px-2 text-[10px] font-black uppercase text-violet-700 hover:bg-violet-100"
                      title="Taka Details"
                    >
                      <ListOrdered className="h-3.5 w-3.5" />
                      Taka
                    </button>
                  </div>
                </label>
                <label>
                  <span className={labelClass}>Rec. Mts.</span>
                  <input className={calcInputClass} type="number" step="0.01" value={recMts} onChange={e => setRecMts(e.target.value)} />
                </label>
                <label>
                  <span className={labelClass}>Pur Rate</span>
                  <input className={calcInputClass} type="number" step="0.01" value={purRate} onChange={e => setPurRate(e.target.value)} />
                </label>
                <label className="md:col-span-2 xl:col-span-2">
                  <span className={labelClass}>Remark</span>
                  <input className={calcInputClass} value={remarks} onChange={e => setRemarks(e.target.value)} />
                </label>
                <label>
                  <span className={labelClass}>1. Gross Amt</span>
                  <input className={`${calcInputClass} bg-violet-100`} readOnly value={money(grossAmount)} />
                </label>
                <label>
                  <span className={labelClass}>2. Disc %</span>
                  <input className={calcInputClass} type="number" step="0.01" value={discountPercent} onChange={e => setDiscountPercent(e.target.value)} />
                </label>
                <label>
                  <span className={labelClass}>2. Disc Amt</span>
                  <input className={`${calcInputClass} bg-violet-100`} readOnly value={money(discountAmount)} />
                </label>
                {discountAccount && (
                  <label>
                    <span className={labelClass}>Disc A/C</span>
                    <input className={readonlyClass} value={discountAccount} readOnly />
                  </label>
                )}
                <label>
                  <span className={labelClass}>3. Taxable Value</span>
                  <input className={calcInputClass} readOnly value={money(taxableBeforeOther)} />
                </label>
                <label>
                  <span className={labelClass}>4. Other Add</span>
                  <input className={calcInputClass} type="number" step="0.01" value={otherAddBefore} onChange={e => setOtherAddBefore(e.target.value)} />
                </label>
                <label>
                  <span className={labelClass}>4. Other Less</span>
                  <input className={calcInputClass} type="number" step="0.01" value={otherLessBefore} onChange={e => setOtherLessBefore(e.target.value)} />
                </label>
                <label>
                  <span className={labelClass}>Taxable (after add/less)</span>
                  <input className={calcInputClass} readOnly value={money(taxableAmount)} />
                </label>
                <label>
                  <span className={labelClass}>5. State Code</span>
                  <select
                    className={calcInputClass}
                    value={stateCode}
                    onChange={e => onStateCodeChange(e.target.value)}
                    disabled={Boolean(normalizeGstNumber(partyGstin))}
                  >
                    <option value="">Select</option>
                    {stateCodes.map(s => (
                      <option key={s.code} value={s.code}>{s.code} — {s.name}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className={labelClass}>5. State / Place</span>
                  <select
                    className={calcInputClass}
                    value={placeOfSupply}
                    onChange={e => onPlaceOfSupplyChange(e.target.value)}
                    disabled={Boolean(normalizeGstNumber(partyGstin))}
                  >
                    <option value="">Select state</option>
                    {states.map(state => (
                      <option key={state} value={state}>{state}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className={labelClass}>5. GST Type</span>
                  <GstTypeSelect
                    className={calcInputClass}
                    value={gstTypeLabel}
                    onChange={value => {
                      setGstTypeLabel(value);
                      if (isNonGstType(value)) setGstRate('0');
                      else if (toNum(gstRate) === 0) {
                        setGstRate(String(getGstDefaultsForTransactionType(GREY_TYPE, 5, '5407').gstRate || 5));
                      }
                    }}
                  />
                </label>
                <label>
                  <span className={labelClass}>GST %</span>
                  <input className={calcInputClass} type="number" step="0.01" value={gstRate} onChange={e => setGstRate(e.target.value)} />
                </label>
                {isLocal || !gstTypeLabel || gstTypeLabel === 'none' ? (
                  <>
                    <label>
                      <span className={labelClass}>6. CGST % / Amt</span>
                      <div className="grid grid-cols-2 gap-1">
                        <input className={calcInputClass} readOnly value={cgstRate} />
                        <input className={calcInputClass} readOnly value={money(toNum(cgstAmount))} />
                      </div>
                    </label>
                    <label>
                      <span className={labelClass}>6. SGST % / Amt</span>
                      <div className="grid grid-cols-2 gap-1">
                        <input className={calcInputClass} readOnly value={sgstRate} />
                        <input className={calcInputClass} readOnly value={money(toNum(sgstAmount))} />
                      </div>
                    </label>
                  </>
                ) : (
                  <label>
                    <span className={labelClass}>6. IGST % / Amt</span>
                    <div className="grid grid-cols-2 gap-1">
                      <input className={calcInputClass} readOnly value={igstRate} />
                      <input className={calcInputClass} readOnly value={money(toNum(igstAmount))} />
                    </div>
                  </label>
                )}
                <label>
                  <span className={labelClass}>7. Payable Amount</span>
                  <input className={calcInputClass} readOnly value={money(payableAmount)} />
                </label>
                <label>
                  <span className={labelClass}>8. Other Add</span>
                  <input className={calcInputClass} type="number" step="0.01" value={otherAddAfter} onChange={e => setOtherAddAfter(e.target.value)} />
                </label>
                <label>
                  <span className={labelClass}>8. Other Less</span>
                  <input className={calcInputClass} type="number" step="0.01" value={otherLessAfter} onChange={e => setOtherLessAfter(e.target.value)} />
                </label>
                <label>
                  <span className={labelClass}>Round Off</span>
                  <input className={calcInputClass} readOnly value={money(roundOff)} />
                </label>
                <label>
                  <span className={labelClass}>9. Net Amount</span>
                  <input className={`${calcInputClass} bg-violet-100`} readOnly value={money(netAmount)} />
                </label>
              </div>
              {needsManualState && (
                <p className="mt-2 text-xs font-bold text-amber-700">No party GSTIN — select state to apply CGST/SGST or IGST.</p>
              )}
              {businessState && placeOfSupply && (
                <p className="mt-2 text-xs text-violet-700">
                  Company state: {businessState} · Party state: {placeOfSupply} → {gstTypeLabel || '—'}
                </p>
              )}
            </section>

            <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
              <h3 className="mb-3 text-xs font-black uppercase tracking-wide text-gray-900">Items (auto from Rec. details)</h3>
              <div className="overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead className="border-b bg-gray-50 text-[10px] uppercase text-gray-500">
                    <tr>
                      <th className="p-2">Quality</th>
                      <th className="p-2 text-right">Taka</th>
                      <th className="p-2 text-right">Mtrs</th>
                      <th className="p-2 text-right">Gross Amount</th>
                      <th className="p-2 text-right">Net Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {itemLines.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="p-4 text-center text-sm text-gray-400">
                          Enter Rec. Taka, Rec. Mts, Pur Rate and Quality to fill items.
                        </td>
                      </tr>
                    ) : itemLines.map((line, idx) => (
                      <tr key={idx} className="border-b">
                        <td className="p-2 font-semibold">{line.quality}</td>
                        <td className="p-2 text-right">{line.taka}</td>
                        <td className="p-2 text-right">{line.mts}</td>
                        <td className="p-2 text-right font-bold">{money(Number(line.grossAmount) || 0)}</td>
                        <td className="p-2 text-right font-bold text-violet-800">{money(Number(line.netAmount) || 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="flex flex-wrap items-end gap-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
              <label>
                <span className={labelClass}>Paid</span>
                <select className={inputClass} value={paid ? 'Y' : 'N'} onChange={e => setPaid(e.target.value === 'Y')}>
                  <option value="N">N</option>
                  <option value="Y">Y</option>
                </select>
              </label>
              <label>
                <span className={labelClass}>Paid Date</span>
                <input type="date" className={inputClass} value={paidDate} onChange={e => setPaidDate(e.target.value)} />
              </label>
              <label>
                <span className={labelClass}>Despatch Mts.</span>
                <input className={inputClass} value={despatchMts} onChange={e => setDespatchMts(e.target.value)} />
              </label>
              <ErpSaveButton
                saving={saving}
                label={isEditMode ? 'Update Entry' : 'Save to Godown'}
                className="ml-auto flex items-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3 text-sm font-black text-white disabled:opacity-60"
              />
            </section>

            </form>
          </ErpFormShell>

          <TakaDetailsModal
            open={takaModalOpen}
            rows={takaDetails}
            onClose={() => setTakaModalOpen(false)}
            onApply={(rows) => {
              setTakaDetails(rows);
              setRecTaka(String(rows.length));
              setRecMts(String(round2(rows.reduce((sum, row) => sum + (Number(row.mts) || 0), 0))));
            }}
          />
          </>
        )}
      </main>

      {missingGstDialog}
      <AddPartyConfirmDialog
        open={showAddConfirm}
        partyName={pendingNewParty}
        onNo={() => {
          setShowAddConfirm(false);
          setAllowUnknownParty(true);
        }}
        onYes={() => {
          setShowAddConfirm(false);
          setShowAccountsDialog(true);
        }}
      />
      <AccountsInformationDialog
        open={showAccountsDialog}
        initialName={pendingNewParty}
        initialDetails={newPartyDetails}
        context="grey"
        suggestedAccountType={postingPartyAccountType('GREY PURCHASE') || undefined}
        onClose={() => setShowAccountsDialog(false)}
        onSaved={onPartySaved}
      />
      <AddPartyConfirmDialog
        open={Boolean(qualityPrompt) && !qualityDialogOpen}
        partyName={qualityPrompt}
        title="Do you want to add this quality?"
        detail="Yes opens Quality Information (name, cut, packing, HSN, GST) so later bills can pick it."
        onNo={() => setQualityPrompt('')}
        onYes={() => setQualityDialogOpen(true)}
      />
      <QualityInformationDialog
        open={qualityDialogOpen}
        initialName={qualityPrompt}
        preset="grey"
        onClose={() => {
          setQualityDialogOpen(false);
          setQualityPrompt('');
        }}
        onSaved={item => {
          setQualityItems(prev => prev.some(row => row.id === item.id) ? prev : [...prev, item]);
          setQuality(item.name);
        }}
      />
    </div>
  );
};
