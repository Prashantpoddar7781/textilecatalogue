import React from 'react';
import { Banknote, BookOpen, Camera, Boxes, Calculator, FileText, Layers, NotebookPen, Package, PackageCheck, Printer, ReceiptText, Truck } from 'lucide-react';
import { accessLevelLabel } from '../services/erpSession';
import { ErpSession } from '../types';
import { ErpTopMenu } from './ErpTopMenu';

interface Props {
  onBack: () => void;
  user?: { name?: string; email?: string; firmName?: string } | null;
  erpSession?: ErpSession | null;
}

const sections: Array<{ title: string; description: string; icon: typeof FileText; href: string; status: string; photo?: boolean }> = [
  {
    title: 'Sales',
    description: 'Sales Order and Finish Sales in one entry — switch using Type. Reports are under Reports menu.',
    icon: ReceiptText,
    href: '/erp/sales',
    photo: true,
    status: 'Ready'
  },
  {
    title: 'Purchase',
    description: 'Purchase entries with type heads, supplier bills, and ledger.',
    icon: FileText,
    href: '/erp/purchase',
    photo: true,
    status: 'Demo ready'
  },
  {
    title: 'Expenses',
    description: 'GST capital / general goods / input services with Pur A/C and party ledger.',
    icon: ReceiptText,
    href: '/erp/expenses',
    photo: true,
    status: 'Ready'
  },
  {
    title: 'Bank Payment / Receipts',
    description: 'Enter bank payments and receipts, then link them to bills and notes.',
    icon: Banknote,
    href: '/erp/bank',
    photo: true,
    status: 'Build today'
  },
  {
    title: 'Credit / Debit Note',
    description: 'Credit and debit notes on sales or purchase — pick the original bill like Empire.',
    icon: NotebookPen,
    href: '/erp/notes',
    photo: true,
    status: 'Ready'
  },
  {
    title: 'Journal Voucher',
    description: 'Ledger-only JV for salary, round-off and non-GST expenses. Settle from bank Type JOURNAL / Unadj.',
    icon: BookOpen,
    href: '/erp/journal',
    status: 'Ready'
  },
  {
    title: 'Bills / Vouchers Printing',
    description: 'Print any sale bill, purchase bill, journal, bank voucher or note. Pick the series and the serial range, for example Finish Sales 1 to 10.',
    icon: Printer,
    href: '/erp/print',
    status: 'Ready'
  },
  {
    title: 'Account Ledgers',
    description: 'Single account ledger — all parties in one dynamic view.',
    icon: BookOpen,
    href: '/erp/ledger',
    status: 'Demo ready'
  },
  {
    title: 'Grey Purchase',
    description: 'Grey purchase entry with party GST, disc, taxable, CGST/SGST or IGST, and net amount.',
    icon: Package,
    href: '/erp/grey-purchase',
    photo: true,
    status: 'Ready'
  },
  {
    title: 'Grey Dispatch',
    description: 'Dispatch grey fabric to mill for processing with pur sr and taka selection.',
    icon: Truck,
    href: '/erp/grey-dispatch',
    status: 'Ready'
  },
  {
    title: 'Mill / Grey Receipt',
    description: 'Receive processed fabric from mill — lot no, despatch pick, taka details, job work bill.',
    icon: PackageCheck,
    href: '/erp/mill-receipt',
    photo: true,
    status: 'Ready'
  },
  {
    title: 'Cutting Costing',
    description: 'Type the dispatch challan. Grey cost, mill printing, interest per saree, and average cut.',
    icon: Calculator,
    href: '/erp/cutting-cost',
    status: 'Ready'
  },
  {
    title: 'Entire Stock & Cost Workflow',
    description: 'Fabric purchase, receipt, dupatta dyeing and khatawala job work, with cost per suit at each step. No ledger effect.',
    icon: Layers,
    href: '/erp/stock-flow',
    status: 'Ready'
  },
  {
    title: 'Work Despatch',
    description: 'Send fabric for embroidery / hand work — cut default 6.30, no ledger effect.',
    icon: Boxes,
    href: '/erp/work-despatch',
    status: 'Ready'
  },
  {
    title: 'Work Receipt',
    description: 'Receive job-work back from khataval — posts WORK CHARGES to ledger.',
    icon: PackageCheck,
    href: '/erp/work-receipt',
    photo: true,
    status: 'Ready'
  }
];

