import sharp from 'sharp';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const GRID = 16;
const VECTOR_LENGTH = GRID * GRID * 3;

const pendingIds = new Set();
const skippedIds = new Set();
let pumping = false;
let backfillStarted = false;
let failures = 0;

function normalizeGrid(data) {
  const values = new Float64Array(VECTOR_LENGTH);
  for (let i = 0; i < VECTOR_LENGTH; i += 1) values[i] = data[i] / 255;

  let norm = 0;
  for (let i = 0; i < VECTOR_LENGTH; i += 1) norm += values[i] * values[i];
  norm = Math.sqrt(norm) || 1;
  const vector = new Array(VECTOR_LENGTH);
  for (let i = 0; i < VECTOR_LENGTH; i += 1) {
    vector[i] = Math.round((values[i] / norm) * 10000) / 10000;
  }
  return vector;
}

async function gridFromPipeline(pipeline) {
  const { data } = await pipeline
    .resize(GRID, GRID, { fit: 'cover' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (!data || data.length < VECTOR_LENGTH) throw new Error('Photo could not be read');
  return normalizeGrid(data);
}

/** One compact signature of the photo. Lighting is normalised so a new picture can still match. */
export async function fingerprintFromBuffer(buffer) {
  const base = sharp(buffer, { failOn: 'none' }).rotate();
  return gridFromPipeline(base.clone());
}

/** A few framings of the photo the user just took. Stored designs keep a single signature. */
export async function queryFingerprintsFromBuffer(buffer) {
  const rotated = sharp(buffer, { failOn: 'none' }).rotate();
  const full = await gridFromPipeline(rotated.clone());
  const flipped = await gridFromPipeline(rotated.clone().flop());
  let center = full;
  try {
    const meta = await sharp(buffer, { failOn: 'none' }).rotate().metadata();
    const width = meta.width || 0;
    const height = meta.height || 0;
    if (width > 4 && height > 4) {
      const cropWidth = Math.max(1, Math.round(width * 0.72));
      const cropHeight = Math.max(1, Math.round(height * 0.72));
      center = await gridFromPipeline(
        sharp(buffer, { failOn: 'none' }).rotate().extract({
          left: Math.floor((width - cropWidth) / 2),
          top: Math.floor((height - cropHeight) / 2),
          width: cropWidth,
          height: cropHeight
        })
      );
    }
  } catch {
    center = full;
  }
  return [full, center, flipped];
}

export function bestSignatureScore(stored, queries) {
  if (!Array.isArray(stored) || stored.length !== VECTOR_LENGTH) return -1;
  let best = -1;
  for (const query of queries) {
    if (!Array.isArray(query) || query.length !== VECTOR_LENGTH) continue;
    let dot = 0;
    for (let i = 0; i < VECTOR_LENGTH; i += 1) dot += stored[i] * query[i];
    if (dot > best) best = dot;
  }
  return best;
}

function imageSource(design) {
  const candidates = [design?.imageThumb, design?.imageFull, design?.image];
  for (const value of candidates) {
    const src = String(value || '').trim();
    if (!src || src === 'uploading') continue;
    if (src.startsWith('http') || src.startsWith('data:image')) return src;
  }
  return '';
}

async function loadImageBuffer(src) {
  if (src.startsWith('data:image')) {
    const match = src.match(/^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/s);
    if (!match) return null;
    return Buffer.from(match[1], 'base64');
  }
  const response = await fetch(src, { signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(`Image ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function indexDesign(designId) {
  const design = await prisma.design.findUnique({
    where: { id: designId },
    select: {
      id: true,
      userId: true,
      imageThumb: true,
      imageFull: true,
      image: true
    }
  });
  if (!design) return;
  const src = imageSource(design);
  if (!src) {
    skippedIds.add(design.id);
    return;
  }
  const buffer = await loadImageBuffer(src);
  if (!buffer?.length) {
    skippedIds.add(design.id);
    return;
  }
  const vector = await fingerprintFromBuffer(buffer);
  await prisma.designFingerprint.upsert({
    where: { designId: design.id },
    create: { designId: design.id, userId: design.userId, vector },
    update: { userId: design.userId, vector }
  });
}

async function indexOneMissing() {
  const design = await prisma.design.findFirst({
    where: {
      fingerprint: { is: null },
      ...(skippedIds.size ? { id: { notIn: [...skippedIds] } } : {})
    },
    select: { id: true },
    orderBy: { createdAt: 'asc' }
  });
  if (!design) return false;
  try {
    await indexDesign(design.id);
  } catch (error) {
    skippedIds.add(design.id);
    console.error('Design photo index skipped', design.id, error?.message || error);
  }
  return true;
}

async function step() {
  try {
    const queued = pendingIds.values().next().value;
    if (queued) {
      pendingIds.delete(queued);
      await indexDesign(queued);
      failures = 0;
      setTimeout(() => { void step(); }, 250);
      return;
    }
    const more = await indexOneMissing();
    failures = 0;
    if (more) {
      setTimeout(() => { void step(); }, 2500);
      return;
    }
  } catch (error) {
    failures += 1;
    if (failures <= 3) console.error('Design photo index:', error?.message || error);
    setTimeout(() => { void step(); }, 8000);
    return;
  }
  pumping = false;
}

function kick(delayMs = 0) {
  if (pumping) return;
  pumping = true;
  setTimeout(() => { void step(); }, delayMs);
}

/** After a design is saved. Does not run inside the save request. */
export function scheduleDesignFingerprint(designId) {
  if (!designId) return;
  pendingIds.add(String(designId));
  kick(400);
}

/**
 * Existing designs are signed one at a time, well after startup.
 * Catalogue, order and ERP requests never wait on this.
 */
export function startDesignFingerprintBackfill() {
  if (backfillStarted) return;
  backfillStarted = true;
  setTimeout(() => kick(), 120000);
}
