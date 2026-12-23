import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AccountNameField, accountOptionsFromNames, partyAccountOptions } from './AccountNameField';
import { BillDiscountFields } from './BillDiscountFields';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { bankEntriesApi, erpMastersApi, purchasesApi } from '../services/api';
import { AccountParty, ErpSession, PurchaseBill, SalesItemMaster, SalesLineItem, Supplier } from '../types';
import {
  DEFAULT_EXPENSE_TRANSACTION_TYPE,
  EXPENSE_TRANSACTION_TYPES,
  getGstDefaultsForTransactionType
} from '../constants/erpTransactionTypes';
import {
  ERP_SALE_PURCHASE_ACCOUNTS,
  formatSeriesBillNumber,
  getGstDocumentType,
  gstReturnSection,
  getItcEligibility,
  postingPartyAccountType,
  postingSaleOrPurchaseAccount,
  postingSummary,
  postingTdsAccount,
  postingTdsPercent,
  postingDiscountAccount
} from '../constants/erpTransactionPostingRules';
import { getAccountType } from '../constants/accountTypes';
import { AccountsInformationDialog, AddPartyConfirmDialog } from './AccountsInformationDialog';
import { GstTypeSelect, useMissingGstPrompt } from './GstTypeField';
import { gstModeFromType, gstTypeFromGstin, isNonGstType } from '../utils/partyGst';
import { DeleteEntryButton } from './DeleteEntryButton';
import { ErpFormShell } from './ErpFormShell';
import { ErpSaveButton } from './ErpSaveButton';
import { ErpPageBack } from './ErpPageBack';
import { MasterNameInput } from './MasterNameInput';
import { PhotoEntryButton } from './PhotoEntryButton';
import { PhotoExtraction } from '../services/api';
import { PhotoPartyDetails, matchPhotoParty, photoPartyDetails, photoPartyState, rateBasisQty } from '../utils/photoEntry';
import { ErpTopMenu } from './ErpTopMenu';
import { gstTypeLabel, isInterStateSupply } from '../utils/gstState';
import { partyDhara, partyGraceDays } from '../utils/partyBillingTerms';
import { roundRupee } from '../utils/rupeeRound';
import { useVoucherJump } from '../hooks/useVoucherJump';
import { copyLines } from '../hooks/useEntryCopyPaste';
import { rememberEntryType, rememberedEntryType, stashContinueEntry, takeContinueEntry } from '../utils/continueEntry';

interface Props {
  onBack: () => void;
  erpSession?: ErpSession | null;
}

const today = () => new Date().toISOString().slice(0, 10);
const toNum = (v: string | number | undefined | null) => Number(v) || 0;
const round2 = (v: number) => Math.round((Number(v) || 0) * 100) / 100;
const inputClass = 'w-full rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-sm font-semibold outline-none focus:border-indigo-400';
const readonlyClass = 'w-full rounded-lg border border-gray-200 bg-gray-100 px-2.5 py-2 text-sm font-semibold';
const labelClass = 'mb-1 block text-[10px] font-black uppercase tracking-wide text-gray-500';

const blankLine = (lineNo = 1, gstRate = 5, hsnCode = '5407', discountPercent = 0): SalesLineItem => ({
  lineNo,
  sourceLineNo: lineNo,
  itemName: '',
  bundles: 0,
  mainScreen: '',
  screenName: '',
  packing: 'NAKED',
  unit: 'PCS',
  pcs: 0,
  cut: 0,
  mtsQty: 0,
  rate: 0,
  amount: 0,
  rd: 0,
  discountPercent,
  discountAmount: 0,
  manualAddLess: 0,
  gstRate,
  taxAmount: 0,
  taxableAmount: 0,
  totalAmount: 0,
  hsnCode
});

let expenseGstMode: 'auto' | 'local' | 'interstate' | 'none' = 'auto';

function calcLine(input: SalesLineItem, businessState: string, partyState: string): SalesLineItem {
  const pcs = toNum(input.pcs);
  const cut = toNum(input.cut);
  const mtsQty = input.mtsQty != null && String(input.mtsQty) !== ''
    ? toNum(input.mtsQty)
    : (cut > 0 ? round2(pcs * cut) : 0);
  const rate = toNum(input.rate);
  const qty = mtsQty > 0 ? mtsQty : pcs;
  const amount = round2(qty * rate);
  const discountAmount = round2(amount * toNum(input.discountPercent) / 100);
  const taxableAmount = round2(amount - discountAmount + toNum(input.manualAddLess));
  const gstRate = expenseGstMode === 'none' ? 0 : toNum(input.gstRate);
  const taxAmount = round2(taxableAmount * gstRate / 100);
  const interState = expenseGstMode === 'interstate'
    ? true
    : expenseGstMode === 'local'
      ? false
      : isInterStateSupply(partyState, businessState);
  return {
    ...input,
    pcs,
    cut,
    mtsQty,
    rate,
    amount,
    discountAmount,
    taxableAmount,
    taxAmount,
    gstRate,
    cgstRate: interState ? 0 : gstRate / 2,
    sgstRate: interState ? 0 : gstRate / 2,
    igstRate: interState ? gstRate : 0,
    cgstAmount: interState ? 0 : round2(taxAmount / 2),
    sgstAmount: interState ? 0 : round2(taxAmount / 2),
    igstAmount: interState ? taxAmount : 0,
    totalAmount: round2(taxableAmount + taxAmount),
    screenName: input.screenName || input.itemName || input.mainScreen || ''
  };
}

