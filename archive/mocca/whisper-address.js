import { ratchetNew, sai288Odd, sai288Even, sai288Bare, toHex } from '../lib/sai288.js';
import { randomBytes } from 'crypto';
import { redis } from '../lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const timestamp = Date.now();
  const seed = new Uint8Array(randomBytes(36));
  let result = null;
  let keyType = 'odd';
  for (let t = 0; t < 20 && !result; t++) {
    const msg = new Uint8Array(randomBytes(36));
    const st = ratchetNew(seed, timestamp);
    result = sai288Odd(msg, st, timestamp);
    keyType = 'odd';
    if (!result) { result = sai288Even(msg, st, timestamp); keyType = 'even'; }
  }
  if (!result) return res.status(500).json({ error: 'Gagal membuat alamat. Coba lagi.' });
  const address = toHex(result);
  const verifier = toHex(sai288Bare(seed));
  const token = randomBytes(24).toString('hex');
  await redis.set('consultant:verifier:' + address, verifier);
  await redis.set('consultant:session:' + token, address, { ex: 2592000 });
  return res.status(200).json({ success: true, address, keyType, anchor: toHex(seed), token });
}
