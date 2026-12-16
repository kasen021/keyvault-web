import { withAuth } from '../lib/config.js';
import { redis, genId, getBtcAddresses } from '../lib/config.js';

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { action, ownerAddr, btcAddress, employeeSai288, label, targetBtc } = req.body;

  const ownerSai288 = process.env.OWNER_SAI288;
  if (!ownerAddr || ownerAddr !== ownerSai288) return res.status(403).json({ error: 'Unauthorized.' });

  if (action === 'add_btc') {
    if (!btcAddress || !label) return res.status(400).json({ error: 'Missing fields.' });
    const addrs = await getBtcAddresses();
    if (addrs.find(a => a.btc === btcAddress)) return res.status(400).json({ error: 'Already exists.' });
    const isOwner = !employeeSai288;
    addrs.push({ id: genId(8), btc: btcAddress, label, employeeSai288: employeeSai288 || null, isOwner, addedAt: Date.now() });
    await redis.set('sundies:btc_addresses', JSON.stringify(addrs));
    return res.status(200).json({ success: true, total: addrs.length });
  }

  if (action === 'remove_own_btc') {
    if (!targetBtc) return res.status(400).json({ error: 'Missing btc address.' });
    let addrs = await getBtcAddresses();
    const target = addrs.find(a => a.btc === targetBtc);
    if (!target) return res.status(404).json({ error: 'Not found.' });
    if (!target.isOwner) return res.status(403).json({ error: 'Can only remove own address.' });
    addrs = addrs.filter(a => a.btc !== targetBtc);
    await redis.set('sundies:btc_addresses', JSON.stringify(addrs));
    return res.status(200).json({ success: true });
  }

  if (action === 'list_btc') {
    const addrs = await getBtcAddresses();
    return res.status(200).json({ success: true, addresses: addrs });
  }

  if (action === 'list_stores') {
    const keys = await redis.keys('sundies:store:*');
    const stores = [];
    for (const k of keys) {
      const s = await redis.get(k);
      if (s) stores.push(JSON.parse(s));
    }
    return res.status(200).json({ success: true, stores });
  }

  if (action === 'delete_store') {
    const { storeId } = req.body;
    if (!storeId) return res.status(400).json({ error: 'Missing storeId.' });
    await redis.del(`sundies:store:${storeId}`);
    return res.status(200).json({ success: true });
  }

  return res.status(400).json({ error: 'Unknown action.' });
}

export default withAuth(handler, []);
