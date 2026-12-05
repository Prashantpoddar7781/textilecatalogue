import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { focusAdjacentField } from '../hooks/useErpFormKeyboard';
import { placeFloatingMenu, scrollActiveOption } from '../utils/scrollActiveOption';

export type AccountOption = {
  id?: string;
  name: string;
  accountType?: string | null;
  brokerName?: string | null;
  agentName?: string | null;
  address?: string | null;
  city?: string | null;
  organizationName?: string | null;
};

export function accountAddress(row: AccountOption) {
  return [row.address, row.city].filter(Boolean).join(', ');
}

export function partyAccountOption(row: AccountOption): AccountOption | null {
  const name = String(row.name || row.organizationName || '').trim();
  if (!name) return null;
  return {
    id: row.id,
    name,
    accountType: row.accountType || '',
    brokerName: row.brokerName || row.agentName || '',
    address: row.address || '',
    city: row.city || ''
  };
}

export function partyAccountOptions(rows: AccountOption[]) {
  const byName = new Map<string, AccountOption>();
  for (const row of rows) {
    const option = partyAccountOption(row);
    if (!option) continue;
    const key = option.name.toLowerCase();
    const current = byName.get(key);
    if (!current || (!current.accountType && option.accountType) || (!current.brokerName && option.brokerName)) {
      byName.set(key, option);
    }
  }
  return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
}

/** Names that start with the typed letters come first, then a later word, then the name, then broker, type or address. */
export function accountMatchRank(query: string, row: AccountOption) {
  const q = query.trim().toLowerCase();
  const name = row.name.trim().toLowerCase();
  if (!q || name.startsWith(q)) return 0;
  const words = name.split(/[^a-z0-9]+/).filter(Boolean);
  if (words.some(word => word.startsWith(q))) return 1;
  if (name.includes(q)) return 2;
  return 3;
}

export function filterAccountOptions(
  options: AccountOption[],
  query: string,
  matchName?: (query: string, name: string) => boolean
) {
  const text = query.trim();
  if (!text) return options;
  const q = text.toLowerCase();
  return options
    .filter(row => {
      if (matchName ? matchName(text, row.name) : row.name.toLowerCase().includes(q)) return true;
      return (row.accountType || '').toLowerCase().includes(q)
        || (row.brokerName || '').toLowerCase().includes(q)
        || accountAddress(row).toLowerCase().includes(q);
    })
    .sort((a, b) => accountMatchRank(text, a) - accountMatchRank(text, b) || a.name.localeCompare(b.name));
}

/** Names that are not on the party master still appear, with blank type, broker and address. */
export function accountOptionsFromNames(names: string[], parties: AccountOption[]) {
  const byName = new Map(partyAccountOptions(parties).map(row => [row.name.toLowerCase(), row]));
  for (const name of names) {
    const trimmed = String(name || '').trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!byName.has(key)) byName.set(key, { name: trimmed });
  }
  return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  options: AccountOption[];
  onBlur?: (value: string) => void;
  onSelect?: (option: AccountOption) => void;
  className?: string;
  placeholder?: string;
  disabled?: boolean;
  readOnly?: boolean;
  required?: boolean;
  /** Near spellings still match the account name. */
  matchName?: (query: string, name: string) => boolean;
}

/**
 * Account pick list: Account Name, Account Type, Broker, Address.
 * Down and Up keep the highlighted row inside the list.
 */
