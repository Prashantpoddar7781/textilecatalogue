-- AlterTable
ALTER TABLE "StockFlowPurchase" ADD COLUMN IF NOT EXISTS "flowKind" TEXT NOT NULL DEFAULT 'suit';

-- CreateTable
CREATE TABLE IF NOT EXISTS "StockFlowGreyPurchase" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "greyNo" INTEGER NOT NULL,
    "purchaseDate" TIMESTAMP(3) NOT NULL,
    "weaverName" TEXT NOT NULL,
    "quality" TEXT,
    "takas" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "mtrs" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "remark" TEXT,
    "photos" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StockFlowGreyPurchase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "StockFlowMillReceipt" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "millNo" INTEGER NOT NULL,
    "receiptDate" TIMESTAMP(3) NOT NULL,
    "greyPurchaseId" TEXT NOT NULL,
    "millName" TEXT,
    "mtrsSent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "mtrsReceived" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "shortageMtrs" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "shortagePercent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "greyCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "ratePerMtr" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "processCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "costPerMtr" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "remark" TEXT,
    "photos" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StockFlowMillReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "StockFlowCutting" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "cuttingNo" INTEGER NOT NULL,
    "cuttingDate" TIMESTAMP(3) NOT NULL,
    "millReceiptId" TEXT NOT NULL,
    "cutterName" TEXT,
    "mtrsUsed" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cutPerSaree" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalSarees" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "greyCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "processCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "chargePerSaree" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cuttingAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "costPerSaree" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "remark" TEXT,
    "photos" JSONB,
    "purchaseId" TEXT,
    "receiptId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StockFlowCutting_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockFlowGreyPurchase_userId_idx" ON "StockFlowGreyPurchase"("userId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "StockFlowGreyPurchase_userId_greyNo_key" ON "StockFlowGreyPurchase"("userId", "greyNo");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockFlowMillReceipt_userId_idx" ON "StockFlowMillReceipt"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockFlowMillReceipt_greyPurchaseId_idx" ON "StockFlowMillReceipt"("greyPurchaseId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "StockFlowMillReceipt_userId_millNo_key" ON "StockFlowMillReceipt"("userId", "millNo");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "StockFlowCutting_purchaseId_key" ON "StockFlowCutting"("purchaseId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "StockFlowCutting_receiptId_key" ON "StockFlowCutting"("receiptId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockFlowCutting_userId_idx" ON "StockFlowCutting"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StockFlowCutting_millReceiptId_idx" ON "StockFlowCutting"("millReceiptId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "StockFlowCutting_userId_cuttingNo_key" ON "StockFlowCutting"("userId", "cuttingNo");

-- AddForeignKey
ALTER TABLE "StockFlowGreyPurchase" ADD CONSTRAINT "StockFlowGreyPurchase_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockFlowMillReceipt" ADD CONSTRAINT "StockFlowMillReceipt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockFlowMillReceipt" ADD CONSTRAINT "StockFlowMillReceipt_greyPurchaseId_fkey" FOREIGN KEY ("greyPurchaseId") REFERENCES "StockFlowGreyPurchase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockFlowCutting" ADD CONSTRAINT "StockFlowCutting_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockFlowCutting" ADD CONSTRAINT "StockFlowCutting_millReceiptId_fkey" FOREIGN KEY ("millReceiptId") REFERENCES "StockFlowMillReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
