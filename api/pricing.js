import { redis } from '../lib/config.js';

const TIERS = [
  { days: 0,  price: 120000 },
  { days: 30, price: 240000 },
  { days: 60, price: 480000 },
  { days: 90, price: 960000 },
];

const IDR_PER_BTC = 1600000000;

export async function getCurrentPrice() {
  const firstPaidRaw = await redis.get('sundies:first_paid_at');
  const completedCount = await redis.get('sundies:completed_count');
  if (!firstPaidRaw) return { price: 120000, tier: 0 };
  const firstPaidAt = parseInt(firstPaidRaw);
  const daysSince = (Date.now() - firstPaidAt) / (1000 * 60 * 60 * 24);
  let tier = TIERS[0];
  for (const t of TIERS) { if (daysSince >= t.days) tier = t; }
  if (parseInt(completedCount || '0') >= 100) {
    tier = { days: tier.days, price: Math.max(tier.price, 240000) };
  }
  return { price: tier.price, tier: TIERS.indexOf(tier), daysSince: Math.floor(daysSince) };
}

export function toSatoshi(idr) {
  return Math.floor((idr / IDR_PER_BTC) * 100000000 * 0.95);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const p = await getCurrentPrice();
  return res.status(200).json({ success: true, ...p, satoshi: toSatoshi(p.price) });
}