export const AccountNameField: React.FC<Props> = ({
  value,
  onChange,
  options: source,
  onBlur: onBlurProp,
  onSelect,
  className,
  placeholder,
  disabled,
  readOnly,
  required,
  matchName
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const skipBlur = useRef(false);
  const [open, setOpen] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const [box, setBox] = useState<ReturnType<typeof placeFloatingMenu>>(null);

  const options = useMemo(() => partyAccountOptions(source), [source]);
  const shown = useMemo(
    () => filterAccountOptions(options, narrow ? value : '', matchName),
    [matchName, narrow, options, value]
  );

  const place = () => setBox(placeFloatingMenu(inputRef.current, 720, 280));

  useEffect(() => {
    if (!open) return;
    place();
    const update = () => place();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    scrollActiveOption(listRef.current, highlight);
  }, [open, highlight, shown]);

  const choose = (row: AccountOption) => {
    skipBlur.current = true;
    onChange(row.name);
    onSelect?.(row);
    setOpen(false);
    setNarrow(false);
    onBlurProp?.(row.name);
    window.setTimeout(() => {
      if (inputRef.current) focusAdjacentField(inputRef.current, 1);
    }, 0);
  };

  const locked = Boolean(disabled || readOnly);

  return (
    <>
      <input
        ref={inputRef}
        className={className}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        readOnly={readOnly}
        required={required}
        autoComplete="off"
        {...(locked ? {} : { 'data-erp-enter-custom': true, 'data-erp-arrow-custom': true })}
        onFocus={() => {
          if (locked) return;
          setNarrow(false);
          setOpen(true);
          const exact = options.findIndex(row => row.name.trim().toLowerCase() === value.trim().toLowerCase());
          setHighlight(exact >= 0 ? exact : (options.length ? 0 : -1));
          place();
        }}
        onBlur={() => {
          window.setTimeout(() => {
            setOpen(false);
            if (skipBlur.current) {
              skipBlur.current = false;
              return;
            }
            if (document.activeElement === inputRef.current) return;
            onBlurProp?.(inputRef.current?.value ?? value);
          }, 0);
        }}
        onChange={event => {
          onChange(event.target.value);
          if (locked) return;
          setNarrow(true);
          setOpen(true);
          setHighlight(0);
          place();
        }}
        onKeyDown={event => {
          if (locked) return;
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            event.stopPropagation();
            setOpen(true);
            setHighlight(index => {
              if (!shown.length) return -1;
              if (index < 0) return 0;
              return Math.min(index + 1, shown.length - 1);
            });
            return;
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            event.stopPropagation();
            if (open && shown.length && highlight > 0) {
              setHighlight(index => index - 1);
              return;
            }
            setOpen(false);
            focusAdjacentField(event.currentTarget, -1);
            return;
          }
          if (event.key === 'Escape') {
            if (!open) return;
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
            return;
          }
          if (event.key !== 'Enter') return;
          event.preventDefault();
          event.stopPropagation();
          const row = shown[highlight >= 0 ? highlight : 0];
          if (open && row) {
            choose(row);
            return;
          }
          setOpen(false);
          focusAdjacentField(event.currentTarget, 1);
        }}
      />
      {open && !locked && box && createPortal(
        <div
          ref={listRef}
          className="fixed z-[80] overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl"
          style={{ top: box.top, left: box.left, width: box.width, maxHeight: box.maxHeight }}
        >
          <div className="sticky top-0 grid grid-cols-[minmax(0,1.5fr)_minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1.4fr)] gap-2 bg-slate-100 px-3 py-1.5 text-[10px] font-black uppercase tracking-wide text-slate-500">
            <span>Account Name</span>
            <span>Account Type</span>
            <span>Broker</span>
            <span>Address</span>
          </div>
          {shown.length === 0 && (
            <p className="px-3 py-3 text-xs font-semibold text-slate-400">No account matches.</p>
          )}
          {shown.map((row, index) => (
            <button
              key={`${row.id || row.name}:${index}`}
              type="button"
              data-option-index={index}
              className={`grid w-full grid-cols-[minmax(0,1.5fr)_minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1.4fr)] gap-2 px-3 py-1.5 text-left text-xs ${
                index === highlight ? 'bg-indigo-100 text-indigo-950' : 'text-slate-800 hover:bg-indigo-50'
              }`}
              onMouseDown={event => {
                event.preventDefault();
                choose(row);
              }}
              onMouseEnter={() => setHighlight(index)}
            >
              <span className="truncate font-black">{row.name}</span>
              <span className="truncate font-semibold">{row.accountType || ''}</span>
              <span className="truncate">{row.brokerName || ''}</span>
              <span className="truncate">{accountAddress(row)}</span>
            </button>
          ))}
        </div>,
        document.body
      )}
    </>
  );
};
