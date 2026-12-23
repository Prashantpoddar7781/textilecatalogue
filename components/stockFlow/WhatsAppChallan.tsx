import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import {
  ChallanSource,
  ChallanStep,
  ShareCompany,
  challanText,
  loadChallanSource,
  loadShareInfo,
  numberForParty,
  recentNumbers,
  rememberNumber,
  renderChallanImage,
  sendChallan,
  waNumber
} from '../../utils/stockFlowChallan';

export const WhatsAppIcon: React.FC<{ className?: string }> = ({ className = 'h-5 w-5' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" />
  </svg>
);

/** WhatsApp button of a saved stock flow entry. Tapping it opens the send sheet. */
export const WhatsAppChallanButton: React.FC<{ step: ChallanStep; id: string; large?: boolean }> = ({ step, id, large }) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={event => { event.stopPropagation(); setOpen(true); }}
        aria-label="Send challan on WhatsApp"
        title="Send challan on WhatsApp"
        className={large
          ? 'flex shrink-0 items-center justify-center rounded-2xl bg-[#25D366] px-4 py-3.5 text-white shadow-lg active:bg-[#1da851]'
          : 'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#25D366] text-white shadow-sm active:bg-[#1da851]'}
      >
        <WhatsAppIcon className={large ? 'h-6 w-6' : 'h-5 w-5'} />
      </button>
      {open && <WhatsAppChallanSheet step={step} id={id} onClose={() => setOpen(false)} />}
    </>
  );
};

type Prepared = { image: string; text: string; fileName: string };

/**
 * Number and send. The challan is drawn while the number is chosen, so Send
 * opens WhatsApp straight away.
 */
const WhatsAppChallanSheet: React.FC<{ step: ChallanStep; id: string; onClose: () => void }> = ({ step, id, onClose }) => {
  const [source, setSource] = useState<ChallanSource | null>(null);
  const [company, setCompany] = useState<ShareCompany | null>(null);
  const [phones, setPhones] = useState<Record<string, string>>({});
  const [party, setParty] = useState('');
  const [number, setNumber] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const prepared = useRef<{ party: string; promise: Promise<Prepared> } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const recent = useMemo(recentNumbers, []);

  useEffect(() => {
    let live = true;
    Promise.all([loadChallanSource(step, id), loadShareInfo()])
      .then(([loaded, share]) => {
        if (!live) return;
        const first = loaded.parties.find(Boolean) || '';
        setSource(loaded);
        setCompany(share.company);
        setPhones(share.phones);
        setParty(first);
        setNumber(numberForParty(first, share.phones) || recent[0] || '');
      })
      .catch(err => live && setError(err.message || 'Could not load this entry.'));
    return () => { live = false; };
  }, [step, id, recent]);

  const prepare = (forParty: string) => {
    if (!source || !company) return null;
    if (prepared.current?.party !== forParty) {
      const challan = source.build(forParty || undefined);
      const fileName = `${challan.title.replace(/[^A-Z0-9]+/gi, '-')}-${challan.number}.jpg`.toLowerCase();
      const promise = renderChallanImage(challan, company).then(image => ({ image, text: challanText(challan, company), fileName }));
      promise.catch(() => undefined);
      prepared.current = { party: forParty, promise };
    }
    return prepared.current.promise;
  };

  useEffect(() => {
    if (source && company) prepare(party);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, company, party]);

  useEffect(() => {
    if (source) setTimeout(() => inputRef.current?.focus(), 50);
  }, [source]);

  const choose = (name: string) => {
    setParty(name);
    const known = numberForParty(name || source?.parties[0] || '', phones);
    if (known) setNumber(known);
  };

  const send = async () => {
    const phone = waNumber(number);
    if (phone && phone.length < 11) {
      setError('Type the full WhatsApp number.');
      return;
    }
    const job = prepare(party);
    if (!job) return;
    setSending(true);
    setError('');
    try {
      const ready = await job;
      if (phone) rememberNumber(party || source?.parties[0] || '', phone);
      await sendChallan(phone, ready.text, ready.image, ready.fileName);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Could not open WhatsApp.');
    } finally {
      setSending(false);
    }
  };

  const parties = source?.parties.filter(Boolean) || [];
  return (
    <div className="fixed inset-0 z-[70] flex items-end bg-black/40 md:items-center md:justify-center" onClick={onClose}>
      <div className="w-full rounded-t-3xl bg-white p-4 safe-area-bottom md:max-w-md md:rounded-3xl" onClick={event => event.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <p className="flex items-center gap-2 text-base font-black text-slate-900">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#25D366] text-white"><WhatsAppIcon className="h-4 w-4" /></span>
            Send challan on WhatsApp
          </p>
          <button type="button" onClick={onClose} className="rounded-full p-1.5 text-slate-500" aria-label="Close"><X className="h-5 w-5" /></button>
        </div>
        {!source && !error && <Loader2 className="mx-auto my-8 h-6 w-6 animate-spin text-teal-700" />}
        {source && (
          <div className="space-y-3">
            {parties.length > 1 && (
              <div>
                <span className="mb-1 block text-[11px] font-black uppercase tracking-wide text-slate-500">Challan for</span>
                <div className="flex flex-wrap gap-1.5">
                  {['', ...parties].map(name => (
                    <button
                      key={name || 'all'}
                      type="button"
                      onClick={() => choose(name)}
                      className={`rounded-full px-3 py-1.5 text-xs font-black ${party === name ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-700'}`}
                    >
                      {name || 'All'}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {parties.length === 1 && <p className="text-sm font-bold text-slate-700">To <b>{parties[0]}</b></p>}
            <label className="block">
              <span className="mb-1 block text-[11px] font-black uppercase tracking-wide text-slate-500">WhatsApp number</span>
              <input
                ref={inputRef}
                type="tel"
                inputMode="tel"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-lg font-bold tabular-nums text-slate-900 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                placeholder="10-digit mobile, or leave blank to pick in WhatsApp"
                value={number}
                onFocus={event => event.currentTarget.select()}
                onChange={event => setNumber(event.target.value.replace(/[^\d+ ]/g, ''))}
                onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void send(); } }}
              />
            </label>
            {recent.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {recent.map(row => (
                  <button key={row} type="button" onClick={() => setNumber(row)} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold tabular-nums text-slate-700">
                    +{row}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {error && <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm font-bold text-rose-700">{error}</p>}
        <button
          type="button"
          disabled={!source || sending}
          onClick={() => void send()}
          className="mt-4 flex w-full items-center justify-center gap-2 rounded-2xl bg-[#25D366] py-3.5 text-base font-black text-white shadow active:bg-[#1da851] disabled:opacity-50"
        >
          {sending ? <Loader2 className="h-5 w-5 animate-spin" /> : <WhatsAppIcon className="h-5 w-5" />}
          {sending ? 'Preparing challan…' : 'Send on WhatsApp'}
        </button>
      </div>
    </div>
  );
};
