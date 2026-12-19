import { redis, withAuth, getSession, genId } from '../lib/config.js';

const SERVICES = {
  aktivitas: { name: 'Aktivitas Baru', price: 40000, ready: true, includes: ['aktivitas'] },
  gosip: { name: 'Gosip', price: 25000, ready: false, includes: ['gosip'] },
  cryptanalysis: { name: 'Cryptanalysis', price: 80000, ready: true, includes: ['cryptanalysis'] },
  pribadi: { name: 'Paket Entry Pribadi', price: 55000, ready: false, bundle: true, includes: ['aktivitas', 'gosip'] },
  lengkap: { name: 'Paket Entry Lengkap', price: 120000, ready: false, bundle: true, includes: ['aktivitas', 'gosip', 'cryptanalysis'] }
};
const DAY = 86400000;
const ADDR = /^[0-9a-f]{72}$/;
const ownerAddr = () => (process.env.OWNER_SAI288 || '').toLowerCase();
const jget = async (k, d) => { const v = await redis.get(k); return v ? JSON.parse(v) : d; };
const jset = (k, v) => redis.set(k, JSON.stringify(v));
const pairKey = (a, b) => 'dm:' + [a, b].sort().join(':');

async function rate() {
  try {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 4000);
    const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=idr', { signal: c.signal });
    clearTimeout(t);
    const j = await r.json();
    if (j.bitcoin && j.bitcoin.idr) return j.bitcoin.idr;
  } catch (e) {
    return Number(process.env.BTC_IDR) || 0;
  }
  return Number(process.env.BTC_IDR) || 0;
}

const shape = (o, forOwner) => ({
  id: o.id, service: o.service, name: o.name, price: o.price, status: o.status, sat: o.sat, btc: o.btc, ts: o.ts,
  paidAt: o.paidAt || 0, seen: !!o.seen, hasResult: !!o.result,
  result: (forOwner || o.status === 'lunas') ? (o.result || '') : '',
  buyer: forOwner ? o.addr : undefined
});

async function entitled(me, service) {
  const ids = await jget('konsul:orders:' + me, []);
  for (const id of ids) {
    const o = await jget('konsul:order:' + id, null);
    if (!o || o.status !== 'lunas' || Date.now() - o.paidAt >= DAY) continue;
    const s = SERVICES[o.service];
    if (s && s.includes.includes(service)) return true;
  }
  return false;
}

function publicServices() {
  const out = {};
  for (const k of Object.keys(SERVICES)) {
    const s = SERVICES[k];
    out[k] = Object.assign({}, s, { ready: s.includes.every(x => SERVICES[x].ready) });
  }
  return out;
}

const STYLE = 'Jawab dalam bahasa Indonesia, langsung, tanpa puisi, tanpa analogi, tanpa tawaran, tanpa pertanyaan balik. SAI-288 adalah algoritma Ratchet, bukan hash.';
const PROMPTS = {
  aktivitas: STYLE + ' Kamu asisten keamanan akun untuk layanan Aktivitas Baru. Input berupa catatan, data login, daftar perangkat, atau percakapan dengan klien. Keluarkan: 1) Ringkasan temuan. 2) Tingkat risiko rendah, sedang, atau tinggi beserta alasannya. 3) Langkah pengamanan berurutan. 4) Draf balasan singkat untuk klien. Jangan mengarang temuan. Jika data kurang, sebut data apa yang dibutuhkan. Jangan menyarankan masuk ke akun orang lain.',
  gosip: STYLE + ' Kamu asisten untuk layanan Gosip, yaitu grup chat privat dengan batas anggota dan jeda kirim 5 sampai 30 detik. Status layanan masih pre-order, jangan menjanjikan fitur yang belum ada. Keluarkan: 1) Saran pengaturan grup. 2) Risiko privasi yang tersisa. 3) Draf balasan singkat untuk klien.',
  cryptanalysis: STYLE + ' Kamu analis kriptografi dan keamanan. Format: 1) Deskripsi singkat. 2) Rating Keamanan X/10 dengan alasan. 3) Diagnosa kriptografi dan semua jenis kriptografi yang dipakai. 4) Bug atau kelemahan kode jika sumber kode tersedia. 5) Saran keamanan. Hanya baca dan analisa, jangan menulis ulang kode.',
  client: STYLE + ' Kamu asisten Aktivitas Baru untuk klien. Klien menempelkan data aktivitas akunnya sendiri. Analisa dan beri langkah pengamanan berurutan, singkat. Jangan meminta password. Jangan menyarankan masuk ke akun orang lain. Jika data kurang, sebut data apa yang dibutuhkan.'
};

