import { redis, withAuth, getSession, genId } from '../lib/config.js';

import { createHash } from 'crypto';
const DAY = 86400000;
const PRICE = { toko: 300000, tambahan: 100000 };
const NOTICE = 'Bonus berasal dari bayaran toko yang benar-benar masuk dan hasil investasi owner yang sudah dicatat. Kalau tidak ada toko baru, bonus ikut berhenti. Bonus tidak dijamin.';

const jget = async (k, d) => { const v = await redis.get(k); return v ? JSON.parse(v) : d; };
const jset = (k, v) => redis.set(k, JSON.stringify(v));
const num = async k => parseInt((await redis.get(k)) || '0');
const dayKey = t => new Date(t).toISOString().substring(0, 10);
const btcAddr = () => process.env.OWNER_BTC || process.env.BTC_MAIN || '';
const has = v => v !== undefined && v !== '' && v !== null && !isNaN(Number(v));
const cfgOf = async () => Object.assign({ bonusPct: 40, capSat: 0, rate: 1600000000 }, await jget('mocca:cfg', {}));

function bestWindow(ts) {
  const a = [...ts].sort((x, y) => x - y);
  let best = 0, i = 0;
  for (let j = 0; j < a.length; j++) {
    while (a[j] - a[i] > 3 * DAY) i++;
    best = Math.max(best, j - i + 1);
  }
  return best;
}

async function progress(addr) {
  const now = Date.now();
  let active = 0;
  for (let i = 0; i < 7; i++) {
    if (await redis.get('mocca:act:' + addr + ':' + dayKey(now - i * DAY))) active++;
  }
  const last = await num('mocca:last:' + addr);
  const succ = (await jget('mocca:succ:' + addr, [])).filter(t => t > last && t > now - 7 * DAY);
  const shops = await jget('mocca:shops:' + addr, []);
  const btc = (await redis.get('mocca:btc:' + addr)) || '';
  const sales72h = bestWindow(succ);
  return { shops: shops.length, btc, activeDays: active, sales72h, qualified: shops.length > 0 && !!btc && active >= 7 && sales72h >= 10 };
}

async function kantong() {
  const cfg = await cfgOf();
  const fees = await num('mocca:fees');
  const profit = await num('mocca:profit');
  const committed = await num('mocca:committed');
  return { fees, profit, committed, bonusPct: cfg.bonusPct, capSat: cfg.capSat, rate: cfg.rate, balance: Math.floor(fees * cfg.bonusPct / 100) + profit - committed };
}

