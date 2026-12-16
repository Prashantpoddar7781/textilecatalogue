import express from 'express';
import sharp from 'sharp';
import { PrismaClient } from '@prisma/client';
import { body, validationResult, query } from 'express-validator';
import { authenticateToken, optionalAuth } from '../middleware/auth.js';
import { requireActiveSubscription, requireActiveSubscriptionIfAuthenticated, requireDesignCreationAllowance } from '../middleware/subscription.js';
import {
  DESIGN_LIST_SELECT,
  jpegForDesign,
  persistDesignMedia,
  presentDesign,
  deleteDesignMedia,
  isPublicImageUrl
} from '../utils/designImages.js';
import { r2PublicBaseUrl, isR2Configured } from '../services/r2Storage.js';
import {
  bestSignatureScore,
  queryFingerprintsFromBuffer,
  scheduleDesignFingerprint
} from '../utils/designFingerprint.js';

const router = express.Router();
const prisma = new PrismaClient();

function sendJpeg(res, buffer, contentType = 'image/jpeg') {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Cross-Origin-Resource-Policy', 'cross-origin');
  res.set('Cache-Control', 'public, max-age=86400');
  res.type(contentType || 'image/jpeg');
  res.send(buffer);
}

function isAllowedProxyImageUrl(url) {
  if (!isPublicImageUrl(url)) return false;
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) return false;
    const host = parsed.hostname.toLowerCase();
    if (host.endsWith('.r2.dev') || host.endsWith('.r2.cloudflarestorage.com')) return true;
    if (isR2Configured()) {
      const baseHost = new URL(r2PublicBaseUrl()).hostname.toLowerCase();
      if (host === baseHost) return true;
    }
    // Allow our own API media redirects / absolute API hosts
    if (host.includes('railway.app') || host.includes('localhost') || host.includes('127.0.0.1')) {
      return parsed.pathname.includes('/api/designs/') && parsed.pathname.includes('/media/');
    }
    return false;
  } catch {
    return false;
  }
}

function requestedMaxEdge(req) {
  const maxEdge = Math.round(Number(req.query.max) || 0);
  if (maxEdge >= 320 && maxEdge <= 2048) return maxEdge;
  return 0;
}

async function fitJpeg(buffer, maxEdge) {
  if (!maxEdge) return buffer;
  const image = sharp(buffer, { failOn: 'none' }).rotate();
  const meta = await image.metadata();
  const longest = Math.max(meta.width || 0, meta.height || 0);
  if (longest && longest <= maxEdge && (meta.format || '') === 'jpeg') return buffer;
  return sharp(buffer, { failOn: 'none' })
    .rotate()
    .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer();
}

async function streamRemoteImage(url, res, maxEdge = 0) {
  const response = await fetch(url);
  if (!response.ok) {
    const error = new Error(`Upstream image failed (${response.status})`);
    error.status = 502;
    throw error;
  }
  const contentType = response.headers.get('content-type') || 'image/jpeg';
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!maxEdge) {
    sendJpeg(res, buffer, contentType);
    return;
  }
  sendJpeg(res, await fitJpeg(buffer, maxEdge), 'image/jpeg');
}

/** When the client sends calculatedPrice (e.g. user rounded 103.95 → 104), keep it instead of recomputing from %. */
function resolveAdditionalPriceCalculated(ap, basePriceNum) {
  let fromFormula = basePriceNum;
  if (ap.type === 'percentage') {
    fromFormula = basePriceNum * (1 + ap.value / 100);
  } else if (ap.type === 'fixed') {
    fromFormula = basePriceNum + ap.value;
  }
  const override = ap.calculatedPrice;
  if (override !== undefined && override !== null) {
    const n = typeof override === 'number' ? override : parseFloat(String(override));
    if (Number.isFinite(n)) {
      return n;
    }
  }
  return fromFormula;
}