async function groq(system, messages) {
  const key = process.env.GROQ_API_KEY;
  if (!key) return { error: 'GROQ_API_KEY belum diatur.' };
  const models = [process.env.GROQ_MODEL, 'qwen/qwen3.8-27b', 'llama-3.3-70b-versatile'].filter(Boolean);
  let last = 'AI tidak merespons.';
  for (const model of models) {
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
      body: JSON.stringify({ model, max_tokens: 1200, messages: [{ role: 'system', content: system }].concat(messages) })
    }).catch(() => null);
    if (!r) { last = 'Gagal menghubungi layanan AI.'; continue; }
    if (!r.ok) {
      const t = await r.text().catch(() => '');
      last = 'AI error ' + r.status + ': ' + t.substring(0, 160);
      continue;
    }
    const j = await r.json();
    const c = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
    const text = c.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^#{1,6}\s*/gm, '').replace(/\*\*/g, '').trim();
    if (text) return { text };
    last = 'AI mengembalikan jawaban kosong.';
  }
  return { error: last };
}

const cleanHist = h => (Array.isArray(h) ? h : []).slice(-10)
  .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
  .map(m => ({ role: m.role, content: m.content.substring(0, 6000) }));

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const body = req.body || {};
  const act = body.action;
  const me = (await getSession(req)) || '';
  const owner = !!me && me === ownerAddr();
  const fail = (c, m) => res.status(c).json({ success: false, error: m });
  const ok = o => res.status(200).json(Object.assign({ success: true }, o));

  if (act === 'status') {
    return ok({ services: publicServices(), btc: !!process.env.BTC_MAIN, hibp: !!process.env.HIBP_KEY, owner: ownerAddr(), me: me ? { address: me, owner } : null });
  }

  if (act === 'order_create') {
    const s = SERVICES[body.service];
    if (!s) return fail(400, 'Layanan tidak dikenal.');
    const mine = await jget('konsul:orders:' + me, []);
    for (const id of mine) {
      const x = await jget('konsul:order:' + id, null);
      if (x && x.service === body.service && x.status === 'menunggu') return ok({ order: shape(x, false) });
    }
    const btc = process.env.BTC_MAIN || '';
    const rt = await rate();
    if (!btc || !rt) return fail(500, 'Pembayaran Bitcoin belum siap.');
    const open = await jget('konsul:open', []);
    const used = new Set();
    const live = [];
    for (const id of open) {
      const x = await jget('konsul:order:' + id, null);
      if (x && x.status === 'menunggu' && Date.now() - x.ts < 3 * DAY) { used.add(x.sat); live.push(id); }
    }
    let sat = Math.ceil(s.price / rt * 1e8) + 1 + Math.floor(Math.random() * 999);
    while (used.has(sat)) sat++;
    const o = { id: genId(8), addr: me, service: body.service, name: s.name, price: s.price, status: 'menunggu', ts: Date.now(), sat, btc, rate: rt };
    live.push(o.id);
    await jset('konsul:open', live);
    await jset('konsul:order:' + o.id, o);
    mine.push(o.id);
    await jset('konsul:orders:' + me, mine);
    const all = await jget('konsul:all', []);
    all.push(o.id);
    await jset('konsul:all', all.slice(-300));
    return ok({ order: shape(o, false) });
  }

  if (act === 'order_check') {
    const o = await jget('konsul:order:' + String(body.id || ''), null);
    if (!o || o.addr !== me) return fail(404, 'Pesanan tidak ditemukan.');
    if (o.status === 'menunggu') {
      const r = await fetch('https://blockstream.info/api/address/' + o.btc + '/txs').catch(() => null);
      const txs = r && r.ok ? await r.json() : [];
      for (const tx of txs) {
        const conf = !!(tx.status && tx.status.confirmed);
        if (conf && tx.status.block_time * 1000 < o.ts - 600000) continue;
        if (await redis.get('konsul:tx:' + tx.txid)) continue;
        let got = 0;
        for (const v of tx.vout) if (v.scriptpubkey_address === o.btc) got += v.value;
        if (got !== o.sat) continue;
        if (conf) {
          o.status = 'lunas';
          o.paidAt = Date.now();
          o.txid = tx.txid;
          await redis.set('konsul:tx:' + tx.txid, o.id);
        } else {
          o.seen = true;
        }
        await jset('konsul:order:' + o.id, o);
        break;
      }
    }
    return ok({ order: shape(o, false) });
  }

  if (act === 'orders') {
    const ids = await jget('konsul:orders:' + me, []);
    const out = [];
    for (const id of ids.slice(-30).reverse()) {
      const o = await jget('konsul:order:' + id, null);
      if (o) out.push(shape(o, false));
    }
    const unlocked = await entitled(me, 'aktivitas');
    return ok({ orders: out, aktivitas: unlocked });
  }

  if (act === 'dm_send') {
    const to = ADDR.test(String(body.to || '')) ? body.to : ownerAddr();
    if (!ADDR.test(to)) return fail(400, 'Alamat tujuan belum diatur.');
    const text = String(body.text || '').trim().substring(0, 1000);
    if (!text) return fail(400, 'Pesan kosong.');
    if (!(await redis.get('acct:' + to))) return fail(404, 'Alamat tujuan tidak dikenal.');
    const rk = 'dmrl:' + me + ':' + new Date().toISOString().substring(0, 10);
    const n = await redis.incr(rk);
    if (n === 1) await redis.expire(rk, 90000);
    if (n > 30) return fail(429, 'Batas pesan harian tercapai.');
    const k = pairKey(me, to);
    const t = await jget(k, []);
    t.push({ from: me, text, ts: Date.now() });
    await jset(k, t.slice(-200));
    await redis.sadd('dminbox:' + to, me);
    await redis.sadd('dminbox:' + me, to);
    return ok({});
  }

  if (act === 'dm_thread') {
    const peer = ADDR.test(String(body.peer || '')) ? body.peer : ownerAddr();
    if (!ADDR.test(peer)) return ok({ messages: [], peer: '' });
    return ok({ messages: await jget(pairKey(me, peer), []), peer });
  }

  if (act === 'breach_email') {
    if (!(await entitled(me, 'aktivitas'))) return fail(403, 'Layanan Aktivitas Baru belum aktif.');
    const email = String(body.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(400, 'Email tidak valid.');
    const key = process.env.HIBP_KEY;
    if (!key) return fail(503, 'Pengecekan email belum diaktifkan.');
    const r = await fetch('https://haveibeenpwned.com/api/v3/breachedaccount/' + encodeURIComponent(email) + '?truncateResponse=false', { headers: { 'hibp-api-key': key, 'user-agent': 'crypto-consultant' } }).catch(() => null);
    if (!r) return fail(502, 'Gagal menghubungi layanan pengecekan.');
    if (r.status === 404) return ok({ breaches: [] });
    if (!r.ok) return fail(502, 'Layanan pengecekan menolak permintaan.');
    const j = await r.json();
    return ok({ breaches: j.map(b => ({ name: b.Name, date: b.BreachDate, data: b.DataClasses })) });
  }

  if (act === 'client_ai') {
    if (!(await entitled(me, 'aktivitas'))) return fail(403, 'Layanan Aktivitas Baru belum aktif.');
    const rk = 'cairl:' + me + ':' + new Date().toISOString().substring(0, 10);
    const n = await redis.incr(rk);
    if (n === 1) await redis.expire(rk, 90000);
    if (n > 15) return fail(429, 'Batas analisa harian tercapai.');
    const text = String(body.text || '').substring(0, 6000);
    if (!text.trim()) return fail(400, 'Isi data yang ingin dianalisa.');
    const out = await groq(PROMPTS.client, [{ role: 'user', content: text }]);
    if (out.error) return fail(502, out.error);
    return ok({ text: out.text });
  }

  if (!owner) return fail(403, 'Hanya owner.');

  if (act === 'owner_orders') {
    const all = await jget('konsul:all', []);
    const out = [];
    for (const id of all.slice(-60).reverse()) {
      const o = await jget('konsul:order:' + id, null);
      if (o) out.push(shape(o, true));
    }
    return ok({ orders: out });
  }

  if (act === 'owner_deliver') {
    const o = await jget('konsul:order:' + String(body.id || ''), null);
    if (!o) return fail(404, 'Pesanan tidak ditemukan.');
    o.result = String(body.result || '').substring(0, 6000);
    await jset('konsul:order:' + o.id, o);
    return ok({});
  }

  if (act === 'dm_inbox') {
    const peers = await redis.smembers('dminbox:' + me);
    const out = [];
    for (const p of peers) {
      const t = await jget(pairKey(me, p), []);
      const last = t.length ? t[t.length - 1] : null;
      out.push({ peer: p, last: last ? last.text.substring(0, 80) : '', ts: last ? last.ts : 0 });
    }
    out.sort((a, b) => b.ts - a.ts);
    return ok({ peers: out });
  }

  if (act === 'owner_ai') {
    const tool = body.tool === 'aktivitas' || body.tool === 'gosip' ? body.tool : 'cryptanalysis';
    const text = String(body.text || '').substring(0, 20000);
    if (!text.trim()) return fail(400, 'Isi pesan.');
    let ctx = '';
    if (tool === 'cryptanalysis' && body.url) {
      const u = String(body.url).trim();
      if (u) {
        if (!/^https:\/\//.test(u)) return fail(400, 'URL harus https.');
        const r = await fetch(u).catch(() => null);
        if (!r || !r.ok) return fail(400, 'URL tidak bisa dibaca.');
        ctx += 'Isi URL:\n' + (await r.text()).substring(0, 40000) + '\n\n';
      }
    }
    if (body.withThread && ADDR.test(String(body.peer || ''))) {
      const t = await jget(pairKey(me, body.peer), []);
      ctx += 'Percakapan dengan klien:\n' + t.slice(-20).map(m => (m.from === me ? 'Saya: ' : 'Klien: ') + m.text).join('\n') + '\n\n';
    }
    const out = await groq(PROMPTS[tool], cleanHist(body.history).concat([{ role: 'user', content: ctx + text }]));
    if (out.error) return fail(502, out.error);
    return ok({ text: out.text });
  }

  return fail(400, 'Aksi tidak dikenal.');
}

export default withAuth(handler, ['status']);

export const config = { maxDuration: 30 };
