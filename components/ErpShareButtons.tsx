import React, { useState } from 'react';
import { Loader2, Mail } from 'lucide-react';
import { WhatsAppIcon } from './stockFlow/WhatsAppChallan';
import { buildErpShareDoc, shareErpMail, shareErpWhatsApp } from '../utils/erpShare';

/** WhatsApp and Mail on every ERP screen. Each sends the open voucher, ledger or report as a PDF. */
export const ErpShareButtons: React.FC = () => {
  const [busy, setBusy] = useState<'whatsapp' | 'mail' | null>(null);
  const [note, setNote] = useState('');

  const run = async (kind: 'whatsapp' | 'mail') => {
    if (busy) return;
    setBusy(kind);
    setNote('');
    try {
      const doc = await buildErpShareDoc();
      const result = kind === 'whatsapp' ? await shareErpWhatsApp(doc) : await shareErpMail(doc);
      if (kind === 'mail' && result === 'downloaded') {
        setNote(doc.email
          ? `PDF downloaded. Gmail opened for ${doc.email} — attach ${doc.fileName}.`
          : `PDF downloaded. Gmail opened — attach ${doc.fileName}.`);
      } else if (kind === 'mail' && result === 'shared') {
        setNote(doc.email ? `PDF ready for ${doc.email}.` : 'PDF ready to mail.');
      } else if (kind === 'whatsapp' && result === 'downloaded') {
        setNote(`PDF downloaded. WhatsApp opened — attach ${doc.fileName}.`);
      }
    } catch (err: any) {
      setNote((err && err.message) || String(err || '') || 'Could not share this page.');
    } finally {
      setBusy(null);
      window.setTimeout(() => setNote(''), 8000);
    }
  };

  return (
    <div className="relative flex items-center gap-1.5" data-erp-share="">
      <button
        type="button"
        onClick={() => void run('whatsapp')}
        disabled={Boolean(busy)}
        title="Share PDF on WhatsApp"
        aria-label="Share PDF on WhatsApp"
        className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#25D366] text-white shadow-sm disabled:opacity-50"
      >
        {busy === 'whatsapp' ? <Loader2 className="h-4 w-4 animate-spin" /> : <WhatsAppIcon className="h-4 w-4" />}
      </button>
      <button
        type="button"
        onClick={() => void run('mail')}
        disabled={Boolean(busy)}
        title="Mail PDF in Gmail"
        aria-label="Mail PDF in Gmail"
        className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EA4335] text-white shadow-sm disabled:opacity-50"
      >
        {busy === 'mail' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
      </button>
      {note && (
        <p className="absolute right-0 top-11 z-50 w-64 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-lg">
          {note}
        </p>
      )}
    </div>
  );
};
