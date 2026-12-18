-- Bank reconciliation date. Empty means the voucher is still unmatched.
ALTER TABLE "BankEntry" ADD COLUMN IF NOT EXISTS "reconDate" TIMESTAMP(3);
