import { withAuth } from '../lib/config.js';
import { redis, getBtcAddresses, STORE_PRICE_IDR, genId } from '../lib/config.js';

const IDR_PER_BTC = 1600000000;
const MIN_SATOSHI = Math.floor((STORE_PRICE_IDR / IDR_PER_BTC) * 100000000 * 0.95);

async function pollBtcAddress(btcAddr, since) {
  try {
    const r = await fetch(`https://blockstream.info/api/address/${btcAddr}/txs`);
    if (!r.ok) return null;
    const txs = await r.json();
    for (const tx of txs) {
      if (tx.status && tx.status.confirmed && tx.status.block_time > since) {
        for (const vout of tx.vout) {
          if (vout.scriptpubkey_address === btcAddr && vout.value >= MIN_SATOSHI) {
            return { txid: tx.txid, satoshi: vout.value, blockTime: tx.status.block_time };
          }
        }
      }
    }
    return null;
  } catch { return null; }
}

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { action, sai288Addr, selectedBtc, pendingId } = req.body;

  if (action === 'get_addresses') {
    const addrs = await getBtcAddresses();
    return res.status(200).json({ success: true, addresses: addrs.map(a => ({ id: a.id, btc: a.btc, label: a.label })) });
  }

  if (action === 'init_payment') {
    if (!sai288Addr || !selectedBtc) return res.status(400).json({ error: 'Missing fields.' });
    const used = await redis.get(`sundies:paid:${sai288Addr}`);
    if (used) return res.status(400).json({ error: 'Already paid.' });
    const pid = genId(16);
    const payload = { pid, sai288Addr, selectedBtc, createdAt: Date.now(), status: 'pending' };
    await redis.set(`sundies:pending:${pid}`, JSON.stringify(payload), { ex: 86400 });
    return res.status(200).json({ success: true, pendingId: pid, btcAddress: selectedBtc, minSatoshi: MIN_SATOSHI });
  }

  if (action === 'check_paid') {
    if (!sai288Addr) return res.status(400).json({ error: 'Missing address.' });
    const paid = await redis.get(`sundies:paid:${sai288Addr}`);
    return res.status(200).json({ paid: !!paid });
  }

  if (action === 'check_payment') {
    if (!pendingId) return res.status(400).json({ error: 'Missing pendingId.' });
    const raw = await redis.get(`sundies:pending:${pendingId}`);
    if (!raw) return res.status(404).json({ error: 'Payment session expired.' });
    const pending = JSON.parse(raw);
    if (pending.status === 'confirmed') return res.status(200).json({ success: true, status: 'confirmed' });
    const found = await pollBtcAddress(pending.selectedBtc, Math.floor(pending.createdAt / 1000) - 300);
    if (found) {
      pending.status = 'confirmed';
      pending.txid = found.txid;
      await redis.set(`sundies:pending:${pendingId}`, JSON.stringify(pending), { ex: 86400 });
      await redis.set(`sundies:paid:${pending.sai288Addr}`, JSON.stringify({ txid: found.txid, paidAt: Date.now() }));
      return res.status(200).json({ success: true, status: 'confirmed', txid: found.txid });
    }
    return res.status(200).json({ success: true, status: 'pending' });
  }

  return res.status(400).json({ error: 'Unknown action.' });
}

export default withAuth(handler, ["get_addresses"]);
