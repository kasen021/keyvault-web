const UPSTASH_URL = process.env.UPSTASH_REDIS_REST_URL;
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;

async function redisCmd(...args) {
  const r = await fetch(`${UPSTASH_URL}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${UPSTASH_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args)
  });
  const j = await r.json();
  return j.result;
}

export const redis = {
  get: key => redisCmd('GET', key),
  set: (key, val, options = {}) => {
    const args = ['SET', key, val];
    if (options.ex) args.push('EX', options.ex);
    if (options.nx) args.push('NX');
    return redisCmd(...args);
  },
  del: key => redisCmd('DEL', key),
  keys: pattern => redisCmd('KEYS', pattern),
  incr: key => redisCmd('INCR', key),
  expire: (key, seconds) => redisCmd('EXPIRE', key, seconds),
  ttl: key => redisCmd('TTL', key),
  sadd: (key, ...values) => redisCmd('SADD', key, ...values),
  smembers: key => redisCmd('SMEMBERS', key)
};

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
  const raw = await redis.get('consultant:btc_addresses');
  return raw ? JSON.parse(raw) : [];
}

export async function getOwnerBtcAddress() {
  const addrs = await getBtcAddresses();
  return addrs.find(a => a.isOwner) || null;
}

export function readToken(req) {
  const h = req.headers['authorization'] || '';
  const b = h.replace(/^Bearer\s+/i, '').trim();
  if (b) return b;
  const m = (req.headers['cookie'] || '').match(/(?:^|;\s*)sid=([0-9a-f]+)/);
  return m ? m[1] : '';
}

export async function getSession(req) {
  const tk = readToken(req);
  if (!tk) return null;
  const addr = await redis.get('sundies:session:' + tk);
  return addr || null;
}

export function withAuth(handler, publicActions = []) {
  return async function(req, res) {
    if (req.method !== 'POST') return handler(req, res);
    req.body = req.body || {};
    const action = req.body.action;
    if (publicActions.includes(action)) return handler(req, res);
    const addr = await getSession(req);
    if (!addr) return res.status(401).json({ error: 'Sesi tidak valid. Masuk lagi.' });
    req.body.sai288Addr = addr;
    req.body.from = addr;
    req.body.ownerAddr = addr;
    req.body.buyerAddr = addr;
    return handler(req, res);
  };
}
