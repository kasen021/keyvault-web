import { withAuth } from '../lib/config.js';
import { redis } from '../lib/config.js';
import { getCurrentPrice, toSatoshi } from './pricing.js';

const OWNER_SAI288 = process.env.OWNER_SAI288 || '';
const OWNER_BTC_WIF = process.env.OWNER_BTC_WIF || '';
const COMMISSION_RATE = 0.10;
const BATCH_SIZE = 6;

async function broadcastTx(txHex) {
  const r = await fetch('https://blockstream.info/api/tx', {
    method: 'POST', body: txHex,
    headers: { 'Content-Type': 'text/plain' }
  });
  if (!r.ok) return { ok: false, error: await r.text() };
  const txid = await r.text();
  return { ok: true, txid };
}

async function pollUtxo(btcAddr) {
  const r = await fetch(`https://blockstream.info/api/address/${btcAddr}/utxo`);
  if (!r.ok) return [];
  return await r.json();
}

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { action, sai288Addr, btcAddr, totalSalesSatoshi, ownerAddr } = req.body;

  if (action === 'claim_progress') {
    if (!sai288Addr || !btcAddr) return res.status(400).json({ error: 'Missing fields.' });
    const storeId = await redis.get(`sundies:seller:${sai288Addr}`);
    if (!storeId) return res.status(404).json({ error: 'No store found.' });
    const raw = await redis.get(`sundies:store:${storeId}`);
    const store = JSON.parse(raw);
    if (store.salesCount < 5) return res.status(400).json({ error: `Progress belum selesai. Butuh 5 penjualan, baru ${store.salesCount}.` });
    const alreadyClaimed = await redis.get(`sundies:claimed:${sai288Addr}`);
    if (alreadyClaimed) return res.status(400).json({ error: 'Sudah pernah claim.' });
    const claimData = {
      sai288Addr, btcAddr, storeId, storeName: store.name,
      salesCount: store.salesCount, totalSalesSatoshi: totalSalesSatoshi || 0,
      claimedAt: Date.now(), status: 'pending'
    };
    await redis.lpush('sundies:claims_queue', JSON.stringify(claimData));
    await redis.set(`sundies:claimed:${sai288Addr}`, JSON.stringify(claimData));
    const ownerNotif = {
      type: 'progress_claim', sai288Addr, btcAddr,
      storeName: store.name, ts: Date.now()
    };
    await redis.lpush(`sundies:notif:${OWNER_SAI288}`, JSON.stringify(ownerNotif));
    return res.status(200).json({ success: true, message: 'Progress dikonfirmasi. Menunggu giliran dalam batch.' });
  }

  if (action === 'process_batch') {
    if (!ownerAddr || ownerAddr !== OWNER_SAI288) return res.status(403).json({ error: 'Unauthorized.' });
    const queueRaw = await redis.lrange('sundies:claims_queue', 0, BATCH_SIZE - 1);
    if (!queueRaw.length) return res.status(200).json({ success: true, message: 'Queue kosong.' });
    const batch = queueRaw.map(r => JSON.parse(r)).filter(c => c.status === 'pending');
    const toProcess = batch.slice(0, BATCH_SIZE);
    const results = [];
    for (const claim of toProcess) {
      const commissionSat = Math.floor((claim.totalSalesSatoshi || 500000) * COMMISSION_RATE);
      const utxos = await pollUtxo(claim.btcAddr);
      const confirmed = utxos.filter(u => u.status?.confirmed);
      if (!confirmed.length) {
        results.push({ addr: claim.btcAddr, status: 'no_utxo', note: 'Tidak ada UTXO. Polling lagi nanti.' });
        continue;
      }
      await redis.set(`sundies:claimed:${claim.sai288Addr}`, JSON.stringify({ ...claim, status: 'processed', processedAt: Date.now() }));
      const count = parseInt(await redis.get('sundies:completed_count') || '0') + 1;
      await redis.set('sundies:completed_count', count.toString());
      results.push({ addr: claim.btcAddr, commissionSat, status: 'queued_for_broadcast', note: 'Butuh signing dengan OWNER_BTC_WIF di server.' });
    }
    await redis.ltrim('sundies:claims_queue', toProcess.length, -1);
    return res.status(200).json({ success: true, processed: toProcess.length, results });
  }

  if (action === 'queue_status') {
    if (!ownerAddr || ownerAddr !== OWNER_SAI288) return res.status(403).json({ error: 'Unauthorized.' });
    const queueRaw = await redis.lrange('sundies:claims_queue', 0, -1);
    const queue = queueRaw.map(r => JSON.parse(r));
    const completed = parseInt(await redis.get('sundies:completed_count') || '0');
    return res.status(200).json({ success: true, queue, completed, batchSize: BATCH_SIZE });
  }

  if (action === 'my_progress') {
    if (!sai288Addr) return res.status(400).json({ error: 'Missing address.' });
    const storeId = await redis.get(`sundies:seller:${sai288Addr}`);
    if (!storeId) return res.status(404).json({ error: 'No store.' });
    const raw = await redis.get(`sundies:store:${storeId}`);
    const store = JSON.parse(raw);
    const claimed = await redis.get(`sundies:claimed:${sai288Addr}`);
    return res.status(200).json({
      success: true,
      salesCount: store.salesCount,
      needed: 5,
      done: store.salesCount >= 5,
      claimed: !!claimed,
      claimData: claimed ? JSON.parse(claimed) : null,
    });
  }

  return res.status(400).json({ error: 'Unknown action.' });
}

export default withAuth(handler, []);
