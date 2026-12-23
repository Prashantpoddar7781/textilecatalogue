import express from 'express';
import { PrismaClient } from '@prisma/client';
import { authenticateToken } from '../middleware/auth.js';
import { requireActiveSubscription } from '../middleware/subscription.js';
import { buildCashBook } from '../utils/cashBook.js';

const router = express.Router();
const prisma = new PrismaClient();

router.get('/cash-book', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const report = await buildCashBook(prisma, req.user.userId, {
      fromDate: req.query.fromDate ? String(req.query.fromDate) : null,
      toDate: req.query.toDate ? String(req.query.toDate) : null
    });
    res.json(report);
  } catch (error) {
    next(error);
  }
});

export default router;
