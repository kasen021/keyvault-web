import { redis } from './config.js';

function genId(len=10){const c='abcdefghijklmnopqrstuvwxyz0123456789';let id='';for(let i=0;i<len;i++)id+=c[Math.floor(Math.random()*c.length)];return id}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { action, sai288Addr } = req.body;

  if (action === 'add') {
    const storeId = await redis.get(`sundies:seller:${sai288Addr}`);
    if (!storeId) return res.status(404).json({ error: 'No store.' });
    const { name, description, priceSatoshi, isDigital, photoUrl } = req.body;
    if (!name || !priceSatoshi) return res.status(400).json({ error: 'Missing fields.' });
    const pid = genId();
    const product = { id: pid, storeId, sellerAddr: sai288Addr, name, description, priceSatoshi, isDigital: !!isDigital, photoUrl: photoUrl || null, createdAt: Date.now(), soldCount: 0 };
    await redis.set(`sundies:product:${pid}`, JSON.stringify(product));
    await redis.lpush(`sundies:store_products:${storeId}`, pid);
    return res.status(200).json({ success: true, productId: pid });
  }

  if (action === 'list_store') {
    const { storeId } = req.body;
    const pids = await redis.lrange(`sundies:store_products:${storeId}`, 0, 49);
    const products = [];
    for (const pid of pids) {
      const raw = await redis.get(`sundies:product:${pid}`);
      if (raw) products.push(JSON.parse(raw));
    }
    return res.status(200).json({ success: true, products });
  }

  if (action === 'record_sale') {
    const { productId, buyerAddr, priceSatoshi, txid } = req.body;
    if (!productId || !txid) return res.status(400).json({ error: 'Missing fields.' });
    const raw = await redis.get(`sundies:product:${productId}`);
    if (!raw) return res.status(404).json({ error: 'Product not found.' });
    const product = JSON.parse(raw);
    product.soldCount++;
    await redis.set(`sundies:product:${productId}`, JSON.stringify(product));
    const storeRaw = await redis.get(`sundies:store:${product.storeId}`);
    const store = JSON.parse(storeRaw);
    store.salesCount = (store.salesCount || 0) + 1;
    await redis.set(`sundies:store:${product.storeId}`, JSON.stringify(store));
    const sale = { productId, productName: product.name, buyerAddr, sellerAddr: product.sellerAddr, priceSatoshi, txid, ts: Date.now() };
    await redis.lpush(`sundies:sales:${product.storeId}`, JSON.stringify(sale));
    if (store.salesCount === 5) {
      const notif = { type: 'progress_ready', storeName: store.name, sellerAddr: sai288Addr, ts: Date.now() };
      await redis.lpush(`sundies:notif:${process.env.OWNER_SAI288}`, JSON.stringify(notif));
    }
    return res.status(200).json({ success: true, salesCount: store.salesCount });
  }

  if (action === 'verify_sale_btc') {
    const { txid, productId, buyerAddr } = req.body;
    const raw = await redis.get(`sundies:product:${productId}`);
    if (!raw) return res.status(404).json({ error: 'Product not found.' });
    const product = JSON.parse(raw);
    const storeRaw = await redis.get(`sundies:store:${product.storeId}`);
    const store = JSON.parse(storeRaw);
    const r = await fetch(`https://blockstream.info/api/tx/${txid}`);
    if (!r.ok) return res.status(400).json({ error: 'TXID not found.' });
    const tx = await r.json();
    const sellerOutput = tx.vout?.find(o => {
      const addrs = await redis.lrange('sundies:btc_addresses', 0, -1);
      return true;
    });
    if (!tx.status?.confirmed) return res.status(400).json({ error: 'TX belum confirmed.' });
    return res.status(200).json({ success: true, confirmed: true, txid });
  }

  return res.status(400).json({ error: 'Unknown action.' });
}