export const ErpHomePage: React.FC<Props> = ({ onBack, user, erpSession }) => {
  return (
    <div className="min-h-screen bg-[#F6F7FB]">
      <ErpTopMenu
        title="ThreadX ERP"
        erpSession={erpSession}
        showSessionActions
        onBackToCatalogue={onBack}
      />

      <main className="mx-auto max-w-7xl px-4 py-8">
        <section className="rounded-[2rem] bg-gradient-to-br from-gray-950 to-indigo-950 p-6 text-white shadow-xl md:p-8">
          <p className="text-xs font-black uppercase tracking-[0.25em] text-indigo-200">Computer ERP Dashboard</p>
          <h2 className="mt-3 text-3xl font-black tracking-tight md:text-5xl">
            {user?.firmName || user?.name || 'Your business'} control room
          </h2>
          <p className="mt-3 max-w-2xl text-sm font-medium text-indigo-100 md:text-base">
            Use this on computer as an installable ERP while mobile stays linked for scanning, catalogue sharing, and order creation.
          </p>
          {erpSession && (
            <div className="mt-4 flex flex-wrap gap-2 text-xs font-bold">
              <span className="rounded-full bg-white/10 px-3 py-1.5">
                User: {erpSession.bypass ? 'Owner (direct access)' : erpSession.name}
              </span>
              <span className="rounded-full bg-white/10 px-3 py-1.5">
                Access: {accessLevelLabel(erpSession.accessLevel)}
              </span>
              <span className="rounded-full bg-white/10 px-3 py-1.5">
                FY: {erpSession.accountingYear}
              </span>
            </div>
          )}
        </section>

        <section className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {sections.map(section => {
            const Icon = section.icon;
            const disabled = section.href === '#';
            return (
              <div
                key={section.title}
                role="button"
                tabIndex={disabled ? -1 : 0}
                aria-disabled={disabled}
                onClick={() => {
                  if (!disabled) window.location.href = section.href;
                }}
                onKeyDown={e => {
                  if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    window.location.href = section.href;
                  }
                }}
                className={`group min-h-[190px] cursor-pointer rounded-3xl border bg-white p-5 text-left shadow-sm transition ${
                  disabled
                    ? 'cursor-not-allowed border-gray-100 opacity-70'
                    : 'border-gray-100 hover:-translate-y-0.5 hover:border-indigo-200 hover:shadow-lg'
                }`}
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="rounded-2xl bg-indigo-50 p-3 text-indigo-700">
                    <Icon className="h-6 w-6" />
                  </div>
                  <span className={`rounded-full px-3 py-1 text-[10px] font-black uppercase ${
                    section.status === 'Build today'
                      ? 'bg-green-50 text-green-700'
                      : section.status.includes('ready') || section.status === 'Started' || section.status === 'Ready'
                        ? 'bg-indigo-50 text-indigo-700'
                        : 'bg-gray-100 text-gray-500'
                  }`}>
                    {section.status}
                  </span>
                </div>
                <h3 className="mt-5 text-xl font-black text-gray-950">{section.title}</h3>
                <p className="mt-2 text-sm font-medium leading-6 text-gray-500">{section.description}</p>
                {!disabled && (
                  <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-black uppercase tracking-wide text-indigo-600 group-hover:text-indigo-800">
                      Open module
                    </p>
                    {section.photo && (
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          window.location.href = `${section.href}?photo=1`;
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-fuchsia-600 px-3 py-1.5 text-[11px] font-black uppercase tracking-wide text-white shadow-sm hover:opacity-90"
                      >
                        <Camera className="h-3.5 w-3.5" /> From bill photo
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </section>
      </main>
    </div>
  );
};
