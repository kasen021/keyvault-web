import { withAuth } from '../lib/config.js';
import { redis, genId } from '../lib/config.js';

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { action, sai288Addr } = req.body;

  if (action === 'create') {
    const paid = await redis.get(`sundies:paid:${sai288Addr}`);
    if (!paid) return res.status(403).json({ error: 'Payment required.' });
    const existing = await redis.get(`sundies:seller:${sai288Addr}`);
    if (existing) return res.status(400).json({ error: 'Already have a store.' });
    const { name, description, about, openHour, closeHour, contact, location, priceRange, category } = req.body;
    if (!name) return res.status(400).json({ error: 'Store name required.' });
    const storeId = genId(10);
    const store = {
      id: storeId, sai288Addr, name, description, about,
      openHour: openHour || null, closeHour: closeHour || null,
      contact: contact || [], location: location || null,
      priceRange: priceRange || null, category: category || 'general',
      verified: false, rating: 0, reviewCount: 0,
      level: 'easy', commission: 12, salesCount: 0,
      createdAt: Date.now(), active: true,
      warningCount: 0,
    };
    await redis.set(`sundies:store:${storeId}`, JSON.stringify(store));
    await redis.set(`sundies:seller:${sai288Addr}`, storeId);
    return res.status(200).json({ success: true, storeId });
  }

  if (action === 'get') {
    const { storeId } = req.body;
    const raw = await redis.get(`sundies:store:${storeId}`);
    if (!raw) return res.status(404).json({ error: 'Store not found.' });
    return res.status(200).json({ success: true, store: JSON.parse(raw) });
  }

  if (action === 'list') {
    const { category, search } = req.body;
    const keys = await redis.keys('sundies:store:*');
    const stores = [];
    for (const k of keys) {
      const s = await redis.get(k);
      if (s) {
        const store = JSON.parse(s);
        if (!store.active) continue;
        if (category && store.category !== category) continue;
        if (search && !store.name.toLowerCase().includes(search.toLowerCase())) continue;
        stores.push({ id: store.id, name: store.name, description: store.description, category: store.category, rating: store.rating, level: store.level, verified: store.verified, location: store.location, priceRange: store.priceRange });
      }
    }
    return res.status(200).json({ success: true, stores });
  }

  if (action === 'my_store') {
    const storeId = await redis.get(`sundies:seller:${sai288Addr}`);
    if (!storeId) return res.status(404).json({ error: 'No store found.' });
    const raw = await redis.get(`sundies:store:${storeId}`);
    return res.status(200).json({ success: true, store: JSON.parse(raw) });
  }

  if (action === 'update') {
    const storeId = await redis.get(`sundies:seller:${sai288Addr}`);
    if (!storeId) return res.status(404).json({ error: 'No store found.' });
    const raw = await redis.get(`sundies:store:${storeId}`);
    const store = JSON.parse(raw);
    const fields = ['name','description','about','openHour','closeHour','contact','location','priceRange','category'];
    fields.forEach(f => { if (req.body[f] !== undefined) store[f] = req.body[f]; });
    await redis.set(`sundies:store:${storeId}`, JSON.stringify(store));
    return res.status(200).json({ success: true });
  }

  return res.status(400).json({ error: 'Unknown action.' });
}

export default withAuth(handler, ["list", "get"]);
