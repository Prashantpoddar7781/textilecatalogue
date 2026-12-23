-- Haste, transport, parcel labels, and opening stock from the Empire backup.
CREATE TABLE IF NOT EXISTS "HasteMaster" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "haste" TEXT NOT NULL,
    "brokerName" TEXT,
    "place" TEXT,
    "transportName" TEXT,
    "address1" TEXT,
    "address2" TEXT,
    "phone1" TEXT,
    "phone2" TEXT,
    "mobile" TEXT,
    "contact" TEXT,
    "email" TEXT,
    "pincode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "HasteMaster_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "TransportMaster" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "transport" TEXT NOT NULL,
    "contact" TEXT,
    "phone1" TEXT,
    "phone2" TEXT,
    "mobile" TEXT,
    "transporterId" TEXT,
    "transportMode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TransportMaster_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ParcelLabel" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "partyName" TEXT NOT NULL,
    "address" TEXT,
    "city" TEXT,
    "phone" TEXT,
    "extra" TEXT,
    "line6" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ParcelLabel_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "OpeningStock" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "itemName" TEXT NOT NULL,
    "packing" TEXT,
    "stockType" TEXT NOT NULL DEFAULT 'FINISH',
    "pcs" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "mts" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "rate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "stockValue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "asOfDate" TIMESTAMP(3) NOT NULL,
    "remarks" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OpeningStock_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "HasteMaster_userId_idx" ON "HasteMaster"("userId");
CREATE INDEX IF NOT EXISTS "HasteMaster_haste_idx" ON "HasteMaster"("haste");
CREATE INDEX IF NOT EXISTS "TransportMaster_userId_idx" ON "TransportMaster"("userId");
CREATE INDEX IF NOT EXISTS "TransportMaster_transport_idx" ON "TransportMaster"("transport");
CREATE INDEX IF NOT EXISTS "ParcelLabel_userId_idx" ON "ParcelLabel"("userId");
CREATE INDEX IF NOT EXISTS "ParcelLabel_partyName_idx" ON "ParcelLabel"("partyName");
CREATE INDEX IF NOT EXISTS "OpeningStock_userId_idx" ON "OpeningStock"("userId");
CREATE INDEX IF NOT EXISTS "OpeningStock_stockType_idx" ON "OpeningStock"("stockType");

DO $$ BEGIN
  ALTER TABLE "HasteMaster" ADD CONSTRAINT "HasteMaster_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "TransportMaster" ADD CONSTRAINT "TransportMaster_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "ParcelLabel" ADD CONSTRAINT "ParcelLabel_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "OpeningStock" ADD CONSTRAINT "OpeningStock_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