async function poll() {
  const addr = btcAddr();
  if (!addr) return 0;
  const r = await fetch('https://blockstream.info/api/address/' + addr + '/txs');
  if (!r.ok) return 0;
  const txs = await r.json();
  let pending = await jget('mocca:pending', []);
  let hit = 0;
  for (const tx of txs) {
    if (!tx.status || !tx.status.confirmed) continue;
    if (await redis.get('mocca:tx:' + tx.txid)) continue;
    for (const o of tx.vout) {
      if (o.scriptpubkey_address !== addr) continue;
      const p = pending.find(x => x.sat === o.value && !x.done);
      if (!p) continue;
      p.done = true;
      hit++;
      await redis.set('mocca:tx:' + tx.txid, p.id);
      if (p.type === 'kredit') {
        await redis.incrby('mocca:cfees', o.value);
        await redis.incrby('mocca:credit:' + p.addr, 10);
        break;
      }
      await redis.incrby('mocca:fees', o.value);
      const shops = await jget('mocca:shops:' + p.addr, []);
      shops.push({ id: genId(8), type: p.type, ts: Date.now(), txid: tx.txid });
      await jset('mocca:shops:' + p.addr, shops);
      const sellers = await jget('mocca:sellers', []);
      if (!sellers.includes(p.addr)) { sellers.push(p.addr); await jset('mocca:sellers', sellers); }
      break;
    }
  }
  pending = pending.filter(x => !x.done && Date.now() - x.ts < 2 * DAY);
  await jset('mocca:pending', pending);
  return hit;
}

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const body = req.body || {};
  const act = body.action;
  const me = (await getSession(req)) || '';
  const owner = !!me && me === process.env.OWNER_SAI288;
  const fail = (c, m) => res.status(c).json({ success: false, error: m });

  if (act === 'poll') return res.status(200).json({ success: true, hit: await poll() });

  if (act === 'status') {
    const out = { success: true, notice: NOTICE, kantong: await kantong(), prices: PRICE, btc: btcAddr() };
    if (me) {
      const p = await progress(me);
      const ids = await jget('mocca:buyer:' + me, []);
      const orders = [];
      for (const id of ids) {
        const o = await jget('mocca:order:' + id, null);
        if (o && o.status === 'waiting') orders.push(o);
      }
      out.me = Object.assign({ addr: me, owner }, p, { orders });
    }
    if (owner) out.payouts = await jget('mocca:payouts', []);
    return res.status(200).json(out);
  }

  if (act === 'contract_verify') {
    const c = await jget('mocca:contract:' + String(body.id || ''), null);
    if (!c) return fail(404, 'Tidak ditemukan.');
    return res.status(200).json({ success: true, contract: { title: c.title, a: c.a, b: c.b, fp: c.fp, status: c.status, aAt: c.aAt, bAt: c.bAt } });
  }

  if (!me) return fail(401, 'Sesi tidak valid.');

  if (act === 'ping') {
    await redis.set('mocca:act:' + me + ':' + dayKey(Date.now()), '1', { ex: 1296000 });
    return res.status(200).json({ success: true });
  }

  if (act === 'set_btc') {
    const b = String(body.btc || '').trim();
    if (!/^(bc1|[13])[a-zA-HJ-NP-Z0-9]{25,62}$/.test(b)) return fail(400, 'Alamat Bitcoin tidak valid.');
    await redis.set('mocca:btc:' + me, b);
    return res.status(200).json({ success: true });
  }

  if (act === 'shop_init') {
    if (!btcAddr()) return fail(500, 'Alamat Bitcoin owner belum diatur.');
    const shops = await jget('mocca:shops:' + me, []);
    const type = shops.length ? 'tambahan' : 'toko';
    const cfg = await cfgOf();
    const base = Math.round(PRICE[type] / cfg.rate * 100000000);
    const pending = await jget('mocca:pending', []);
    let sat = base + 1 + Math.floor(Math.random() * 999);
    while (pending.some(x => x.sat === sat && !x.done)) sat++;
    pending.push({ id: genId(10), addr: me, type, sat, ts: Date.now() });
    await jset('mocca:pending', pending);
    return res.status(200).json({ success: true, btcAddress: btcAddr(), sat, type, idr: PRICE[type] });
  }

  if (act === 'order_create') {
    const shops = await jget('mocca:shops:' + me, []);
    if (!shops.length) return fail(403, 'Buka toko dulu.');
    const buyer = String(body.buyer || '').trim().toUpperCase();
    const priceSat = parseInt(body.priceSat);
    if (!/^[0-9A-F]{72}$/.test(buyer) || buyer === me) return fail(400, 'Alamat pembeli tidak valid.');
    if (!(await redis.get('sundies:verifier:' + buyer))) return fail(400, 'Alamat pembeli belum terdaftar.');
    if (!body.item || !(priceSat > 0)) return fail(400, 'Isi barang dan harga.');
    const o = { id: genId(10), seller: me, buyer, item: String(body.item).substring(0, 80), priceSat, status: 'waiting', ts: Date.now() };
    await jset('mocca:order:' + o.id, o);
    const ids = await jget('mocca:buyer:' + buyer, []);
    ids.push(o.id);
    await jset('mocca:buyer:' + buyer, ids);
    return res.status(200).json({ success: true, orderId: o.id });
  }

  if (act === 'order_confirm') {
    const o = await jget('mocca:order:' + body.orderId, null);
    if (!o || o.buyer !== me || o.status !== 'waiting') return fail(400, 'Pesanan tidak valid.');
    o.status = body.result === 'success' ? 'success' : 'cancel';
    await jset('mocca:order:' + o.id, o);
    if (o.status === 'success') {
      const l = await jget('mocca:succ:' + o.seller, []);
      l.push(Date.now());
      await jset('mocca:succ:' + o.seller, l);
    }
    return res.status(200).json({ success: true, status: o.status });
  }

  if (act === 'credit_init') {
    if (!btcAddr()) return fail(500, 'Alamat Bitcoin owner belum diatur.');
    const cfg = await cfgOf();
    const idr = cfg.creditIdr || 20000;
    const base = Math.round(idr / cfg.rate * 100000000);
    const pending = await jget('mocca:pending', []);
    let sat = base + 1 + Math.floor(Math.random() * 999);
    while (pending.some(x => x.sat === sat && !x.done)) sat++;
    pending.push({ id: genId(10), addr: me, type: 'kredit', sat, ts: Date.now() });
    await jset('mocca:pending', pending);
    return res.status(200).json({ success: true, btcAddress: btcAddr(), sat, idr });
  }

  if (act === 'contract_create') {
    const b = String(body.party || '').trim().toUpperCase();
    const title = String(body.title || '').trim().substring(0, 80);
    const terms = String(body.terms || '').trim().substring(0, 2000);
    if (!/^[0-9A-F]{72}$/.test(b) || b === me) return fail(400, 'Alamat pihak kedua tidak valid.');
    if (!(await redis.get('sundies:verifier:' + b))) return fail(400, 'Alamat pihak kedua belum terdaftar.');
    if (!title || terms.length < 10) return fail(400, 'Isi judul dan isi kesepakatan.');
    const used = await num('mocca:cused:' + me);
    const credit = await num('mocca:credit:' + me);
    if (used >= 10) {
      if (credit <= 0) return fail(402, 'Kuota gratis habis. Beli kredit dulu.');
      await redis.decr('mocca:credit:' + me);
    } else {
      await redis.incr('mocca:cused:' + me);
    }
    const fp = createHash('sha256').update(title + '\n' + terms + '\n' + me + '\n' + b).digest('hex');
    const c = { id: genId(10), title, terms, a: me, b, fp, aAt: Date.now(), bAt: 0, status: 'waiting' };
    await jset('mocca:contract:' + c.id, c);
    for (const who of [me, b]) {
      const l = await jget('mocca:contracts:' + who, []);
      l.push(c.id);
      await jset('mocca:contracts:' + who, l);
    }
    return res.status(200).json({ success: true, id: c.id, fp });
  }

  if (act === 'contract_direct') {
    const c = await jget('mocca:contract:' + String(body.id || ''), null);
    if (!c || c.b !== me || c.status !== 'waiting') return fail(400, 'Kontrak tidak valid.');
    c.bAt = Date.now();
    c.status = 'agreed';
    await jset('mocca:contract:' + c.id, c);
    return res.status(200).json({ success: true });
  }

  if (act === 'contract_list') {
    const ids = await jget('mocca:contracts:' + me, []);
    const out = [];
    for (const id of ids.slice(-30)) {
      const c = await jget('mocca:contract:' + id, null);
      if (c) out.push(c);
    }
    return res.status(200).json({ success: true, contracts: out, used: await num('mocca:cused:' + me), credit: await num('mocca:credit:' + me) });
  }

  if (!owner) return fail(403, 'Hanya owner.');

  if (act === 'owner_set') {
    const cfg = await cfgOf();
    if (has(body.bonusPct) && Number(body.bonusPct) >= 0 && Number(body.bonusPct) <= 100) cfg.bonusPct = Number(body.bonusPct);
    if (has(body.capSat) && Number(body.capSat) >= 0) cfg.capSat = Math.floor(Number(body.capSat));
    if (has(body.rate) && Number(body.rate) > 0) cfg.rate = Number(body.rate);
    if (has(body.creditIdr) && Number(body.creditIdr) > 0) cfg.creditIdr = Math.floor(Number(body.creditIdr));
    await jset('mocca:cfg', cfg);
    if (has(body.addProfitSat) && Number(body.addProfitSat) > 0) await redis.incrby('mocca:profit', Math.floor(Number(body.addProfitSat)));
    return res.status(200).json({ success: true, kantong: await kantong() });
  }

  if (act === 'bonus_run') {
    const k = await kantong();
    const sellers = await jget('mocca:sellers', []);
    const ok = [];
    for (const s of sellers) {
      const p = await progress(s);
      if (p.qualified) ok.push({ s, btc: p.btc });
    }
    if (!ok.length || k.balance <= 0) return res.status(200).json({ success: true, paid: 0, eligible: ok.length, balance: k.balance });
    let per = Math.floor(k.balance / ok.length);
    if (k.capSat > 0) per = Math.min(per, k.capSat);
    if (per <= 0) return res.status(200).json({ success: true, paid: 0, eligible: ok.length, balance: k.balance });
    const payouts = await jget('mocca:payouts', []);
    for (const o of ok) {
      payouts.push({ id: genId(8), addr: o.s, btc: o.btc, sat: per, ts: Date.now(), status: 'owed' });
      await redis.set('mocca:last:' + o.s, String(Date.now()));
    }
    await jset('mocca:payouts', payouts);
    await redis.set('mocca:committed', String(k.committed + per * ok.length));
    return res.status(200).json({ success: true, paid: ok.length, perSeller: per });
  }

  if (act === 'mark_paid') {
    const payouts = await jget('mocca:payouts', []);
    const p = payouts.find(x => x.id === body.payoutId);
    if (!p) return fail(404, 'Pembayaran tidak ditemukan.');
    p.status = 'paid';
    p.txid = String(body.txid || '');
    await jset('mocca:payouts', payouts);
    return res.status(200).json({ success: true });
  }

  return fail(400, 'Aksi tidak dikenal.');
}

export default withAuth(handler, ['status', 'poll', 'contract_verify']);
