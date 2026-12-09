import { withAuth } from '../lib/config.js';
import { redis } from '../lib/config.js';

const OWNER_SAI288 = process.env.OWNER_SAI288 || '';

async function handler(req, res) {
  if (req.method === 'GET') {
    const raw = await redis.get('sundies:maintenance');
    const data = raw ? JSON.parse(raw) : { active: false };
    return res.status(200).json(data);
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { ownerAddr, active, message } = req.body;
  if (!ownerAddr || ownerAddr !== OWNER_SAI288) return res.status(403).json({ error: 'Unauthorized.' });
  const data = { active: !!active, message: message || 'Layanan sedang dalam pemeliharaan. Mohon tunggu.', updatedAt: Date.now() };
  await redis.set('sundies:maintenance', JSON.stringify(data));
  return res.status(200).json({ success: true, ...data });
}

export default withAuth(handler, []);
