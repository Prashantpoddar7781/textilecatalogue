import express from 'express';
import { PrismaClient } from '@prisma/client';
import { authenticateToken } from '../middleware/auth.js';
import { requireActiveSubscription } from '../middleware/subscription.js';

const router = express.Router();
const prisma = new PrismaClient();
const guard = [authenticateToken, requireActiveSubscription];

const text = (value, max = 200) => {
  const out = String(value || '').trim();
  return out ? out.slice(0, max) : null;
};

function hasteData(body) {
  const haste = text(body.haste, 160);
  if (!haste) {
    const error = new Error('Haste name is required');
    error.status = 400;
    throw error;
  }
  return {
    haste,
    brokerName: text(body.brokerName, 160),
    place: text(body.place, 80),
    transportName: text(body.transportName, 160),
    address1: text(body.address1, 160),
    address2: text(body.address2, 160),
    phone1: text(body.phone1, 40),
    phone2: text(body.phone2, 40),
    mobile: text(body.mobile, 40),
    contact: text(body.contact, 80),
    email: text(body.email, 120),
    pincode: text(body.pincode, 20)
  };
}

function transportData(body) {
  const transport = text(body.transport, 160);
  if (!transport) {
    const error = new Error('Transport name is required');
    error.status = 400;
    throw error;
  }
  return {
    transport,
    contact: text(body.contact, 80),
    phone1: text(body.phone1, 40),
    phone2: text(body.phone2, 40),
    mobile: text(body.mobile, 40),
    transporterId: text(body.transporterId, 20),
    transportMode: text(body.transportMode, 20)
  };
}

function labelData(body) {
  const partyName = text(body.partyName, 160);
  if (!partyName) {
    const error = new Error('Party name is required');
    error.status = 400;
    throw error;
  }
  return {
    partyName,
    address: text(body.address, 200),
    city: text(body.city, 80),
    phone: text(body.phone, 40),
    extra: text(body.extra, 120),
    line6: text(body.line6, 120)
  };
}

function openingData(body) {
  const itemName = text(body.itemName, 160);
  if (!itemName) {
    const error = new Error('Item name is required');
    error.status = 400;
    throw error;
  }
  const asOfDate = body.asOfDate ? new Date(body.asOfDate) : new Date();
  if (Number.isNaN(asOfDate.getTime())) {
    const error = new Error('Opening date is required');
    error.status = 400;
    throw error;
  }
  return {
    itemName,
    packing: text(body.packing, 40),
    stockType: (text(body.stockType, 20) || 'FINISH').toUpperCase(),
    pcs: Number(body.pcs) || 0,
    mts: Number(body.mts) || 0,
    rate: Number(body.rate) || 0,
    stockValue: Number(body.stockValue) || 0,
    asOfDate,
    remarks: text(body.remarks, 80)
  };
}

router.get('/haste', ...guard, async (req, res, next) => {
  try {
    const rows = await prisma.hasteMaster.findMany({
      where: { userId: req.user.userId },
      orderBy: { haste: 'asc' }
    });
    res.json({ rows });
  } catch (error) { next(error); }
});

router.post('/haste', ...guard, async (req, res, next) => {
  try {
    const row = await prisma.hasteMaster.create({ data: { userId: req.user.userId, ...hasteData(req.body) } });
    res.status(201).json({ row });
  } catch (error) { next(error); }
});

router.put('/haste/:id', ...guard, async (req, res, next) => {
  try {
    const existing = await prisma.hasteMaster.findFirst({ where: { id: req.params.id, userId: req.user.userId } });
    if (!existing) return res.status(404).json({ error: 'Haste not found' });
    const row = await prisma.hasteMaster.update({ where: { id: existing.id }, data: hasteData(req.body) });
    res.json({ row });
  } catch (error) { next(error); }
});

router.delete('/haste/:id', ...guard, async (req, res, next) => {
  try {
    const existing = await prisma.hasteMaster.findFirst({ where: { id: req.params.id, userId: req.user.userId } });
    if (!existing) return res.status(404).json({ error: 'Haste not found' });
    await prisma.hasteMaster.delete({ where: { id: existing.id } });
    res.json({ success: true });
  } catch (error) { next(error); }
});

