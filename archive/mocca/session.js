import { sai288Bare, hexDecode, toHex } from '../lib/sai288.js';
import { randomBytes } from 'crypto';
import { redis } from '../lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const body = req.body || {};
  if (!body.address || !body.anchor) return res.status(400).json({ error: 'Missing fields.' });
  const address = String(body.address).trim().toUpperCase();
  const failKey = 'consultant:fail:' + address;
  const fails = parseInt((await redis.get(failKey)) || '0');
  if (fails >= 10) return res.status(429).json({ error: 'Terlalu banyak percobaan. Coba lagi 10 menit.' });
  const stored = await redis.get('consultant:verifier:' + address);
  const seed = hexDecode(String(body.anchor));
  const ok = stored && seed.length === 36 && toHex(sai288Bare(seed)) === stored;
  if (!ok) {
    await redis.incr(failKey);
    await redis.expire(failKey, 600);
    return res.status(401).json({ error: 'Alamat atau Anchor Key salah.' });
  }
  const token = randomBytes(24).toString('hex');
  await redis.set('consultant:session:' + token, address, { ex: 2592000 });
  return res.status(200).json({ success: true, token });
}