// Get all designs (with optional auth for user-specific filtering)
router.get('/', optionalAuth, requireActiveSubscriptionIfAuthenticated, async (req, res, next) => {
  try {
    const {
      fabric,
      minPrice,
      maxPrice,
      search,
      sortBy = 'newest',
      page = 1,
      limit = 50
    } = req.query;

    const userId = req.user?.userId;
    const pageNum = parseInt(page);
    const limitNum = parseInt(limit);
    const skip = (pageNum - 1) * limitNum;

    // Build where clause
    const where = {};
    
    if (userId) {
      where.userId = userId;
    }

    const catalogue = req.query.catalogue;
    if (catalogue && catalogue !== 'All') {
      where.catalogueId = catalogue;
    }

    if (fabric && fabric !== 'All') {
      where.fabric = fabric;
    }

    if (minPrice || maxPrice) {
      where.retailPrice = {};
      if (minPrice) where.retailPrice.gte = parseFloat(minPrice);
      if (maxPrice) where.retailPrice.lte = parseFloat(maxPrice);
    }

    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { designCode: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
        { fabric: { contains: search, mode: 'insensitive' } }
      ];
    }

    // Build orderBy
    let orderBy = {};
    switch (sortBy) {
      case 'price-low':
        orderBy = { retailPrice: 'asc' };
        break;
      case 'price-high':
        orderBy = { retailPrice: 'desc' };
        break;
      case 'newest':
      default:
        orderBy = { createdAt: 'desc' };
        break;
    }

    // Get designs and count
    const [designs, total] = await Promise.all([
      prisma.design.findMany({
        where,
        orderBy,
        skip,
        take: limitNum,
        select: DESIGN_LIST_SELECT
      }),
      prisma.design.count({ where })
    ]);

    res.json({
      designs: designs.map((design) => presentDesign(design, { variant: 'list' })),
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum)
      }
    });
  } catch (error) {
    next(error);
  }
});

// Public route used by barcode scan pages
router.get('/public/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const design = await prisma.design.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        image: true,
        designCode: true,
        basePrice: true,
        wholesalePrice: true,
        retailPrice: true,
        fabric: true,
        description: true,
        catalogue: {
          select: { name: true }
        }
      }
    });

    if (!design) {
      return res.status(404).json({ error: 'Design not found' });
    }

    res.json({
      ...presentDesign(design, { variant: 'full' }),
      catalogueName: design.catalogue?.name || null,
      catalogue: undefined
    });
  } catch (error) {
    next(error);
  }
});

// Proxy remote design images (R2) through our API so Android/WebView canvas share works.
// Must be registered before "/:id" so "media-proxy" is not treated as a design id.
router.get('/media-proxy', optionalAuth, async (req, res, next) => {
  try {
    const url = String(req.query.url || '').trim();
    if (!isAllowedProxyImageUrl(url)) {
      return res.status(400).json({ error: 'Invalid image URL' });
    }
    await streamRemoteImage(url, res, requestedMaxEdge(req));
  } catch (error) {
    next(error);
  }
});

router.get('/:id/media/:kind', async (req, res, next) => {
  try {
    const kind = req.params.kind === 'full' ? 'full' : 'thumb';
    const forceProxy = String(req.query.proxy || '') === '1';
    const design = await prisma.design.findUnique({
      where: { id: req.params.id },
      select: kind === 'thumb'
        ? { id: true, imageThumb: true }
        : { id: true, image: true, imageThumb: true, imageFull: true }
    });
    if (!design) {
      return res.status(404).json({ error: 'Design not found' });
    }
    if (kind === 'thumb' && !design.imageThumb) {
      const heavier = await prisma.design.findUnique({
        where: { id: req.params.id },
        select: { image: true, imageThumb: true, imageFull: true }
      });
      if (heavier) Object.assign(design, heavier);
    }

    const preferred = kind === 'full'
      ? (design.imageFull || (isPublicImageUrl(design.image) ? design.image : '') || design.imageThumb)
      : (design.imageThumb || design.imageFull || (isPublicImageUrl(design.image) ? design.image : ''));
    if (isPublicImageUrl(preferred)) {
      res.set('Cache-Control', 'public, max-age=86400');
      if (forceProxy) {
        await streamRemoteImage(preferred, res, requestedMaxEdge(req));
        return;
      }
      return res.redirect(302, preferred);
    }

    const result = await jpegForDesign(design, kind);
    if (result.redirect) {
      if (forceProxy) {
        await streamRemoteImage(result.redirect, res, requestedMaxEdge(req));
        return;
      }
      return res.redirect(302, result.redirect);
    }
    if (kind === 'thumb' && !design.imageThumb && result.buffer) {
      const imageThumb = `data:image/jpeg;base64,${result.buffer.toString('base64')}`;
      prisma.design.update({
        where: { id: design.id },
        data: { imageThumb }
      }).catch(() => {});
    }
    const maxEdge = requestedMaxEdge(req);
    sendJpeg(res, maxEdge ? await fitJpeg(result.buffer, maxEdge) : result.buffer);
  } catch (error) {
    next(error);
  }
});