router.get('/transport', ...guard, async (req, res, next) => {
  try {
    const rows = await prisma.transportMaster.findMany({
      where: { userId: req.user.userId },
      orderBy: { transport: 'asc' }
    });
    res.json({ rows });
  } catch (error) { next(error); }
});

router.post('/transport', ...guard, async (req, res, next) => {
  try {
    const row = await prisma.transportMaster.create({ data: { userId: req.user.userId, ...transportData(req.body) } });
    res.status(201).json({ row });
  } catch (error) { next(error); }
});

router.put('/transport/:id', ...guard, async (req, res, next) => {
  try {
    const existing = await prisma.transportMaster.findFirst({ where: { id: req.params.id, userId: req.user.userId } });
    if (!existing) return res.status(404).json({ error: 'Transport not found' });
    const row = await prisma.transportMaster.update({ where: { id: existing.id }, data: transportData(req.body) });
    res.json({ row });
  } catch (error) { next(error); }
});

router.delete('/transport/:id', ...guard, async (req, res, next) => {
  try {
    const existing = await prisma.transportMaster.findFirst({ where: { id: req.params.id, userId: req.user.userId } });
    if (!existing) return res.status(404).json({ error: 'Transport not found' });
    await prisma.transportMaster.delete({ where: { id: existing.id } });
    res.json({ success: true });
  } catch (error) { next(error); }
});

router.get('/labels', ...guard, async (req, res, next) => {
  try {
    const rows = await prisma.parcelLabel.findMany({
      where: { userId: req.user.userId },
      orderBy: { partyName: 'asc' }
    });
    res.json({ rows });
  } catch (error) { next(error); }
});

router.post('/labels', ...guard, async (req, res, next) => {
  try {
    const row = await prisma.parcelLabel.create({ data: { userId: req.user.userId, ...labelData(req.body) } });
    res.status(201).json({ row });
  } catch (error) { next(error); }
});

router.put('/labels/:id', ...guard, async (req, res, next) => {
  try {
    const existing = await prisma.parcelLabel.findFirst({ where: { id: req.params.id, userId: req.user.userId } });
    if (!existing) return res.status(404).json({ error: 'Label not found' });
    const row = await prisma.parcelLabel.update({ where: { id: existing.id }, data: labelData(req.body) });
    res.json({ row });
  } catch (error) { next(error); }
});

router.delete('/labels/:id', ...guard, async (req, res, next) => {
  try {
    const existing = await prisma.parcelLabel.findFirst({ where: { id: req.params.id, userId: req.user.userId } });
    if (!existing) return res.status(404).json({ error: 'Label not found' });
    await prisma.parcelLabel.delete({ where: { id: existing.id } });
    res.json({ success: true });
  } catch (error) { next(error); }
});

router.get('/opening-stock', ...guard, async (req, res, next) => {
  try {
    const rows = await prisma.openingStock.findMany({
      where: { userId: req.user.userId },
      orderBy: [{ stockType: 'asc' }, { itemName: 'asc' }]
    });
    res.json({ rows });
  } catch (error) { next(error); }
});

router.post('/opening-stock', ...guard, async (req, res, next) => {
  try {
    const row = await prisma.openingStock.create({ data: { userId: req.user.userId, ...openingData(req.body) } });
    res.status(201).json({ row });
  } catch (error) { next(error); }
});

router.put('/opening-stock/:id', ...guard, async (req, res, next) => {
  try {
    const existing = await prisma.openingStock.findFirst({ where: { id: req.params.id, userId: req.user.userId } });
    if (!existing) return res.status(404).json({ error: 'Opening stock not found' });
    const row = await prisma.openingStock.update({ where: { id: existing.id }, data: openingData(req.body) });
    res.json({ row });
  } catch (error) { next(error); }
});

router.delete('/opening-stock/:id', ...guard, async (req, res, next) => {
  try {
    const existing = await prisma.openingStock.findFirst({ where: { id: req.params.id, userId: req.user.userId } });
    if (!existing) return res.status(404).json({ error: 'Opening stock not found' });
    await prisma.openingStock.delete({ where: { id: existing.id } });
    res.json({ success: true });
  } catch (error) { next(error); }
});

export default router;
