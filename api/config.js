import { Redis } from '@upstash/redis';

export const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN,
});

export const OWNER_SAI288 = process.env.OWNER_SAI288 || '';
export const STORE_PRICE_IDR = 120000;
export const COMMISSION_RATE = 0.08;

export function genId(len = 12) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  for (let i = 0; i < len; i++) id += chars[Math.floor(Math.random() * chars.length)];
  return id;
}

export async function getBtcAddresses() {
  const raw = await redis.get('sundies:btc_addresses');
  return raw ? JSON.parse(raw) : [];
}

export async function getOwnerBtcAddress() {
  const addrs = await getBtcAddresses();
  return addrs.find(a => a.isOwner) || null;
}
