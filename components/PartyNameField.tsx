import React, { useEffect, useMemo, useState } from 'react';
import { partiesApi } from '../services/api';
import { AccountParty } from '../types';
import { partyNameMatches } from '../utils/partyNameMatch';
import { AccountNameField, AccountOption, accountOptionsFromNames } from './AccountNameField';

interface Props {
  value: string;
  onChange: (value: string) => void;
  names: string[];
  options?: AccountOption[];
  placeholder?: string;
  className?: string;
}

/** Type a party name and pick it from the matches. A near spelling still appears. */
export const PartyNameField: React.FC<Props> = ({ value, onChange, names, options, placeholder, className }) => {
  const [parties, setParties] = useState<AccountParty[]>([]);

  useEffect(() => {
    if (options) return;
    let cancelled = false;
    partiesApi.list()
      .then(result => { if (!cancelled) setParties(result.parties || []); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [options]);

  const rows = useMemo(
    () => options || accountOptionsFromNames(names, parties),
    [options, names, parties]
  );

  return (
    <AccountNameField
      className={className || 'w-full rounded-lg border px-2.5 py-2 text-sm font-semibold'}
      value={value}
      onChange={onChange}
      options={rows}
      placeholder={placeholder || 'Type a party name'}
      matchName={partyNameMatches}
    />
  );
};
