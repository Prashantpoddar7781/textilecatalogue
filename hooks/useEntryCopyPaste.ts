import { useEffect, useRef, useState } from 'react';

const STORAGE_KEY = 'erp-entry-copy';

export interface EntryCopyController {
  /** Same series only. A sales challan does not paste onto a purchase. */
  key: string;
  label: string;
  /** The voucher on screen already has a saved id. */
  saved: boolean;
  canCopy: () => boolean;
  capture: () => unknown;
  /** Save the voucher on screen and stay there. Return false when it did not save. */
  save: () => Promise<boolean>;
  /** Create the next voucher from the copied snapshot and open it. */
  paste: (snapshot: unknown) => Promise<void>;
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

  useEffect(() => {
    if (!controller) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (stepRef.current || busy) return;
      if (event.altKey || event.repeat) return;
      if (!event.ctrlKey && !event.metaKey) return;
      const key = event.key.toLowerCase();
      if (key !== 'c' && key !== 'v') return;
      const form = containerRef.current;
      const target = event.target as Node | null;
      if (!form || !target || !form.contains(target)) return;
      const api = current.current;
      if (!api) return;

      if (key === 'c') {
        if (textIsSelected(event.target)) return;
        event.preventDefault();
        if (!api.canCopy()) {
          api.onError?.('Fill the entry before copying it.');
          return;
        }
        setStep('copy');
        return;
      }

      const stored = readEntryCopy();
      if (!stored || stored.key !== api.key) return;
      event.preventDefault();
      setStep('paste');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [Boolean(controller), busy, containerRef]);

  const cancel = () => {
    if (busy) return;
    setStep(null);
  };

  const confirm = async () => {
    const api = current.current;
    if (!api || busy) return;
    if (step === 'copy') {
      try {
        const snapshot = api.capture();
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
          key: api.key,
          label: api.label,
          snapshot
        } satisfies StoredCopy));
      } catch (err: any) {
        api.onError?.(err?.message || 'Could not copy this entry.');
      }
      setStep(null);
      return;
    }
    if (step !== 'paste') return;
    const stored = readEntryCopy();
    if (!stored || stored.key !== api.key) {
      setStep(null);
      return;
    }
    setBusy(true);
    try {
      if (!api.saved) {
        const saved = await api.save();
        if (!saved) return;
      }
      await api.paste(stored.snapshot);
    } catch (err: any) {
      api.onError?.(err?.message || 'Could not copy this entry to the next voucher.');
    } finally {
      setBusy(false);
      setStep(null);
    }
  };

  const unsaved = step === 'paste' && !controller?.saved;
  const title = step === 'copy'
    ? 'Copy this entry?'
    : unsaved
      ? 'Save this entry?'
      : 'Copy to the next voucher?';
  const message = step === 'copy'
    ? `${controller?.label || 'This entry'} will be kept until you press Ctrl+V.`
    : unsaved
      ? 'This entry is not saved. Save it and copy it to the next voucher number?'
      : `Copy ${readEntryCopy()?.label || 'this entry'}, with every item and detail, to the next voucher number?`;

  return {
    open: step != null,
    busy,
    title,
    message,
    confirm,
    cancel
  };
}
