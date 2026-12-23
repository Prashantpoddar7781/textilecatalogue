import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, Building2, Calculator, ChevronDown, FileBarChart, FileText, Layers, LogOut, Package, PackageCheck, Printer, RotateCcw } from 'lucide-react';
import { clearErpSession, hasCompleteErpAccess } from '../services/erpSession';
import { ErpSession } from '../types';
import { resolveErpBack } from '../utils/erpBack';
import { ErpShareButtons } from './ErpShareButtons';

interface Props {
  title: string;
  onBackToCatalogue?: () => void;
  erpSession?: ErpSession | null;
  showSessionActions?: boolean;
  children?: React.ReactNode;
}

type MenuKey = 'masters' | 'inventory' | 'reports' | 'gst' | 'greySales' | 'accounts' | 'utilities' | null;

const GST_MENU = [
  { label: 'GSTR-1 Summary of outward supplies', report: 'gstr1' },
  { label: 'GSTR-1 B2B / B2CL / B2CS / CDNR / HSN', report: 'b2b' },
  { label: 'Outward documents summary (13)', report: 'docs' },
  { label: 'GSTR-3B Register', report: 'gstr3b' },
  { label: 'GSTR-3B Form (3.1 to 6.1)', report: 'gstr3bForm' },
  { label: 'GSTR-2A / 2B Matching', report: 'match' },
  { label: 'Invalid GSTINs / Data entry problems', report: 'problems' },
  { label: 'ITC-04 job work', report: 'itc04' }
];

/** Keep dropdowns inside the viewport so long menus (Reports) can scroll. */
const menuPanelClass =
  'absolute left-0 z-50 mt-1 max-h-[min(70vh,calc(100dvh-7rem))] min-w-[200px] overflow-y-auto overscroll-contain rounded-xl border border-gray-100 bg-white p-1.5 shadow-xl';

