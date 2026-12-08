import { useEffect, useRef, useState } from 'react';

const STORAGE_KEY = 'erp-entry-copy';

export interface EntryCopyController {
  /**
   * Same screen only. Every sales type shares `sales`, so a sale bill can paste
   * onto a sales order or a challan. A sales entry does not paste onto a purchase.
   */
  key: string;
  /** Older copies and the other types on this screen. */
  accepts?: string[];
  label: string;
  /** The voucher on screen already has a saved id. */
  saved: boolean;
  canCopy: () => boolean;
  capture: () => unknown;
  /** Save the voucher on screen and stay there. Return false when it did not save. */
  save: () => Promise<boolean>;
  /** Create the next voucher from the copied snapshot and open it. */
  paste: (snapshot: unknown) => Promise<void>;
  /**
   * The screen is a different voucher of this series (they opened 31 after copying 30).
   * Write the copy onto that voucher instead of allocating another number.
   */
  applyHere?: (snapshot: unknown) => Promise<void>;
  onError?: (message: string) => void;
}

interface StoredCopy {
  key: string;
  label: string;
  snapshot: unknown;
}

export function readEntryCopy(): StoredCopy | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredCopy;
    if (!parsed?.key || parsed.snapshot == null) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function omitCopyFields<T extends Record<string, unknown>>(body: T, keys: string[]): T {
  const copy = { ...body };
  keys.forEach(key => { delete copy[key]; });
  return copy;
}

/** Drop each line's own id. Linked ids (a despatch, a taka) stay. */
export function copyLines<T extends Record<string, any>>(lines: T[] | undefined): T[] {
  return (lines || []).map(line => {
    if (!line || typeof line !== 'object') return line;
    const { id, ...rest } = line;
    return rest as T;
  });
}

export function sameEntryLabel(left: string, right: string) {
  const norm = (value: string) => value.trim().replace(/\s+/g, ' ').toUpperCase();
  return norm(left) === norm(right);
}

/** Still on the copied voucher: save when it is not saved, then create the next number. Another voucher receives the copy itself. */
export function pastePlan(storedLabel: string, currentLabel: string, saved: boolean, hasApplyHere: boolean) {
  if (sameEntryLabel(storedLabel, currentLabel)) return saved ? 'next' : 'save-then-next';
  return hasApplyHere ? 'here' : 'next';
}

export function acceptsCopiedEntry(api: { key: string; accepts?: string[] }, storedKey: string) {
  if (storedKey === api.key) return true;
  return Boolean(api.accepts?.includes(storedKey));
}

function textIsSelected(target: EventTarget | null) {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    const start = target.selectionStart;
    const end = target.selectionEnd;
    if (start == null || end == null || end <= start) return false;
    // Enter selects the whole field. That is still "copy this entry", not the digits.
    if (start === 0 && end === target.value.length) return false;
    return true;
  }
  const selected = window.getSelection();
  return Boolean(selected && !selected.isCollapsed && String(selected).trim());
}

type Step = 'copy' | 'paste' | null;

