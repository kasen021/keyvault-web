import { randomBytes } from 'crypto';
import { redis, getSession } from '../lib/config.js';

const SERVICES = {
  activity: {
    name: 'Aktivitas Terbaru',
    price: 40000
  },
  gossip: {
    name: 'Gosip',
    price: 70000
  },
  cryptanalysis: {
    name: 'Cryptanalysis',
    price: 80000
  }
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  try {
    const address = await getSession(req);

    if (!address) {
      return res.status(401).json({ error: 'Sesi tidak valid.' });
    }

    const { service } = req.body || {};
    const selected = SERVICES[service];

    if (!selected) {
      return res.status(400).json({ error: 'Layanan tidak tersedia.' });
    }

    const order = {
      id: randomBytes(8).toString('hex').toUpperCase(),
      service,
      name: selected.name,
      price: selected.price,
      address,
      status: 'pending',
      payment: null,
      createdAt: Date.now()
    };

    await redis.set(
      'consultant:order:' + order.id,
      JSON.stringify(order),
      { ex: 7776000 }
    );

    return res.status(201).json({
      success: true,
      order
    });

  } catch (error) {
    return res.status(500).json({
      error: 'Pesanan gagal dibuat.'
    });
  }
}