export const ErpTopMenu: React.FC<Props> = ({
  title,
  onBackToCatalogue,
  erpSession,
  showSessionActions = false,
  children
}) => {
  const [openMenu, setOpenMenu] = useState<MenuKey>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const canOpenUtilities = hasCompleteErpAccess(erpSession || null);
  const reportBack = resolveErpBack();
  const backToReport = reportBack?.label === 'Back to report' ? reportBack : null;

  useEffect(() => {
    const onDocClick = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const toggle = (key: MenuKey) => {
    setOpenMenu(prev => (prev === key ? null : key));
  };

  return (
    <header className="sticky top-0 z-40 border-b bg-white/95 shadow-sm backdrop-blur-xl">
      <div className="mx-auto max-w-7xl px-4 py-2.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {backToReport && (
              <button
                type="button"
                onClick={() => { window.location.href = backToReport.href; }}
                className="flex items-center gap-1.5 text-xs font-bold text-indigo-700 hover:text-indigo-900"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {backToReport.label}
              </button>
            )}
            {onBackToCatalogue && (
              <button
                type="button"
                onClick={onBackToCatalogue}
                className="flex items-center gap-1.5 text-xs font-bold text-gray-500 hover:text-gray-900"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Catalogue
              </button>
            )}
            <h1 className="truncate text-base font-black text-gray-900 md:text-lg">{title}</h1>
          </div>

          <div className="flex items-center gap-2">
            <ErpShareButtons />
            {showSessionActions && erpSession && !erpSession.bypass && (
              <button
                type="button"
                onClick={() => {
                  clearErpSession();
                  window.location.href = '/erp';
                }}
                className="hidden items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-bold text-gray-700 sm:flex"
              >
                <LogOut className="h-3.5 w-3.5" />
                Switch User
              </button>
            )}
            <button
              type="button"
              onClick={() => { window.location.href = '/'; }}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-bold text-gray-700"
            >
              Home
            </button>
          </div>
        </div>

        <div ref={menuRef} className="mt-2 flex flex-wrap items-center gap-1 border-t border-gray-100 pt-2">
          <div className="relative">
            <button
              type="button"
              onClick={() => toggle('masters')}
              className={`flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-black uppercase tracking-wide ${
                openMenu === 'masters' ? 'bg-indigo-600 text-white' : 'text-gray-700 hover:bg-gray-100'
              }`}
            >
              Masters
              <ChevronDown className={`h-3.5 w-3.5 transition ${openMenu === 'masters' ? 'rotate-180' : ''}`} />
            </button>
            {openMenu === 'masters' && (
              <div className={`${menuPanelClass} min-w-[200px]`}>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/masters/company'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <Building2 className="h-4 w-4" />
                  Company
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/masters/accounts'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <BookOpen className="h-4 w-4" />
                  Accounts Information
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/masters/items'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <Package className="h-4 w-4" />
                  Item Master
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/masters/haste'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <BookOpen className="h-4 w-4" />
                  Haste
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/masters/transport'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <BookOpen className="h-4 w-4" />
                  Transport
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/masters/labels'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileText className="h-4 w-4" />
                  Parcel Labels
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/masters/opening-stock'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <Package className="h-4 w-4" />
                  Opening Stock
                </button>
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => toggle('inventory')}
              className={`flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-black uppercase tracking-wide ${
                openMenu === 'inventory' ? 'bg-teal-700 text-white' : 'text-gray-700 hover:bg-gray-100'
              }`}
            >
              Inventory
              <ChevronDown className={`h-3.5 w-3.5 transition ${openMenu === 'inventory' ? 'rotate-180' : ''}`} />
            </button>
            {openMenu === 'inventory' && (
              <div className={`${menuPanelClass} min-w-[240px]`}>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/cutting-cost'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-teal-50 hover:text-teal-800"
                >
                  <Calculator className="h-4 w-4" />
                  Cutting Costing Calculator
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/stock-flow'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-teal-50 hover:text-teal-800"
                >
                  <Layers className="h-4 w-4" />
                  Entire Stock &amp; Cost Workflow
                </button>
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => toggle('accounts')}
              className={`flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-black uppercase tracking-wide ${
                openMenu === 'accounts' ? 'bg-indigo-600 text-white' : 'text-gray-700 hover:bg-gray-100'
              }`}
            >
              Accounts
              <ChevronDown className={`h-3.5 w-3.5 transition ${openMenu === 'accounts' ? 'rotate-180' : ''}`} />
            </button>
            {openMenu === 'accounts' && (
              <div className={`${menuPanelClass} min-w-[220px]`}>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/ledger'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <BookOpen className="h-4 w-4" />
                  Account Ledger
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/expenses'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <Package className="h-4 w-4" />
                  Expenses
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/notes'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileBarChart className="h-4 w-4" />
                  Credit / Debit Note
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/notes/tds'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileBarChart className="h-4 w-4" />
                  Debit / Credit Note (TDS)
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/journal'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileText className="h-4 w-4" />
                  Journal Voucher
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/bank'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <RotateCcw className="h-4 w-4" />
                  Bank Payment / Receipt
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/eway'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileText className="h-4 w-4" />
                  Bulk E-Way
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/einvoice'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileText className="h-4 w-4" />
                  E-Invoice
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/lr-entry'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileText className="h-4 w-4" />
                  Enter LR No. / Date
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/commission'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileText className="h-4 w-4" />
                  Commission
                </button>
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => toggle('reports')}
              className={`flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-black uppercase tracking-wide ${
                openMenu === 'reports' ? 'bg-indigo-600 text-white' : 'text-gray-700 hover:bg-gray-100'
              }`}
            >
              Reports
              <ChevronDown className={`h-3.5 w-3.5 transition ${openMenu === 'reports' ? 'rotate-180' : ''}`} />
            </button>
            {openMenu === 'reports' && (
              <div className={`${menuPanelClass} min-w-[240px]`}>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/reports/godown-inventory'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <Package className="h-4 w-4" />
                  Godown Inventory
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/reports/stock'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileBarChart className="h-4 w-4" />
                  Stock Balances / Stock Report
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/gst?report=gstr3b'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileBarChart className="h-4 w-4" />
                  GST Reports (GSTR-1 / 3B / 2B)
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/reports/mill-dispatch'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileBarChart className="h-4 w-4" />
                  Mill Dispatch Report
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/reports/mill-receipt'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <Package className="h-4 w-4" />
                  Mill Receipt Report
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/reports/work-despatch'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileBarChart className="h-4 w-4" />
                  Work Desp Report
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/reports/work-receipt'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileBarChart className="h-4 w-4" />
                  Work Recpt Report
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/reports/sales-order'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileBarChart className="h-4 w-4" />
                  Sales Order Report
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/reports/finish-sales'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileBarChart className="h-4 w-4" />
                  Finish Sales / Goods Return
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/reports/finish-purchase'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileBarChart className="h-4 w-4" />
                  Finish Purchase / Purchase Return
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/reports/commission'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileBarChart className="h-4 w-4" />
                  Commission Payable
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/reports/expenses'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileBarChart className="h-4 w-4" />
                  Expenses Report
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/reports/final-accounts'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileBarChart className="h-4 w-4" />
                  Final Accounts
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/reports/outstanding-bills'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileBarChart className="h-4 w-4" />
                  Bill Wise Outstanding
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/reports/outstanding'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileBarChart className="h-4 w-4" />
                  Days Wise Outstanding
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/reports/purchase-goods-194q'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileBarChart className="h-4 w-4" />
                  Purchase Goods Summary (194Q)
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/reports/cash-book'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <FileBarChart className="h-4 w-4" />
                  Cash Book
                </button>
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => toggle('gst')}
              className={`flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-black uppercase tracking-wide ${
                openMenu === 'gst' ? 'bg-emerald-700 text-white' : 'text-gray-700 hover:bg-gray-100'
              }`}
            >
              GST
              <ChevronDown className={`h-3.5 w-3.5 transition ${openMenu === 'gst' ? 'rotate-180' : ''}`} />
            </button>
            {openMenu === 'gst' && (
              <div className={`${menuPanelClass} min-w-[280px]`}>
                {GST_MENU.map(item => (
                  <button
                    key={item.report}
                    type="button"
                    onClick={() => { window.location.href = `/erp/gst?report=${item.report}`; }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-emerald-50 hover:text-emerald-800"
                  >
                    <FileBarChart className="h-4 w-4" />
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => toggle('greySales')}
              className={`flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-black uppercase tracking-wide ${
                openMenu === 'greySales' ? 'bg-rose-600 text-white' : 'text-gray-700 hover:bg-gray-100'
              }`}
            >
              Grey Sales
              <ChevronDown className={`h-3.5 w-3.5 transition ${openMenu === 'greySales' ? 'rotate-180' : ''}`} />
            </button>
            {openMenu === 'greySales' && (
              <div className={`${menuPanelClass} min-w-[260px]`}>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/grey-purchase-return'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-rose-50 hover:text-rose-700"
                >
                  <RotateCcw className="h-4 w-4" />
                  Grey Purchase Return
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/mill-receipt'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-rose-50 hover:text-rose-700"
                >
                  <PackageCheck className="h-4 w-4" />
                  Mill / Grey Receipt
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/work-despatch'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-rose-50 hover:text-rose-700"
                >
                  <Package className="h-4 w-4" />
                  Work Despatch
                </button>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/work-receipt'; }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-rose-50 hover:text-rose-700"
                >
                  <PackageCheck className="h-4 w-4" />
                  Work Receipt
                </button>
                <button
                  type="button"
                  disabled
                  className="flex w-full cursor-not-allowed items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-300"
                >
                  <Package className="h-4 w-4" />
                  Grey Sales (coming next)
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => { window.location.href = '/erp/print'; }}
            className="flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-black uppercase tracking-wide text-gray-700 hover:bg-gray-100"
          >
            <Printer className="h-3.5 w-3.5" />
            Printing
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => {
                if (!canOpenUtilities) return;
                toggle('utilities');
              }}
              className={`flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-black uppercase tracking-wide ${
                !canOpenUtilities
                  ? 'cursor-not-allowed text-gray-300'
                  : openMenu === 'utilities'
                    ? 'bg-indigo-600 text-white'
                    : 'text-gray-700 hover:bg-gray-100'
              }`}
              title={!canOpenUtilities ? 'Complete Access required' : undefined}
            >
              Utilities
              <ChevronDown className={`h-3.5 w-3.5 transition ${openMenu === 'utilities' ? 'rotate-180' : ''}`} />
            </button>
            {openMenu === 'utilities' && canOpenUtilities && (
              <div className={`${menuPanelClass} min-w-[220px]`}>
                <button
                  type="button"
                  onClick={() => { window.location.href = '/erp/utilities/users'; }}
                  className="block w-full rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  User Management
                </button>
              </div>
            )}
          </div>

          {children}
        </div>
      </div>
    </header>
  );
};