export function useEntryCopyPaste(
  controller: EntryCopyController | undefined,
  containerRef: { readonly current: HTMLElement | null }
) {
  const current = useRef(controller);
  current.current = controller;
  const [step, setStep] = useState<Step>(null);
  const [busy, setBusy] = useState(false);
  const stepRef = useRef(step);
  stepRef.current = step;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  const remember = (api: EntryCopyController) => {
    const snapshot = api.capture();
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
      key: api.key,
      label: api.label,
      snapshot
    } satisfies StoredCopy));
  };

  const runPasteRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    if (!controller) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (busyRef.current) return;
      if (event.altKey || event.repeat) return;
      if (!event.ctrlKey && !event.metaKey) return;
      const key = event.key.toLowerCase();
      if (key !== 'c' && key !== 'v') return;
      const target = event.target;
      if (target instanceof Node && !document.documentElement.contains(target)) return;
      // A few highlighted characters in a box still copy and paste as text.
      if (textIsSelected(target)) return;
      const api = current.current;
      if (!api) return;

      if (key === 'c') {
        if (stepRef.current) return;
        event.preventDefault();
        if (!api.canCopy()) {
          api.onError?.('Fill the entry before copying it.');
          return;
        }
        setStep('copy');
        return;
      }

      const arm = () => {
        const stored = readEntryCopy();
        if (!stored || !acceptsCopiedEntry(api, stored.key)) return;
        const plan = pastePlan(stored.label, api.label, api.saved, Boolean(api.applyHere));
        // Already saved, or the next voucher is already open: paste now.
        // Still on an unsaved voucher: ask to save, then paste onto the next number.
        if (plan === 'save-then-next') setStep('paste');
        else void runPasteRef.current();
      };

      // The copy question sits outside the entry and takes the cursor, so Ctrl+V
      // has to be taken here — including while that question is still open.
      if (stepRef.current === 'paste') {
        event.preventDefault();
        event.stopPropagation();
        void runPasteRef.current();
        return;
      }
      if (stepRef.current === 'copy') {
        event.preventDefault();
        event.stopPropagation();
        try {
          remember(api);
        } catch (err: any) {
          api.onError?.(err?.message || 'Could not copy this entry.');
          setStep(null);
          return;
        }
        arm();
        return;
      }
      const stored = readEntryCopy();
      if (!stored || !acceptsCopiedEntry(api, stored.key)) return;
      event.preventDefault();
      event.stopPropagation();
      arm();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [Boolean(controller), containerRef]);

  const cancel = () => {
    if (busy) return;
    setStep(null);
  };

  const runPaste = async () => {
    const api = current.current;
    if (!api || busyRef.current) return;
    const stored = readEntryCopy();
    if (!stored || !acceptsCopiedEntry(api, stored.key)) {
      setStep(null);
      return;
    }
    const plan = pastePlan(stored.label, api.label, api.saved, Boolean(api.applyHere));
    busyRef.current = true;
    setBusy(true);
    try {
      if (plan === 'save-then-next') {
        const saved = await api.save();
        if (!saved) return;
        await api.paste(stored.snapshot);
      } else if (plan === 'here' && api.applyHere) {
        await api.applyHere(stored.snapshot);
      } else {
        await api.paste(stored.snapshot);
      }
    } catch (err: any) {
      api.onError?.(err?.message || 'Could not copy this entry to the next voucher.');
    } finally {
      busyRef.current = false;
      setBusy(false);
      setStep(null);
    }
  };
  runPasteRef.current = runPaste;

  const confirm = async () => {
    const api = current.current;
    if (!api || busyRef.current) return;
    if (step === 'copy') {
      try {
        remember(api);
      } catch (err: any) {
        api.onError?.(err?.message || 'Could not copy this entry.');
      }
      setStep(null);
      return;
    }
    if (step !== 'paste') return;
    await runPaste();
  };

  const storedCopy = step === 'paste' ? readEntryCopy() : null;
  const plan = storedCopy && controller
    ? pastePlan(storedCopy.label, controller.label, controller.saved, Boolean(controller.applyHere))
    : 'next';
  const unsaved = plan === 'save-then-next';
  const ontoThis = plan === 'here';
  const title = step === 'copy'
    ? 'Copy this entry?'
    : unsaved
      ? 'Save this entry?'
      : ontoThis
        ? 'Paste onto this voucher?'
        : 'Copy to the next voucher?';
  const message = step === 'copy'
    ? `${controller?.label || 'This entry'} will be kept until you press Ctrl+V.`
    : unsaved
      ? 'This entry is not saved. Save it and copy it to the next voucher number?'
      : ontoThis
        ? `Copy ${storedCopy?.label || 'this entry'}, with every item and detail, onto this voucher?`
        : `Copy ${storedCopy?.label || 'this entry'}, with every item and detail, to the next voucher number?`;

  return {
    open: step != null,
    busy,
    title,
    message,
    confirm,
    cancel
  };
}
