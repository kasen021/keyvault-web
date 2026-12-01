import { sai288Odd, sai288Even, toHex } from './sai288.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { identity } = req.body;
  if (!identity || identity.length < 3) return res.status(400).json({ error: 'Identity too short.' });

  const encoder = new TextEncoder();
  const msg = encoder.encode(identity);
  const seed = new Uint8Array(36);
  for (let i = 0; i < msg.length && i < 36; i++) seed[i] = msg[i];
  const timestamp = Date.now();

  let result = sai288Odd(msg, seed, timestamp);
  let keyType = 'odd';
  if (!result) {
    result = sai288Even(msg, seed, timestamp);
    keyType = 'even';
  }
  if (!result) return res.status(500).json({ error: 'Failed to generate address. Try different identity.' });

  const address = 'KV' + toHex(result);
  return res.status(200).json({ success: true, address, keyType });
}
