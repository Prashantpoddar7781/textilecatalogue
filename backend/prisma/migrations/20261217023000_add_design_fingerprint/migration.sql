-- Photo-search signatures live in their own table so design lists do not load them.
CREATE TABLE IF NOT EXISTS "DesignFingerprint" (
    "designId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "vector" DOUBLE PRECISION[] NOT NULL DEFAULT ARRAY[]::DOUBLE PRECISION[],
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DesignFingerprint_pkey" PRIMARY KEY ("designId")
);

CREATE INDEX IF NOT EXISTS "DesignFingerprint_userId_idx" ON "DesignFingerprint"("userId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'DesignFingerprint_designId_fkey'
  ) THEN
    ALTER TABLE "DesignFingerprint"
      ADD CONSTRAINT "DesignFingerprint_designId_fkey"
      FOREIGN KEY ("designId") REFERENCES "Design"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
