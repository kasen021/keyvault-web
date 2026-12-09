import { withAuth } from '../lib/config.js';
import { redis } from '../lib/config.js';

function genId(len=12){const c='abcdefghijklmnopqrstuvwxyz0123456789';let id='';for(let i=0;i<len;i++)id+=c[Math.floor(Math.random()*c.length)];return id}

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { action, sai288Addr, text, tweetId } = req.body;

  if (action === 'post') {
    if (!sai288Addr || !text) return res.status(400).json({ error: 'Missing fields.' });
    const isSeller = await redis.get(`sundies:seller:${sai288Addr}`);
    if (isSeller) return res.status(403).json({ error: 'Seller cannot post buyer tweets.' });
    const id = genId(10);
    const tweet = { id, from: sai288Addr, text, ts: Date.now(), votes: 0, voters: [] };
    await redis.lpush('sundies:tweets', JSON.stringify(tweet));
    await redis.ltrim('sundies:tweets', 0, 499);
    return res.status(200).json({ success: true });
  }

  if (action === 'list') {
    const raw = await redis.lrange('sundies:tweets', 0, 49);
    const tweets = raw.map(r => JSON.parse(r));
    return res.status(200).json({ success: true, tweets });
  }

  if (action === 'vote') {
    if (!sai288Addr || !tweetId) return res.status(400).json({ error: 'Missing fields.' });
    const raw = await redis.lrange('sundies:tweets', 0, 499);
    let warned = false;
    const updated = raw.map(r => {
      const t = JSON.parse(r);
      if (t.id === tweetId && !t.voters.includes(sai288Addr)) {
        t.voters.push(sai288Addr);
        t.votes = t.voters.length;
        if (t.votes >= 5 && !t.warned) {
          t.warned = true;
          warned = true;
        }
      }
      return JSON.stringify(t);
    });
    await redis.del('sundies:tweets');
    for (const t of updated.reverse()) await redis.rpush('sundies:tweets', t);
    if (warned) {
      await redis.lpush('sundies:warnings', JSON.stringify({ tweetId, ts: Date.now() }));
    }
    return res.status(200).json({ success: true });
  }

  return res.status(400).json({ error: 'Unknown action.' });
}

export default withAuth(handler, []);
