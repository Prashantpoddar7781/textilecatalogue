-- Suit mill flow: grey purchases name their flow, and a suit cutting keeps its cut lines.
ALTER TABLE "StockFlowGreyPurchase" ADD COLUMN IF NOT EXISTS "flowKind" TEXT NOT NULL DEFAULT 'saree-mill';
ALTER TABLE "StockFlowCutting" ADD COLUMN IF NOT EXISTS "lines" JSONB;