// Get single design
router.get('/:id', optionalAuth, requireActiveSubscriptionIfAuthenticated, async (req, res, next) => {
  try {
    const { id } = req.params;
    const userId = req.user?.userId;

    const design = await prisma.design.findUnique({
      where: { id },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            firmName: true
          }
        },
        catalogue: {
          select: {
            id: true,
            name: true
          }
        }
      }
    });

    if (!design) {
      return res.status(404).json({ error: 'Design not found' });
    }

    // Only allow users to see their own designs if not public
    if (userId && design.userId !== userId) {
      return res.status(403).json({ error: 'Access denied' });
    }

    res.json(presentDesign(design, { variant: 'full' }));
  } catch (error) {
    next(error);
  }
});

function bufferFromPhoto(value) {
  const match = String(value || '').match(/^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/s);
  if (!match) return null;
  const buffer = Buffer.from(match[1], 'base64');
  if (!buffer.length || buffer.length > 2_000_000) return null;
  return buffer;
}

// Find this user's designs that look like a photo. Runs only when they ask.
router.post('/search-by-photo', authenticateToken, requireActiveSubscriptionIfAuthenticated, async (req, res, next) => {
  try {
    const userId = req.user.userId;
    const buffer = bufferFromPhoto(req.body?.image);
    if (!buffer) {
      return res.status(400).json({ error: 'Choose a photo of the design' });
    }

    const queries = await queryFingerprintsFromBuffer(buffer);
    const signatures = await prisma.designFingerprint.findMany({
      where: { userId },
      select: { designId: true, vector: true }
    });
    const ranked = signatures
      .map((row) => ({ designId: row.designId, score: bestSignatureScore(row.vector, queries) }))
      .filter((row) => row.score >= 0.8)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);

    const pending = await prisma.design.count({
      where: { userId, fingerprint: { is: null } }
    });

    if (!ranked.length) {
      return res.json({ matches: [], pending });
    }

    const designs = await prisma.design.findMany({
      where: { userId, id: { in: ranked.map((row) => row.designId) } },
      select: {
        id: true,
        name: true,
        designCode: true,
        fabric: true,
        description: true,
        color: true,
        imageThumb: true,
        basePrice: true,
        retailPrice: true,
        wholesalePrice: true,
        catalogue: { select: { id: true, name: true } }
      }
    });
    const byId = new Map(designs.map((design) => [design.id, design]));
    const matches = ranked.flatMap((row) => {
      const design = byId.get(row.designId);
      if (!design) return [];
      return [{
        id: design.id,
        name: design.name || 'Design',
        designCode: design.designCode || '',
        fabric: design.fabric || '',
        description: design.description || '',
        color: design.color || '',
        imageThumb: isPublicImageUrl(design.imageThumb) ? design.imageThumb : '',
        catalogueId: design.catalogue?.id || '',
        catalogueName: design.catalogue?.name || '',
        basePrice: design.basePrice ?? design.retailPrice ?? 0,
        score: Math.round(row.score * 100) / 100
      }];
    });

    res.json({ matches, pending });
  } catch (error) {
    next(error);
  }
});

