import express from 'express';
import { authenticateToken } from '../middleware/auth.js';
import { requireActiveSubscription } from '../middleware/subscription.js';
import { listPrintRange, listPrintSeries, loadPrintDocuments } from '../utils/printVouchers.js';

const router = express.Router();

router.get('/series', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    res.json({ series: listPrintSeries() });
  } catch (error) {
    next(error);
  }
});

router.get('/range', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const result = await listPrintRange(req.user.userId, {
      series: req.query.series,
      from: req.query.from,
      to: req.query.to,
      year: req.query.year
    });
    res.json(result);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
});

router.get('/documents', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const ids = String(req.query.ids || '')
      .split(',')
      .map(id => id.trim())
      .filter(Boolean);
    const result = await loadPrintDocuments(req.user.userId, {
      series: req.query.series,
      from: req.query.from,
      to: req.query.to,
      year: req.query.year,
      ids
    });
    res.json(result);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
});

export default router;
