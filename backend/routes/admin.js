import crypto from 'crypto';
import express from 'express';
import { PrismaClient } from '@prisma/client';
import { getSubscriptionSnapshot } from '../middleware/subscription.js';

const router = express.Router();
const prisma = new PrismaClient();
const PIN = process.env.ADMIN_DASHBOARD_PIN || '7781';
const failures = new Map();

function pinMatches(given) {
  const attempt = Buffer.from(String(given || ''));
  const expected = Buffer.from(PIN);
  if (attempt.length !== expected.length) return false;
  return crypto.timingSafeEqual(attempt, expected);
}

function clientKey(req) {
  return String(req.headers['x-forwarded-for'] || req.ip || 'local').split(',')[0].trim();
}

function tooManyAttempts(key) {
  const row = failures.get(key);
  if (!row) return false;
  if (row.until && row.until > Date.now()) return true;
  if (row.until && row.until <= Date.now()) failures.delete(key);
  return false;
}

function noteFailure(key) {
  const row = failures.get(key) || { count: 0, until: 0 };
  row.count += 1;
  if (row.count >= 5) {
    row.until = Date.now() + 15 * 60 * 1000;
    row.count = 0;
  }
  failures.set(key, row);
}

function indiaDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  }).format(date);
}

function monthStartIndia() {
  const stamp = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
  return new Date(`${stamp.slice(0, 7)}-01T00:00:00+05:30`);
}

function accessOf(user, snapshot) {
  if (snapshot.isFree) {
    return { access: 'Free', endsOn: null, endsLabel: 'No end date' };
  }
  if (snapshot.isPaidActive || (user.subscriptionEndsAt && new Date(user.subscriptionEndsAt) > new Date() && ['active', 'cancelled'].includes(user.subscriptionStatus || ''))) {
    const endsOn = user.subscriptionEndsAt ? new Date(user.subscriptionEndsAt).toISOString() : null;
    return {
      access: user.subscriptionStatus === 'cancelled' ? 'Ending' : 'Active',
      endsOn,
      endsLabel: endsOn ? indiaDate(endsOn) : 'No end date'
    };
  }
  if (snapshot.isFreeDesignAllowanceActive) {
    return {
      access: 'Free allowance',
      endsOn: null,
      endsLabel: `${snapshot.freeDesignsRemaining} of ${snapshot.freeDesignLimit} left`
    };
  }
  return {
    access: 'Stopped',
    endsOn: user.subscriptionEndsAt ? new Date(user.subscriptionEndsAt).toISOString() : null,
    endsLabel: user.subscriptionEndsAt ? indiaDate(user.subscriptionEndsAt) : 'No plan'
  };
}

router.post('/users', async (req, res, next) => {
  try {
    const key = clientKey(req);
    if (tooManyAttempts(key)) {
      return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
    }
    if (!pinMatches(req.body?.pin)) {
      noteFailure(key);
      return res.status(401).json({ error: 'Wrong PIN' });
    }
    failures.delete(key);

    const users = await prisma.user.findMany({
      where: { designs: { some: {} } },
      select: {
        id: true,
        email: true,
        name: true,
        firmName: true,
        createdAt: true,
        subscriptionStatus: true,
        subscriptionPlan: true,
        subscriptionEndsAt: true,
        subscriptionSource: true,
        freeOverride: true,
        trialEndsAt: true,
        _count: { select: { designs: true, catalogues: true } },
        designs: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { createdAt: true }
        }
      }
    });

    const monthCounts = users.length
      ? await prisma.design.groupBy({
        by: ['userId'],
        where: { createdAt: { gte: monthStartIndia() }, userId: { in: users.map(user => user.id) } },
        _count: { _all: true }
      })
      : [];
    const monthByUser = new Map(monthCounts.map(row => [row.userId, row._count._all]));

    const rows = users
      .map(user => {
        const designCount = user._count.designs;
        const snapshot = getSubscriptionSnapshot(user, designCount);
        const access = accessOf(user, snapshot);
        const lastUpload = user.designs[0]?.createdAt || null;
        return {
          id: user.id,
          name: user.name || '',
          firmName: user.firmName || '',
          email: user.email,
          designCount,
          designsThisMonth: monthByUser.get(user.id) || 0,
          catalogueCount: user._count.catalogues,
          joinedOn: indiaDate(user.createdAt),
          lastUploadOn: indiaDate(lastUpload),
          plan: snapshot.plan,
          access: access.access,
          endsOn: access.endsOn,
          endsLabel: access.endsLabel
        };
      })
      .sort((left, right) => right.designCount - left.designCount || left.firmName.localeCompare(right.firmName));

    const endingSoon = rows.filter(row => {
      if (!row.endsOn) return false;
      const days = (new Date(row.endsOn).getTime() - Date.now()) / (1000 * 60 * 60 * 24);
      return days >= 0 && days <= 15;
    }).length;

    res.json({
      generatedOn: indiaDate(new Date()),
      summary: {
        accounts: rows.length,
        designs: rows.reduce((sum, row) => sum + row.designCount, 0),
        designsThisMonth: rows.reduce((sum, row) => sum + row.designsThisMonth, 0),
        active: rows.filter(row => row.access === 'Active' || row.access === 'Free' || row.access === 'Ending').length,
        endingSoon
      },
      users: rows
    });
  } catch (error) {
    next(error);
  }
});

export default router;
