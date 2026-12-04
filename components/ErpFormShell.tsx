import React, { createContext, useContext } from 'react';
import { useErpFormKeyboard } from '../hooks/useErpFormKeyboard';
import { EntryCopyController, useEntryCopyPaste } from '../hooks/useEntryCopyPaste';
import { ErpSaveConfirmDialog } from './ErpSaveConfirmDialog';

interface ErpFormContextValue {
  requestSave: () => void;
}

const ErpFormContext = createContext<ErpFormContextValue | null>(null);

export function useErpFormActions() {
  const ctx = useContext(ErpFormContext);
  return ctx;
}

interface Props {
  children: React.ReactNode;
  onSave: () => void | Promise<void>;
  saving?: boolean;
  disabled?: boolean;
  className?: string;
  showHint?: boolean;
  confirmTitle?: string;
  confirmMessage?: string;
  entryCopy?: EntryCopyController;
}

export const ErpFormShell: React.FC<Props> = ({
  children,
  onSave,
  saving = false,
  disabled = false,
  className = '',
  showHint = true,
  confirmTitle,
  confirmMessage,
  entryCopy
}) => {
  const {
    containerRef,
    confirmOpen,
    confirmSave,
    cancelSave,
    handleKeyDown,
    requestSave
  } = useErpFormKeyboard(onSave, { disabled, saving });
  const copyPaste = useEntryCopyPaste(entryCopy, containerRef);

  return (
    <ErpFormContext.Provider value={{ requestSave }}>
      <div
        ref={containerRef}
        data-erp-form
        className={className}
        onKeyDownCapture={handleKeyDown}
      >
        {children}
        {showHint && (
          <p className="mt-3 text-[10px] font-bold uppercase tracking-wide text-gray-400">
            Enter → next field · Up → previous field · Enter at end of a line → new line · Enter Enter on a blank line → save · F9 save · Ctrl+C copy · Ctrl+V next voucher · Ctrl+L ledger
          </p>
        )}
      </div>
      <ErpSaveConfirmDialog
        open={confirmOpen}
        saving={saving}
        title={confirmTitle}
        message={confirmMessage}
        onConfirm={confirmSave}
        onCancel={cancelSave}
      />
      <ErpSaveConfirmDialog
        open={copyPaste.open}
        saving={copyPaste.busy}
        title={copyPaste.title}
        message={copyPaste.message}
        confirmLabel="Yes"
        onConfirm={() => { void copyPaste.confirm(); }}
        onCancel={copyPaste.cancel}
      />
    </ErpFormContext.Provider>
  );
};
