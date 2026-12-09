import { withAuth } from '../lib/config.js';
import { redis } from '../lib/config.js';

function genId(len=12){const c='abcdefghijklmnopqrstuvwxyz0123456789';let id='';for(let i=0;i<len;i++)id+=c[Math.floor(Math.random()*c.length)];return id}

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { action, sai288Addr, from, to, text, anchorKey, msgId } = req.body;

  if (action === 'send') {
    if (!from || !to || !text) return res.status(400).json({ error: 'Missing fields.' });
    const id = genId(10);
    const msg = { id, from, to, text, ts: Date.now(), status: 'pending' };
    await redis.lpush(`sundies:dm:${to}`, JSON.stringify(msg));
    await redis.ltrim(`sundies:dm:${to}`, 0, 99);
    return res.status(200).json({ success: true });
  }

  if (action === 'inbox') {
    if (!sai288Addr) return res.status(400).json({ error: 'Missing address.' });
    const raw = await redis.lrange(`sundies:dm:${sai288Addr}`, 0, 49);
    const messages = raw.map(r => JSON.parse(r));
    return res.status(200).json({ success: true, messages });
  }

  if (action === 'accept') {
    if (!sai288Addr || !msgId) return res.status(400).json({ error: 'Missing fields.' });
    const raw = await redis.lrange(`sundies:dm:${sai288Addr}`, 0, 99);
    const updated = raw.map(r => {
      const m = JSON.parse(r);
      if (m.id === msgId) m.status = 'accepted';
      return JSON.stringify(m);
    });
    await redis.del(`sundies:dm:${sai288Addr}`);
    for (const m of updated) await redis.rpush(`sundies:dm:${sai288Addr}`, m);
    return res.status(200).json({ success: true });
  }

  return res.status(400).json({ error: 'Unknown action.' });
}

export default withAuth(handler, []);
