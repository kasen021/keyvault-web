import { sai288Odd, sai288Even, toHex } from './sai288.js';
import { randomBytes } from 'crypto';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const timestamp = Date.now();
  const seed = new Uint8Array(randomBytes(36));
  const msg = new Uint8Array(randomBytes(36));

  let result = sai288Odd(msg, seed, timestamp);
  let keyType = 'odd';
  if (!result) {
    result = sai288Even(msg, seed, timestamp);
    keyType = 'even';
  }
  if (!result) return res.status(500).json({ error: 'Failed to generate address. Try again.' });

  const address = 'KV' + toHex(result);
  const anchorHex = toHex(seed);

  return res.status(200).json({ success: true, address, keyType, anchor: anchorHex });
}