// Create design (requires auth)
router.post('/', authenticateToken, requireDesignCreationAllowance, [
  body('image').notEmpty(),
  body('name').optional().trim(),
  body('basePrice').optional().isFloat({ min: 0 }),
  body('wholesalePrice').optional().isFloat({ min: 0 }),
  body('retailPrice').optional().isFloat({ min: 0 }),
  body('designCode').optional().trim(),
  body('color').optional().trim(),
  body('stockQuantity').optional().isInt(),
  body('stockUnit').optional().isIn(['pcs', 'mtrs']),
  body('pcsPerParcel').optional().isInt({ min: 1 }),
  body('moq').optional().isInt({ min: 0 }),
  body('additionalPrices').optional().isArray(),
  body('costingDetails').optional().isObject(),
  body('aiModels').optional().isArray(),
  body('fabric').notEmpty().trim(),
  body('description').optional().trim(),
  body('catalogueId').optional()
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { image, name, basePrice, wholesalePrice: wsPrice, retailPrice: rtPrice, additionalPrices, costingDetails, aiModels, fabric, description, catalogueId, designCode, color, stockQuantity, stockUnit, pcsPerParcel, moq } = req.body;
    const userId = req.user.userId;

    // Validate that at least one price is provided
    if (!basePrice && !rtPrice && !wsPrice) {
      return res.status(400).json({ error: 'Either basePrice or retailPrice must be provided' });
    }

    // Verify catalogue belongs to user if provided
    if (catalogueId) {
      const catalogue = await prisma.catalogue.findFirst({
        where: { id: catalogueId, userId }
      });
      if (!catalogue) {
        return res.status(400).json({ error: 'Invalid catalogue' });
      }
    }

    // Handle backward compatibility: if basePrice not provided, use retailPrice
    let basePriceNum = basePrice ? parseFloat(basePrice) : (rtPrice ? parseFloat(rtPrice) : 0);
    let wholesalePrice = wsPrice ? parseFloat(wsPrice) : basePriceNum;
    let retailPrice = rtPrice ? parseFloat(rtPrice) : basePriceNum;
    
    // If additionalPrices provided, calculate them (preserve client calculatedPrice when sent)
    const processedAdditionalPrices = additionalPrices
      ? additionalPrices.map((ap) => ({
          name: ap.name,
          type: ap.type,
          value: ap.value,
          calculatedPrice: resolveAdditionalPriceCalculated(ap, basePriceNum)
        }))
      : null;

    const created = await prisma.design.create({
      data: {
        userId,
        name: name?.trim() || `Design ${new Date().toISOString()}`,
        catalogueId: catalogueId || null,
        image: isPublicImageUrl(image) ? image : 'uploading',
        designCode: designCode || null,
        color: color || null,
        stockQuantity: stockQuantity !== undefined ? parseInt(stockQuantity, 10) : 1000,
        stockUnit: stockUnit === 'mtrs' ? 'mtrs' : 'pcs',
        pcsPerParcel: pcsPerParcel !== undefined ? parseInt(pcsPerParcel, 10) : null,
        moq: moq !== undefined ? parseInt(moq, 10) : null,
        basePrice: basePriceNum,
        additionalPrices: processedAdditionalPrices,
        costingDetails: costingDetails || null,
        aiModels: null,
        wholesalePrice, // For backward compatibility
        retailPrice, // For backward compatibility
        fabric,
        description: description || null
      }
    });

    try {
      const media = await persistDesignMedia({
        userId,
        designId: created.id,
        image,
        aiModels: Array.isArray(aiModels) && aiModels.length > 0 ? aiModels : undefined
      });
      const design = await prisma.design.update({
        where: { id: created.id },
        data: {
          image: media.image || image,
          imageThumb: media.imageThumb || undefined,
          imageFull: media.imageFull || undefined,
          aiModels: media.aiModels !== undefined
            ? media.aiModels
            : (Array.isArray(aiModels) && aiModels.length > 0 ? aiModels : null)
        },
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              firmName: true
            }
          },
          catalogue: {
            select: {
              id: true,
              name: true
            }
          }
        }
      });

      scheduleDesignFingerprint(design.id);
      res.status(201).json(presentDesign(design, { variant: 'full' }));
    } catch (error) {
      await prisma.design.delete({ where: { id: created.id } }).catch(() => {});
      throw error;
    }
  } catch (error) {
    next(error);
  }
});