export const ErpExpensesPage: React.FC<Props> = ({ onBack, erpSession }) => {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const editId = params.get('edit');
  const typeFromUrl = params.get('type');

  const [transactionType, setTransactionType] = useState(
    () => typeFromUrl || rememberedEntryType('expenses', EXPENSE_TRANSACTION_TYPES) || DEFAULT_EXPENSE_TRANSACTION_TYPE
  );
  const isEditMode = Boolean(editId);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [continued] = useState(() => takeContinueEntry());
  const [success, setSuccess] = useState(continued?.notice || '');
  const [nextBlank, setNextBlank] = useState<number | null>(continued?.voucher ?? null);
  const [companyName, setCompanyName] = useState('');
  const [businessState, setBusinessState] = useState('');
  const [gstChoice, setGstChoice] = useState('');
  const [gstTouched, setGstTouched] = useState(false);
  const { askIfMissing, dialog: missingGstDialog } = useMissingGstPrompt();
  const [companyHsnCode, setCompanyHsnCode] = useState('5407');
  const [companyGstRate, setCompanyGstRate] = useState(5);
  const [defaultHsnCode, setDefaultHsnCode] = useState(
    () => getGstDefaultsForTransactionType(typeFromUrl || DEFAULT_EXPENSE_TRANSACTION_TYPE).hsnCode
  );
  const [defaultGstRate, setDefaultGstRate] = useState(
    () => getGstDefaultsForTransactionType(typeFromUrl || DEFAULT_EXPENSE_TRANSACTION_TYPE).gstRate
  );
  const [typeBillNumber, setTypeBillNumber] = useState<number | null>(null);
  const [voucherInput, setVoucherInput] = useState('');
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [items, setItems] = useState<SalesItemMaster[]>([]);
  const [supplierId, setSupplierId] = useState('');
  const [partyName, setPartyName] = useState(continued?.partyName || '');
  const [partyGstin, setPartyGstin] = useState('');
  const [partyMsme, setPartyMsme] = useState('');
  const [purchaseAccount, setPurchaseAccount] = useState('');
  const [state, setState] = useState('');
  const [station, setStation] = useState('');
  const [brokerName, setBrokerName] = useState('');
  const [transportName, setTransportName] = useState('');
  const [transportRows, setTransportRows] = useState<Array<Record<string, unknown>>>([]);
  const [vehicleNo, setVehicleNo] = useState('');
  const [lrNo, setLrNo] = useState('');
  const [supplierBillNo, setSupplierBillNo] = useState('');
  const [orderRef, setOrderRef] = useState('');
  const [dhara, setDhara] = useState('0');
  const [grace, setGrace] = useState('0');
  const [screenSeries, setScreenSeries] = useState('');
  const [billDate, setBillDate] = useState(today());
  const [remarks, setRemarks] = useState('');
  const [hsnCode, setHsnCode] = useState(
    () => getGstDefaultsForTransactionType(typeFromUrl || DEFAULT_EXPENSE_TRANSACTION_TYPE).hsnCode
  );
  const [lineItems, setLineItems] = useState<SalesLineItem[]>(() => {
    const d = getGstDefaultsForTransactionType(typeFromUrl || DEFAULT_EXPENSE_TRANSACTION_TYPE);
    return [blankLine(1, d.gstRate, d.hsnCode)];
  });
  const [pendingNewParty, setPendingNewParty] = useState('');
  const [showAddConfirm, setShowAddConfirm] = useState(false);
  const [showAccountsDialog, setShowAccountsDialog] = useState(false);
  const [newPartyDetails, setNewPartyDetails] = useState<PhotoPartyDetails | null>(null);

  const purchaseAccountSuggestions = useMemo(() => {
    const names = new Set(ERP_SALE_PURCHASE_ACCOUNTS);
    for (const supplier of suppliers) {
      const meta = getAccountType(supplier.accountType);
      if (!meta) continue;
      const nominal = meta.inProfitLoss || meta.inTrading || meta.faGroup === 'fixed_assets';
      if (nominal && supplier.name.trim()) names.add(supplier.name.trim());
    }
    if (purchaseAccount.trim()) names.add(purchaseAccount.trim());
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [suppliers, purchaseAccount]);

  const applyTypeGstDefaults = (type: string) => {
    const d = getGstDefaultsForTransactionType(type, companyGstRate, companyHsnCode);
    setDefaultGstRate(d.gstRate);
    setDefaultHsnCode(d.hsnCode);
    setHsnCode(d.hsnCode);
    return d;
  };

  /** Pur A/C comes from the Transaction Types master; still editable per entry. */
  const applyTypePostingDefaults = (type: string) => {
    const account = postingSaleOrPurchaseAccount(type);
    if (account) setPurchaseAccount(account);
  };

  const autoGstType = gstTypeFromGstin(partyGstin, businessState);
  const gstType = gstTouched ? gstChoice : (autoGstType || gstTypeLabel(state, businessState));
  expenseGstMode = gstModeFromType(gstTouched ? gstChoice : autoGstType);
  const voucherJump = useVoucherJump({
    module: 'expenses',
    transactionType,
    currentId: isEditMode ? editId : null,
    shownNumber: typeBillNumber,
    nextBlank,
    onMissing: (voucher, info) => {
      if (editId) {
        stashContinueEntry({ partyName, voucher, notice: info.message });
        window.location.href = `/erp/expenses?type=${encodeURIComponent(transactionType)}`;
        return;
      }
      if (Number(typeBillNumber) === voucher) {
        setVoucherInput(formatSeriesBillNumber(transactionType, voucher) || String(voucher));
        if (info.message) setSuccess(info.message);
        return;
      }
      setTypeBillNumber(voucher);
      setLineItems([blankLine(1, defaultGstRate, defaultHsnCode, toNum(dhara))]);
      setSupplierBillNo('');
      setOrderRef('');
      setRemarks('');
      if (info.message) setSuccess(info.message);
    },
    onNotice: message => { if (message) setSuccess(message); },
    onError: setError
  });
  useEffect(() => {
    setVoucherInput(formatSeriesBillNumber(transactionType, typeBillNumber) || '');
  }, [transactionType, typeBillNumber]);
  useEffect(() => {
    erpMastersApi.list('transport').then(result => setTransportRows(result.rows || [])).catch(() => setTransportRows([]));
  }, []);
  const gstDocumentType = getGstDocumentType(transactionType);
  const gstReturn = gstReturnSection(transactionType);
  const itcEligibility = getItcEligibility(transactionType);
  const tdsAccount = postingTdsAccount(transactionType);
  const masterTdsPercent = postingTdsPercent(transactionType);
  const discountAccount = postingDiscountAccount(transactionType);

  const totals = useMemo(() => lineItems.reduce((acc, line) => ({
    pcs: round2(acc.pcs + toNum(line.pcs)),
    mts: round2(acc.mts + toNum(line.mtsQty)),
    amount: round2(acc.amount + toNum(line.amount)),
    taxable: round2(acc.taxable + toNum(line.taxableAmount)),
    tax: round2(acc.tax + toNum(line.taxAmount)),
    net: round2(acc.net + toNum(line.totalAmount)),
    cgst: round2(acc.cgst + toNum(line.cgstAmount)),
    sgst: round2(acc.sgst + toNum(line.sgstAmount)),
    igst: round2(acc.igst + toNum(line.igstAmount))
  }), { pcs: 0, mts: 0, amount: 0, taxable: 0, tax: 0, net: 0, cgst: 0, sgst: 0, igst: 0 }), [lineItems]);
  const billNet = roundRupee(totals.net);
  const roundOff = Math.round((billNet - totals.net) * 100) / 100;
  const lineDiscount = round2(lineItems.reduce((sum, line) => sum + toNum(line.discountAmount), 0));

  const applyBillDoc = (bill: PurchaseBill, companyState: string, gstRate: number, hsn: string) => {
    setTransactionType(bill.transactionType || DEFAULT_EXPENSE_TRANSACTION_TYPE);
    setTypeBillNumber(bill.typeBillNumber || null);
    setSupplierId(bill.supplierId || '');
    setPartyName(bill.supplier?.name || '');
    setPartyGstin(bill.partyGstin || bill.supplier?.gstNumber || '');
    setPartyMsme(bill.partyMsme || bill.supplier?.msmeType || '');
    setPurchaseAccount(bill.purchaseAccount || '');
    setState(bill.supplier?.state || '');
    setStation(bill.station || '');
    setBrokerName(bill.agentName || '');
    setTransportName(bill.transportName || '');
    setVehicleNo(bill.vehicleNo || '');
    setLrNo(bill.lrNo || '');
    setSupplierBillNo(bill.supplierBillNo || bill.billNumber || '');
    setOrderRef(bill.orderRef || '');
    setDhara(String(bill.dhara ?? 0));
    setGrace(String(bill.grace ?? 0));
    setScreenSeries(bill.screenSeries || '');
    setBillDate(bill.billDate ? bill.billDate.slice(0, 10) : today());
    setRemarks(bill.remarks || '');
    setCompanyName(bill.companyName || companyName);
    setHsnCode(hsn);
    const raw = Array.isArray(bill.lineItems) ? bill.lineItems : [];
    setLineItems(raw.length ? raw.map((line: any, index: number) => calcLine({
      ...blankLine(index + 1, gstRate, hsn),
      ...line,
      lineNo: line.lineNo || index + 1,
      sourceLineNo: line.sourceLineNo || line.lineNo || index + 1,
      itemName: line.itemName || line.description || '',
      mainScreen: line.mainScreen || line.category || '',
      screenName: line.screenName || line.itemName || line.description || '',
      pcs: toNum(line.pcs ?? line.quantity),
      packing: line.packing || 'NAKED',
      unit: line.unit || 'PCS'
    }, companyState, bill.supplier?.state || '')) : [blankLine(1, gstRate, hsn)]);
  };

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const meta = await purchasesApi.getMeta();
        if (cancelled) return;
        setCompanyName(meta.companyName || '');
        setBusinessState(meta.businessState || '');
        const companyGst = meta.defaultGstRate || 5;
        const companyHsn = meta.defaultHsnCode || '5407';
        setCompanyGstRate(companyGst);
        setCompanyHsnCode(companyHsn);
        setSuppliers(meta.suppliers || []);
        setItems(meta.items || []);
        if (!editId) {
          const d = getGstDefaultsForTransactionType(transactionType, companyGst, companyHsn);
          setDefaultGstRate(d.gstRate);
          setDefaultHsnCode(d.hsnCode);
          setHsnCode(d.hsnCode);
          setLineItems([blankLine(1, d.gstRate, d.hsnCode)]);
          const account = postingSaleOrPurchaseAccount(transactionType);
          if (account) setPurchaseAccount(account);
        } else {
          const { bill } = await purchasesApi.getBill(editId);
          if (cancelled) return;
          // Keep saved GST on existing bills; company defaults only fill missing fields.
          applyBillDoc(bill, meta.businessState || '', companyGst, companyHsn);
        }
      } catch (err: any) {
        if (!cancelled) setError(err.message || 'Could not load expense entry.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId]);

  useEffect(() => {
    let cancelled = false;
    void bankEntriesApi.getNextTypeBillNumber({ transactionType, source: 'purchase_bill' })
      .then(result => {
        if (cancelled) return;
        setNextBlank(result.typeBillNumber);
        if (!isEditMode) setTypeBillNumber(continued?.voucher || result.typeBillNumber);
      })
      .catch(() => { if (!cancelled && !isEditMode) setTypeBillNumber(continued?.voucher ?? null); });
    return () => { cancelled = true; };
  }, [transactionType, isEditMode, continued]);

  useEffect(() => {
    rememberEntryType('expenses', transactionType);
    if (editId) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('type') === transactionType) return;
    url.searchParams.set('type', transactionType);
    window.history.replaceState({}, '', `${url.pathname}?${url.searchParams.toString()}`);
  }, [transactionType, editId]);

  const chooseSupplier = (id: string) => {
    const supplier = suppliers.find(row => row.id === id);
    if (!supplier) return;
    const auto = gstTypeFromGstin(supplier.gstNumber, businessState);
    expenseGstMode = gstModeFromType(auto);
    setGstTouched(false);
    setGstChoice(auto);
    const nextState = supplier.state || '';
    setSupplierId(id);
    setPartyName(supplier.name);
    setPartyGstin(supplier.gstNumber || '');
    setPartyMsme(supplier.msmeType || '');
    setState(nextState);
    setStation(supplier.city || '');
    setBrokerName(supplier.brokerName || '');
    setTransportName(supplier.transportName || '');
    if (!isEditMode) {
      const pct = partyDhara(supplier);
      const graceDays = partyGraceDays(supplier);
      setDhara(String(pct));
      setGrace(String(graceDays));
      setLineItems(prev => prev.map(line => calcLine({ ...line, discountPercent: pct }, businessState, nextState)));
    } else {
      setLineItems(prev => prev.map(line => calcLine(line, businessState, nextState)));
    }
  };

  const applyPartyByName = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) {
      setSupplierId('');
      return;
    }
    const supplier = suppliers.find(row => row.name.toLowerCase() === trimmed.toLowerCase());
    if (supplier) {
      if (!String(supplier.gstNumber || '').trim()) {
        askIfMissing(
          { name: supplier.name, gstNumber: supplier.gstNumber },
          () => chooseSupplier(supplier.id),
          () => {
            setPartyName('');
            setSupplierId('');
          }
        );
        return;
      }
      chooseSupplier(supplier.id);
      return;
    }
    setSupplierId('');
    setPendingNewParty(trimmed);
    setShowAddConfirm(true);
  };

  const onPartySaved = (party: AccountParty) => {
    setSuppliers(prev => {
      if (prev.some(row => row.id === party.id)) return prev;
      return [...prev, {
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
        transportName: party.transportName,
        createdAt: '',
        updatedAt: ''
      }];
    });
    setSupplierId(party.id);
    setPartyName(party.name);
    setBrokerName(party.brokerName || '');
    setTransportName(party.transportName || '');
    setPartyGstin(party.gstNumber || '');
    setPartyMsme(party.msmeType || '');
    setState(party.state || '');
    setStation(party.city || '');
    if (!isEditMode) {
      const pct = partyDhara(party);
      const graceDays = partyGraceDays(party);
      setDhara(String(pct));
      setGrace(String(graceDays));
      setLineItems(prev => prev.map(line => calcLine({ ...line, discountPercent: pct }, businessState, party.state || '')));
    } else {
      setLineItems(prev => prev.map(line => calcLine(line, businessState, party.state || '')));
    }
  };

  const applyPhoto = (x: PhotoExtraction) => {
    const notes: string[] = [`Filled into ${transactionType}. Saving keeps this type.`];
    const match = matchPhotoParty<Supplier>(suppliers, x);
    const partyState = match?.state || photoPartyState(x);
    const pct = x.discountPercent || (match ? partyDhara(match) : toNum(dhara));
    if (match) {
      chooseSupplier(match.id);
    } else if (x.party.name) {
      setSupplierId('');
      setPartyName(x.party.name);
      setPartyGstin(x.party.gstin);
      setState(partyState);
      setStation(x.party.city);
      setPendingNewParty(x.party.name);
      setNewPartyDetails(photoPartyDetails(x));
      setShowAddConfirm(true);
      notes.push(`"${x.party.name}" is not in your party master — add it with the details from the bill.`);
    }
    if (x.docNo) setSupplierBillNo(x.docNo);
    if (x.docDate) setBillDate(x.docDate);
    if (x.orderNo) setOrderRef(x.orderNo);
    if (x.broker) setBrokerName(x.broker);
    if (x.transport.name) setTransportName(x.transport.name);
    if (x.transport.lrNo) setLrNo(x.transport.lrNo);
    if (x.transport.vehicleNo) setVehicleNo(x.transport.vehicleNo);
    if (x.remarks) setRemarks(x.remarks);
    if (x.hsn) setHsnCode(x.hsn);
    if (x.lines.length) {
      setLineItems(x.lines.map((line, index) => {
        const basis = rateBasisQty(line);
        const hasQty = basis.qty > 0 && line.rate > 0;
        return calcLine({
          ...blankLine(index + 1, line.gstRate || x.gstRate || defaultGstRate, line.hsn || x.hsn || defaultHsnCode, pct),
          itemName: line.description,
          mainScreen: line.description,
          screenName: line.description,
          unit: basis.perMetre ? 'MTR' : 'PCS',
          pcs: hasQty ? basis.qty : 1,
          cut: line.cut,
          mtsQty: line.mts || 0,
          rate: hasQty ? line.rate : line.amount
        }, businessState, partyState);
      }));
    } else if (x.taxableAmount) {
      setLineItems([calcLine({
        ...blankLine(1, x.gstRate || defaultGstRate, x.hsn || defaultHsnCode, pct),
        itemName: x.remarks || 'Expense',
        screenName: x.remarks || 'Expense',
        pcs: 1,
        rate: x.taxableAmount
      }, businessState, partyState)]);
      notes.push('No item lines were read — one line with the taxable amount was added.');
    }
    if (!purchaseAccount) notes.push('Pick the expense account (Purchase A/C).');
    return notes;
  };

  const updateLine = (index: number, key: keyof SalesLineItem, value: string | number) => {
    const current = lineItems[index];
    if ((key === 'rate' || key === 'cut') && toNum(value) > 0 && current) {
      const name = String(current.itemName || '').trim().toLowerCase();
      setItems(prev => prev.map(item => {
        const match = (current.itemMasterId && item.id === current.itemMasterId)
          || (name && item.name.trim().toLowerCase() === name);
        if (!match) return item;
        return key === 'rate' ? { ...item, sellingRate: toNum(value) } : { ...item, cut: toNum(value) };
      }));
    }
    setLineItems(prev => prev.map((line, row) => {
      if (row !== index) return line;
      const next = { ...line, [key]: value };
      if ((key === 'pcs' || key === 'cut') && toNum(next.cut) > 0) {
        next.mtsQty = round2(toNum(next.pcs) * toNum(next.cut));
      }
      if (key === 'mainScreen' && !next.itemName) next.itemName = String(value);
      if (key === 'itemName' && !next.screenName) next.screenName = String(value);
      return calcLine(next, businessState, state);
    }));
  };

  const applyItem = (index: number, item: SalesItemMaster) => {
    setLineItems(prev => prev.map((line, row) => row === index ? calcLine({
      ...line,
      itemMasterId: item.id,
      itemName: item.name,
      mainScreen: item.mainScreen,
      screenName: item.name,
      packing: item.packing || 'NAKED',
      unit: item.unit || 'PCS',
      cut: toNum(item.cut),
      rate: toNum(item.sellingRate),
      gstRate: toNum(item.gstRate) || defaultGstRate,
      hsnCode: String(item.hsnSac || '').trim() || defaultHsnCode
    }, businessState, state) : line));
    const masterHsn = String(item.hsnSac || '').trim();
    if (masterHsn) setHsnCode(masterHsn);
  };

  const sharedPayload = () => ({
    transactionType,
    companyName,
    supplierId: supplierId || undefined,
    partyName: partyName.trim(),
    partyGstin,
    partyMsme,
    purchaseAccount: purchaseAccount.trim() || undefined,
    state,
    station,
    brokerName,
    agentName: brokerName,
    transportName,
    vehicleNo,
    lrNo,
    supplierBillNo: supplierBillNo.trim() || undefined,
    billNumber: supplierBillNo.trim() || undefined,
    orderRef: orderRef.trim() || undefined,
    orderNumber: orderRef.trim() || undefined,
    dhara: toNum(dhara),
    grace: toNum(grace),
    screenSeries,
    billDate,
    orderDate: billDate,
    remarks,
    hsnCode,
    gstType,
    lineItems: lineItems
      .filter(line => line.itemName.trim() && (toNum(line.pcs) > 0 || toNum(line.mtsQty) > 0 || toNum(line.amount) > 0))
      .map(line => ({
        ...line,
        itemName: line.itemName || line.mainScreen,
        description: line.itemName || line.mainScreen,
        screenName: line.screenName || line.itemName || line.mainScreen,
        category: line.mainScreen || ''
      }))
  });

  const heldId = useRef(editId || '');

  const handleSave = async (options?: { stay?: boolean }) => {
    if (!partyName.trim()) {
      setError('Party is required.');
      return false;
    }
    const payload = sharedPayload();
    if (!payload.lineItems.length) {
      setError('Add at least one line.');
      return false;
    }
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const id = editId || heldId.current;
      const result = id
        ? await purchasesApi.updateEntry(id, payload)
        : await purchasesApi.createEntry(payload);
      const no = formatSeriesBillNumber(transactionType, result.bill.typeBillNumber)
        || result.bill.voucherNumber || result.bill.billNumber || '-';
      setSuccess(`Expense #${no} ${id ? 'updated' : 'saved'}. Credited supplier ledger.`);
      if (options?.stay) {
        heldId.current = result.bill.id;
        return true;
      }
      if (!id) {
        setLineItems([blankLine(1, defaultGstRate, defaultHsnCode, toNum(dhara))]);
        setSupplierBillNo('');
        setOrderRef('');
        setRemarks('');
        setLrNo('');
        setVehicleNo('');
        setPurchaseAccount(postingSaleOrPurchaseAccount(transactionType) || '');
        void bankEntriesApi.getNextTypeBillNumber({ transactionType, source: 'purchase_bill' })
          .then(resultBill => {
            setTypeBillNumber(resultBill.typeBillNumber);
            setNextBlank(resultBill.typeBillNumber);
          });
      }
      return true;
    } catch (err: any) {
      setError(err.message || 'Could not save expense entry.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const copiedExpenseBody = (snapshot: unknown) => {
    const body = snapshot as Record<string, any>;
    return {
      ...body,
      transactionType,
      purchaseAccount: purchaseAccount.trim() || body.purchaseAccount,
      lineItems: copyLines(body.lineItems)
    };
  };

  const pasteCopiedEntry = async (snapshot: unknown) => {
    const result = await purchasesApi.createEntry(copiedExpenseBody(snapshot));
    window.location.href = `/erp/expenses?edit=${result.bill.id}`;
  };

  const applyCopiedHere = async (snapshot: unknown) => {
    const body = copiedExpenseBody(snapshot);
    if (editId) {
      await purchasesApi.updateEntry(editId, body);
      window.location.href = `/erp/expenses?edit=${editId}`;
      return;
    }
    await pasteCopiedEntry(snapshot);
  };

  const deleteDocument = async () => {
    if (!editId) return;
    try {
      await purchasesApi.deleteEntry(editId);
      window.location.href = '/erp/expenses';
    } catch (err: any) {
      setError(err.message || 'Could not delete this entry.');
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F6F7FB]">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-700" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F6F7FB]">
      <ErpTopMenu title="Expenses" erpSession={erpSession} showSessionActions onBackToCatalogue={onBack} />
      <main className="mx-auto max-w-[1400px] px-4 py-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <ErpPageBack onBack={onBack} />
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => { window.location.href = '/erp/reports/expenses'; }} className="rounded-xl border bg-white px-3 py-2 text-xs font-black uppercase text-emerald-800">
              Expenses Report
            </button>
            <PhotoEntryButton kind="expense" series={transactionType} onApply={applyPhoto} disabled={loading} />
          </div>
        </div>

        {error && <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</div>}
        {success && <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">{success}</div>}

        <ErpFormShell
          onSave={() => void handleSave()}
          saving={saving}
          entryCopy={{
            key: 'expense',
            accepts: ['expense', ...EXPENSE_TRANSACTION_TYPES],
            label: `${transactionType} ${formatSeriesBillNumber(transactionType, typeBillNumber) || ''}`.trim(),
            saved: Boolean(editId || heldId.current),
            canCopy: () => Boolean(partyName.trim() && sharedPayload().lineItems.length),
            capture: () => {
              const payload = sharedPayload();
              return { ...payload, lineItems: copyLines(payload.lineItems) };
            },
            save: () => handleSave({ stay: true }),
            paste: pasteCopiedEntry,
            applyHere: applyCopiedHere,
            onError: message => setError(message)
          }}
        >
          <section className="rounded-2xl border border-violet-200 bg-violet-50/40 p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h1 className="text-lg font-black uppercase tracking-wide text-gray-900">
                Expenses{isEditMode ? ' · Edit' : ' · Add Mode'}
              </h1>
              <div className="flex items-center gap-2">
                {isEditMode && <DeleteEntryButton onDelete={deleteDocument} disabled={saving} />}
                <span className="rounded-full bg-emerald-100 px-3 py-1 text-[10px] font-black uppercase tracking-widest text-emerald-800">
                  Expense · Credits party ledger
                </span>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-4 xl:grid-cols-6">
              <label><span className={labelClass}>Company</span><input className={readonlyClass} value={companyName} readOnly /></label>
              <label>
                <span className={labelClass}>Type</span>
                <select
                  className={inputClass}
                  value={transactionType}
                  disabled={isEditMode}
                  onChange={e => {
                    const next = e.target.value;
                    setTransactionType(next);
                    const d = applyTypeGstDefaults(next);
                    applyTypePostingDefaults(next);
                    setLineItems([blankLine(1, d.gstRate, d.hsnCode)]);
                  }}
                >
                  {EXPENSE_TRANSACTION_TYPES.map(type => (
                    <option key={type} value={type}>{type}</option>
                  ))}
                </select>
              </label>
              <label>
                <span className={labelClass}>Voucher</span>
                <input
                  className={inputClass}
                  value={voucherInput}
                  onChange={e => setVoucherInput(e.target.value)}
                  {...voucherJump.voucherFieldProps}
                />
              </label>
              <label className="md:col-span-2">
                <span className={labelClass}>Party</span>
                <AccountNameField
                  className={inputClass}
                  value={partyName}
                  options={partyAccountOptions(suppliers)}
                  placeholder="Select or type supplier name"
                  onChange={next => {
                    setPartyName(next);
                    if (!next.trim()) setSupplierId('');
                  }}
                  onBlur={applyPartyByName}
                />
              </label>
              <label>
                <span className={labelClass}>PUR A/C</span>
                <AccountNameField
                  className={inputClass}
                  value={purchaseAccount}
                  options={accountOptionsFromNames(purchaseAccountSuggestions, suppliers)}
                  onChange={setPurchaseAccount}
                  placeholder="Purchase account"
                />
              </label>
              <label>
                <span className={labelClass}>State</span>
                <input
                  className={inputClass}
                  value={state}
                  onChange={e => {
                    const next = e.target.value;
                    setState(next);
                    setLineItems(prev => prev.map(line => calcLine(line, businessState, next)));
                  }}
                />
              </label>
              <label><span className={labelClass}>Station</span><input className={inputClass} value={station} onChange={e => setStation(e.target.value)} /></label>
              <label>
                <span className={labelClass}>Broker</span>
                <MasterNameInput
                  className={inputClass}
                  listId="expense-brokers"
                  value={brokerName}
                  onChange={setBrokerName}
                  suggestPattern={/broker|brok/i}
                  suggestedAccountType={postingPartyAccountType('PURCHASE (COMM)') || 'CREDITORS FOR BROKERAGE'}
                />
              </label>
              <label>
                <span className={labelClass}>Transport</span>
                <AccountNameField
                  className={inputClass}
                  value={transportName}
                  options={transportRows.map(row => ({
                    name: String(row.transport || ''),
                    accountType: String(row.transportMode || ''),
                    brokerName: String(row.transporterId || ''),
                    address: String(row.mobile || row.phone1 || '')
                  })).filter(row => row.name)}
                  onChange={setTransportName}
                />
              </label>
              <label><span className={labelClass}>Bill no</span><input className={inputClass} value={supplierBillNo} onChange={e => setSupplierBillNo(e.target.value)} /></label>
              <label><span className={labelClass}>Ord/Ref</span><input className={inputClass} value={orderRef} onChange={e => setOrderRef(e.target.value)} placeholder="Order / reference" /></label>
              <label><span className={labelClass}>Date</span><input type="date" className={inputClass} value={billDate} onChange={e => setBillDate(e.target.value)} /></label>
              <label><span className={labelClass}>LR No</span><input className={inputClass} value={lrNo} onChange={e => setLrNo(e.target.value)} /></label>
              <label>
                <span className={labelClass}>GST Type</span>
                <GstTypeSelect
                  className={inputClass}
                  value={gstType}
                  onChange={value => {
                    setGstTouched(true);
                    setGstChoice(value);
                    expenseGstMode = gstModeFromType(value);
                    const seriesRate = getGstDefaultsForTransactionType(transactionType, companyGstRate, companyHsnCode).gstRate;
                    setLineItems(prev => prev.map(line => calcLine({
                      ...line,
                      gstRate: isNonGstType(value) ? 0 : (toNum(line.gstRate) || seriesRate)
                    }, businessState, state)));
                  }}
                />
              </label>
              <label className="md:col-span-2">
                <span className={labelClass}>GST Document{gstReturn !== 'NONE' ? ` · ${gstReturn}` : ''}{itcEligibility ? ` · ITC ${itcEligibility}` : ''}</span>
                <input className={readonlyClass} value={gstDocumentType || '—'} readOnly />
              </label>
              <label className="md:col-span-2">
                <span className={labelClass}>Posts To</span>
                <input className={readonlyClass} value={postingSummary(transactionType)} readOnly />
              </label>
              {tdsAccount && (
                <label>
                  <span className={labelClass}>TDS A/C{masterTdsPercent != null ? ` · ${masterTdsPercent}%` : ''}</span>
                  <input className={readonlyClass} value={tdsAccount} readOnly />
                </label>
              )}
              {discountAccount && (
                <label>
                  <span className={labelClass}>Disc A/C</span>
                  <input className={readonlyClass} value={discountAccount} readOnly />
                </label>
              )}
              <label><span className={labelClass}>Vehicle No</span><input className={inputClass} value={vehicleNo} onChange={e => setVehicleNo(e.target.value)} /></label>
              <label><span className={labelClass}>Screen Series</span><input className={inputClass} value={screenSeries} onChange={e => setScreenSeries(e.target.value)} /></label>
              <label><span className={labelClass}>Party GSTIN</span><input className={inputClass} value={partyGstin} onChange={e => setPartyGstin(e.target.value)} /></label>
              <label><span className={labelClass}>MSME</span><input className={inputClass} value={partyMsme} onChange={e => setPartyMsme(e.target.value)} /></label>
              <label>
                <span className={labelClass}>Dhara</span>
                <input
                  className={inputClass}
                  type="number"
                  value={dhara}
                  onChange={e => {
                    const next = e.target.value;
                    setDhara(next);
                    const pct = toNum(next);
                    setLineItems(prev => prev.map(line => calcLine({ ...line, discountPercent: pct }, businessState, state)));
                  }}
                />
              </label>
              <label><span className={labelClass}>Grace</span><input className={inputClass} type="number" value={grace} onChange={e => setGrace(e.target.value)} /></label>
              <label><span className={labelClass}>HSN</span><input className={inputClass} value={hsnCode} onChange={e => setHsnCode(e.target.value)} /></label>
              <label className="md:col-span-2"><span className={labelClass}>Remark</span><input className={inputClass} value={remarks} onChange={e => setRemarks(e.target.value)} /></label>
            </div>
          </section>

          <section data-erp-line-grid className="mt-4 overflow-hidden rounded-2xl border bg-white shadow-sm">
            <div className="flex items-center justify-between border-b bg-violet-50 px-4 py-3">
              <p className="text-[10px] font-black uppercase tracking-widest text-violet-800">
                Particulars · Amount = (MTS if &gt; 0 else PCS) × Rate
              </p>
              <button
                type="button"
                data-erp-add-line
                onClick={() => setLineItems(prev => [...prev, blankLine(Math.max(0, ...prev.map(line => toNum(line.lineNo))) + 1, defaultGstRate, defaultHsnCode, toNum(dhara))])}
                className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-3 py-1.5 text-[10px] font-black uppercase text-white"
              >
                <Plus className="h-3.5 w-3.5" /> Add Line
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-[1500px] w-full text-left text-xs">
                <thead className="border-b bg-gray-50 text-[10px] uppercase text-gray-500">
                  <tr>
                    {['#', 'Item Name', 'HSN', 'Bundles', 'Category / Main Screen', 'Packing', 'Unit', 'PCS', 'Cut', 'MTS', 'Rate', 'Amount', 'Disc %', 'Add/Less', 'GST %', 'Tax', 'Net', ''].map(head => (
                      <th key={head} className="px-2 py-2 font-black">{head}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {lineItems.map((line, index) => (
                    <tr key={index} data-erp-line className="border-b odd:bg-white even:bg-slate-50">
                      <td className="px-2 py-1.5 font-black">{index + 1}</td>
                      <td className="min-w-[140px] px-1 py-1.5">
                        <input
                          className={inputClass}
                          list="expense-item-names"
                          value={line.itemName}
                          onChange={e => {
                            const value = e.target.value;
                            updateLine(index, 'itemName', value);
                            const found = items.find(item => item.name.toLowerCase() === value.trim().toLowerCase());
                            if (found) applyItem(index, found);
                          }}
                          onBlur={e => {
                            const found = items.find(item => item.name.toLowerCase() === e.target.value.trim().toLowerCase());
                            if (found) applyItem(index, found);
                          }}
                        />
                      </td>
                      <td className="px-1 py-1.5"><input data-erp-line-default className={`${inputClass} min-w-[5.5rem]`} value={line.hsnCode || ''} onChange={e => updateLine(index, 'hsnCode', e.target.value)} /></td>
                      <td className="px-1 py-1.5"><input className={inputClass} type="number" value={line.bundles || ''} onChange={e => updateLine(index, 'bundles', toNum(e.target.value))} /></td>
                      <td className="min-w-[140px] px-1 py-1.5">
                        <input
                          className={inputClass}
                          list="expense-main-screens"
                          value={line.mainScreen}
                          onChange={e => updateLine(index, 'mainScreen', e.target.value)}
                        />
                      </td>
                      <td className="px-1 py-1.5"><input data-erp-line-default className={inputClass} value={line.packing} onChange={e => updateLine(index, 'packing', e.target.value)} /></td>
                      <td className="px-1 py-1.5"><input data-erp-line-default className={inputClass} value={line.unit} onChange={e => updateLine(index, 'unit', e.target.value)} /></td>
                      <td className="px-1 py-1.5"><input className={inputClass} type="number" value={line.pcs || ''} onChange={e => updateLine(index, 'pcs', toNum(e.target.value))} /></td>
                      <td className="px-1 py-1.5"><input className={inputClass} type="number" value={line.cut || ''} onChange={e => updateLine(index, 'cut', toNum(e.target.value))} /></td>
                      <td className="px-1 py-1.5"><input className={inputClass} type="number" value={line.mtsQty || ''} onChange={e => updateLine(index, 'mtsQty', toNum(e.target.value))} /></td>
                      <td className="px-1 py-1.5"><input className={inputClass} type="number" value={line.rate || ''} onChange={e => updateLine(index, 'rate', toNum(e.target.value))} /></td>
                      <td className="px-2 py-1.5 text-right font-bold">{round2(toNum(line.amount)).toFixed(2)}</td>
                      <td className="px-1 py-1.5"><input data-erp-line-default className={inputClass} type="number" value={line.discountPercent || ''} onChange={e => updateLine(index, 'discountPercent', toNum(e.target.value))} /></td>
                      <td className="px-1 py-1.5"><input className={inputClass} type="number" value={line.manualAddLess || ''} onChange={e => updateLine(index, 'manualAddLess', toNum(e.target.value))} /></td>
                      <td className="px-1 py-1.5"><input data-erp-line-default className={inputClass} type="number" value={line.gstRate || ''} onChange={e => updateLine(index, 'gstRate', toNum(e.target.value))} /></td>
                      <td className="px-2 py-1.5 text-right font-bold">{round2(toNum(line.taxAmount)).toFixed(2)}</td>
                      <td className="px-2 py-1.5 text-right font-black text-violet-800">{round2(toNum(line.totalAmount)).toFixed(2)}</td>
                      <td className="px-1 py-1.5">
                        <button
                          type="button"
                          onClick={() => setLineItems(prev => prev.length === 1
                            ? [blankLine(1, defaultGstRate, defaultHsnCode)]
                            : prev.filter((_, row) => row !== index))}
                          className="rounded-lg bg-rose-50 p-1.5 text-rose-700"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-gray-50 font-black">
                  <tr>
                    <td colSpan={7} className="px-2 py-2 text-right uppercase">Grand Totals</td>
                    <td className="px-2 py-2 text-right">{totals.pcs.toFixed(2)}</td>
                    <td />
                    <td className="px-2 py-2 text-right">{totals.mts.toFixed(2)}</td>
                    <td />
                    <td className="px-2 py-2 text-right">{totals.amount.toFixed(2)}</td>
                    <td colSpan={4} className="px-2 py-2 text-right">Taxable {totals.taxable.toFixed(2)}</td>
                    <td className="px-2 py-2 text-right text-violet-800">{billNet.toFixed(2)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
              <datalist id="expense-item-names">{items.map(item => <option key={item.id} value={item.name}>{item.mainScreen}</option>)}</datalist>
              <datalist id="expense-main-screens">{Array.from(new Set(items.map(item => item.mainScreen))).map(name => <option key={name} value={name} />)}</datalist>
            </div>
          </section>

          <section className="mt-4 grid gap-4 rounded-2xl border bg-white p-4 shadow-sm md:grid-cols-2 xl:grid-cols-4">
            <BillDiscountFields
              lines={lineItems}
              discountAmount={lineDiscount}
              labelClass={labelClass}
              inputClass={inputClass}
              readonlyClass={readonlyClass}
              onPercent={pct => {
                setDhara(pct ? String(pct) : '0');
                setLineItems(prev => prev.map(line => calcLine({ ...line, discountPercent: pct }, businessState, state)));
              }}
            />
            <label><span className={labelClass}>Taxable</span><input className={readonlyClass} value={totals.taxable.toFixed(2)} readOnly /></label>
            <label><span className={labelClass}>CGST</span><input className={readonlyClass} value={totals.cgst.toFixed(2)} readOnly /></label>
            <label><span className={labelClass}>SGST</span><input className={readonlyClass} value={totals.sgst.toFixed(2)} readOnly /></label>
            <label><span className={labelClass}>IGST</span><input className={readonlyClass} value={totals.igst.toFixed(2)} readOnly /></label>
            {Math.abs(roundOff) >= 0.005 && (
              <label><span className={labelClass}>Round Off</span><input className={readonlyClass} value={roundOff.toFixed(2)} readOnly /></label>
            )}
            <label><span className={labelClass}>Bill Amt</span><input className={readonlyClass} value={billNet.toFixed(2)} readOnly /></label>
            <label><span className={labelClass}>Net</span><input className={`${readonlyClass} font-black text-violet-800`} value={billNet.toFixed(2)} readOnly /></label>
          </section>

          <ErpSaveButton
            saving={saving}
            label={isEditMode ? 'Update Expense' : 'Save Expense'}
            savingLabel="Saving..."
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-violet-600 px-4 py-3 text-sm font-black text-white disabled:opacity-60"
          />
        </ErpFormShell>
      </main>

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
        context="expenses"
        suggestedAccountType={postingPartyAccountType(transactionType) || undefined}
        onClose={() => setShowAccountsDialog(false)}
        onSaved={onPartySaved}
      />
    </div>
  );
};