// Update design (requires auth, owner only)
router.put('/:id', authenticateToken, requireActiveSubscription, [
  body('basePrice').optional().isFloat({ min: 0 }),
  body('wholesalePrice').optional().isFloat({ min: 0 }),
  body('retailPrice').optional().isFloat({ min: 0 }),
  body('designCode').optional().trim(),
  body('color').optional().trim(),
  body('stockQuantity').optional().isInt({ min: 0 }),
  body('stockUnit').optional().isIn(['pcs', 'mtrs']),
  body('pcsPerParcel').optional().isInt({ min: 1 }),
  body('moq').optional().isInt({ min: 0 }),
  body('additionalPrices').optional().isArray(),
  body('costingDetails').optional().isObject(),
  body('aiModels').optional().isArray(),
  body('fabric').optional().notEmpty().trim(),
  body('description').optional().trim()
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { id } = req.params;
    const userId = req.user.userId;

    // Check ownership
    const existing = await prisma.design.findUnique({
      where: { id }
    });

    if (!existing) {
      return res.status(404).json({ error: 'Design not found' });
    }

    if (existing.userId !== userId) {
      return res.status(403).json({ error: 'Access denied' });
    }

    // Verify catalogue belongs to user if provided
    if (req.body.catalogueId) {
      const catalogue = await prisma.catalogue.findFirst({
        where: { id: req.body.catalogueId, userId }
      });
      if (!catalogue) {
        return res.status(400).json({ error: 'Invalid catalogue' });
      }
    }

    // Update
    const updateData = {};
    if (req.body.name !== undefined) updateData.name = req.body.name?.trim() || null;
    if (req.body.fabric !== undefined) updateData.fabric = req.body.fabric;
    if (req.body.description !== undefined) updateData.description = req.body.description;
    if (req.body.catalogueId !== undefined) updateData.catalogueId = req.body.catalogueId || null;
    if (req.body.designCode !== undefined) updateData.designCode = req.body.designCode || null;
    if (req.body.color !== undefined) updateData.color = req.body.color || null;
    if (req.body.stockQuantity !== undefined) updateData.stockQuantity = parseInt(req.body.stockQuantity, 10);
    if (req.body.stockUnit !== undefined) updateData.stockUnit = req.body.stockUnit === 'mtrs' ? 'mtrs' : 'pcs';
    if (req.body.pcsPerParcel !== undefined) updateData.pcsPerParcel = req.body.pcsPerParcel ? parseInt(req.body.pcsPerParcel, 10) : null;
    if (req.body.moq !== undefined) updateData.moq = req.body.moq ? parseInt(req.body.moq, 10) : null;
    
    // Handle pricing updates with backward compatibility
    if (req.body.basePrice !== undefined) {
      const basePriceNum = parseFloat(req.body.basePrice);
      updateData.basePrice = basePriceNum;
      if (!req.body.wholesalePrice) updateData.wholesalePrice = basePriceNum;
      if (!req.body.retailPrice) updateData.retailPrice = basePriceNum;
    } else if (req.body.retailPrice !== undefined) {
      // Backward compatibility: if only retailPrice provided, use it as basePrice
      const retailPriceNum = parseFloat(req.body.retailPrice);
      updateData.basePrice = retailPriceNum;
      updateData.retailPrice = retailPriceNum;
      if (!req.body.wholesalePrice) updateData.wholesalePrice = retailPriceNum;
    }
    
    if (req.body.wholesalePrice !== undefined) {
      updateData.wholesalePrice = parseFloat(req.body.wholesalePrice);
    }
    if (req.body.retailPrice !== undefined) {
      updateData.retailPrice = parseFloat(req.body.retailPrice);
    }
    
    if (req.body.additionalPrices !== undefined) {
      const basePriceNum = updateData.basePrice ?? existing.basePrice ?? existing.retailPrice ?? 0;
      const processedAdditionalPrices = req.body.additionalPrices.map((ap) => ({
        name: ap.name,
        type: ap.type,
        value: ap.value,
        calculatedPrice: resolveAdditionalPriceCalculated(ap, basePriceNum)
      }));
      updateData.additionalPrices = processedAdditionalPrices;
    }
    if (req.body.costingDetails !== undefined) {
      updateData.costingDetails = req.body.costingDetails || null;
    }
    if (req.body.image !== undefined || req.body.aiModels !== undefined) {
      const media = await persistDesignMedia({
        userId,
        designId: id,
        image: req.body.image,
        aiModels: req.body.aiModels,
        previous: existing
      });
      Object.assign(updateData, media);
    }

    const design = await prisma.design.update({
      where: { id },
      data: updateData,
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            firmName: true
          }
        },
        catalogue: {
          select: {
            id: true,
            name: true
          }
        }
      }
    });

    if (req.body.image !== undefined) scheduleDesignFingerprint(design.id);
    res.json(presentDesign(design, { variant: 'full' }));
  } catch (error) {
    next(error);
  }
});

// Delete design (requires auth, owner only)
router.delete('/:id', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const { id } = req.params;
    const userId = req.user.userId;

    // Check ownership
    const design = await prisma.design.findUnique({
      where: { id }
    });

    if (!design) {
      return res.status(404).json({ error: 'Design not found' });
    }

    if (design.userId !== userId) {
      return res.status(403).json({ error: 'Access denied' });
    }

    await deleteDesignMedia(design);
    await prisma.design.delete({
      where: { id }
    });

    res.json({ message: 'Design deleted successfully' });
  } catch (error) {
    next(error);
  }
});

// Fabrics this user typed on upload. Blank and the automatic "Unknown" placeholder stay off the filter.
router.get('/meta/fabrics', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const rows = await prisma.design.findMany({
      where: { userId: req.user.userId },
      select: { fabric: true },
      distinct: ['fabric']
    });
    const seen = new Map();
    for (const row of rows) {
      const name = String(row.fabric || '').trim();
      if (!name || name.toLowerCase() === 'unknown') continue;
      const key = name.toLowerCase();
      if (!seen.has(key)) seen.set(key, name);
    }
    const fabrics = [...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    res.json({ fabrics });
  } catch (error) {
    next(error);
  }
});

// Get unique catalogues (for filter)
router.get('/meta/catalogues', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const userId = req.user.userId;
    const catalogues = await prisma.catalogue.findMany({
      where: { userId },
      select: {
        id: true,
        name: true
      },
      orderBy: { name: 'asc' }
    });

    res.json({ catalogues });
  } catch (error) {
    next(error);
  }
});

export default router;

