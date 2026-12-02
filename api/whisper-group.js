import { Redis } from '@upstash/redis';

const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN,
});

const PACKAGES = {
  basic: { price: 70000, storage: 3221225472, maxMembers: 3, dm: false },
  pro: { price: 700000, storage: 7516192768, maxMembers: 10, dm: true },
  storage_add: { price: 700000, storage: 7516192768 },
};

const BTC_ADDR = '12EDhTKuQY5yarNA3SJHtL9NmRiAEMZwA3';

function genId(len = 12) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  for (let i = 0; i < len; i++) id += chars[Math.floor(Math.random() * chars.length)];
  return id;
}

async function verifyTXID(txid, minSatoshi) {
  try {
    const r = await fetch(`https://blockstream.info/api/tx/${txid}`);
    if (!r.ok) return { valid: false, reason: 'TXID not found.' };
    const tx = await r.json();
    const out = tx.vout?.find(o => o.scriptpubkey_address === BTC_ADDR);
    if (!out) return { valid: false, reason: 'Payment not sent to correct address.' };
    if (out.value < minSatoshi) return { valid: false, reason: 'Payment too low.' };
    return { valid: true, satoshi: out.value };
  } catch {
    return { valid: false, reason: 'Could not verify. Try again.' };
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { action, address, txid, groupId, name, keyType, message, vote, pkg, targetAddr, duration, feature } = req.body;

  if (action === 'create') {
    if (!address || !txid || !pkg) return res.status(400).json({ error: 'Missing fields.' });
    const p = PACKAGES[pkg];
    if (!p) return res.status(400).json({ error: 'Invalid package.' });
    const alreadyUsed = await redis.get(`wg:txid:${txid}`);
    if (alreadyUsed) return res.status(400).json({ error: 'TXID already used.' });
    const minSat = Math.floor(p.price / 1000);
    const verify = await verifyTXID(txid, minSat);
    if (!verify.valid) return res.status(400).json({ error: verify.reason });
    const gid = genId(10);
    const inviteCode = genId(16);
    const group = {
      id: gid, inviteCode, name: name || 'Whisper Group',
      owner: address, members: [address],
      keyTypes: { [address]: keyType || 'odd' },
      locked: false, hidden: false, createdAt: Date.now(),
      storageSlots: [{ used: 0, max: p.storage, pkg }],
      currentSlot: 0,
      maxMembers: p.maxMembers,
      lockVotes: {}, hideVotes: {},
      messages: [],
      hiddenChats: {},
      dontPeek: {},
    };
    await redis.set(`wg:txid:${txid}`, gid);
    await redis.set(`wg:group:${gid}`, JSON.stringify(group));
    await redis.set(`wg:invite:${inviteCode}`, gid);
    await redis.lpush(`wg:member:${address}`, gid);
    return res.status(200).json({
      success: true, groupId: gid, inviteCode,
      inviteLink: `https://keyvault-web-five.vercel.app/whisper?invite=${inviteCode}`,
    });
  }

  if (action === 'create_owner') {
    if (!address) return res.status(400).json({ error: 'Missing address.' });
    const gid = genId(10);
    const inviteCode = genId(16);
    const group = {
      id: gid, inviteCode, name: name || 'Whisper Group',
      owner: address, members: [address],
      keyTypes: { [address]: keyType || 'odd' },
      locked: false, hidden: false, createdAt: Date.now(),
      storageSlots: [{ used: 0, max: PACKAGES.pro.storage, pkg: 'pro' }],
      currentSlot: 0,
      maxMembers: PACKAGES.pro.maxMembers,
      lockVotes: {}, hideVotes: {},
      messages: [],
      hiddenChats: {},
      dontPeek: {},
    };
    await redis.set(`wg:group:${gid}`, JSON.stringify(group));
    await redis.set(`wg:invite:${inviteCode}`, gid);
    await redis.lpush(`wg:member:${address}`, gid);
    return res.status(200).json({
      success: true, groupId: gid, inviteCode,
      inviteLink: `https://keyvault-web-five.vercel.app/whisper?invite=${inviteCode}`,
    });
  }

  if (action === 'add_storage') {
    if (!address || !txid || !groupId) return res.status(400).json({ error: 'Missing fields.' });
    const alreadyUsed = await redis.get(`wg:txid:${txid}`);
    if (alreadyUsed) return res.status(400).json({ error: 'TXID already used.' });
    const minSat = Math.floor(PACKAGES.storage_add.price / 1000);
    const verify = await verifyTXID(txid, minSat);
    if (!verify.valid) return res.status(400).json({ error: verify.reason });
    const raw = await redis.get(`wg:group:${groupId}`);
    if (!raw) return res.status(404).json({ error: 'Group not found.' });
    const group = JSON.parse(raw);
    if (!group.members.includes(address)) return res.status(403).json({ error: 'Not a member.' });
    group.storageSlots.push({ used: 0, max: PACKAGES.storage_add.storage, pkg: 'storage_add' });
    await redis.set(`wg:txid:${txid}`, groupId);
    await redis.set(`wg:group:${groupId}`, JSON.stringify(group));
    return res.status(200).json({ success: true, slots: group.storageSlots.length });
  }

  if (action === 'join') {
    if (!address || !req.body.inviteCode) return res.status(400).json({ error: 'Missing fields.' });
    const gid = await redis.get(`wg:invite:${req.body.inviteCode}`);
    if (!gid) return res.status(404).json({ error: 'Invalid invite link.' });
    const raw = await redis.get(`wg:group:${gid}`);
    if (!raw) return res.status(404).json({ error: 'Group not found.' });
    const group = JSON.parse(raw);
    if (group.locked) return res.status(403).json({ error: 'Group is locked.' });
    if (group.members.includes(address)) return res.status(400).json({ error: 'Already a member.' });
    if (group.members.length >= group.maxMembers) return res.status(403).json({ error: 'Group is full.' });
    group.members.push(address);
    group.keyTypes[address] = keyType || 'odd';
    await redis.set(`wg:group:${gid}`, JSON.stringify(group));
    await redis.lpush(`wg:member:${address}`, gid);
    return res.status(200).json({ success: true, groupId: gid, name: group.name, members: group.members.length });
  }

  if (action === 'send') {
    if (!address || !groupId || !message) return res.status(400).json({ error: 'Missing fields.' });
    const raw = await redis.get(`wg:group:${groupId}`);
    if (!raw) return res.status(404).json({ error: 'Group not found.' });
    const group = JSON.parse(raw);
    if (!group.members.includes(address)) return res.status(403).json({ error: 'Not a member.' });
    if (group.hidden) return res.status(403).json({ error: 'Conversation is hidden.' });
    const slot = group.storageSlots[group.currentSlot];
    const msgBytes = Buffer.byteLength(message, 'utf8');
    if (slot.used + msgBytes > slot.max) {
      if (group.currentSlot + 1 < group.storageSlots.length) {
        group.currentSlot++;
      } else {
        return res.status(400).json({ error: 'Storage full. Add more storage to continue.' });
      }
    }
    group.storageSlots[group.currentSlot].used += msgBytes;
    const dontPeek = req.body.dontPeek || [];
    const hideAfter = req.body.hideAfter || null;
    const msg = {
      id: genId(8), from: address, text: message,
      ts: Date.now(), dontPeek, hideAfter,
      hidden: false,
    };
    group.messages.push(msg);
    if (group.messages.length > 500) group.messages = group.messages.slice(-500);
    await redis.set(`wg:group:${groupId}`, JSON.stringify(group));
    return res.status(200).json({ success: true, messageId: msg.id });
  }

  if (action === 'hide_my_chat') {
    if (!address || !groupId) return res.status(400).json({ error: 'Missing fields.' });
    const raw = await redis.get(`wg:group:${groupId}`);
    if (!raw) return res.status(404).json({ error: 'Group not found.' });
    const group = JSON.parse(raw);
    if (!group.members.includes(address)) return res.status(403).json({ error: 'Not a member.' });
    const enable = req.body.enable !== false;
    if (!group.hiddenChats) group.hiddenChats = {};
    group.hiddenChats[address] = enable;
    await redis.set(`wg:group:${groupId}`, JSON.stringify(group));
    return res.status(200).json({ success: true, hidden: enable });
  }

  if (action === 'messages') {
    if (!address || !groupId) return res.status(400).json({ error: 'Missing fields.' });
    const raw = await redis.get(`wg:group:${groupId}`);
    if (!raw) return res.status(404).json({ error: 'Group not found.' });
    const group = JSON.parse(raw);
    if (!group.members.includes(address)) return res.status(403).json({ error: 'Not a member.' });
    const now = Date.now();
    const msgs = (group.messages || []).slice(-100).filter(m => {
      if (group.hiddenChats?.[m.from] && m.from !== address) return false;
      if (m.dontPeek?.includes(address)) return false;
      if (m.hideAfter && now > m.ts + m.hideAfter) return false;
      return true;
    });
    const slot = group.storageSlots[group.currentSlot];
    return res.status(200).json({
      success: true, name: group.name,
      members: group.members.length, maxMembers: group.maxMembers,
      locked: group.locked, hidden: group.hidden,
      inviteCode: group.inviteCode,
      messages: group.hidden ? [] : msgs,
      storageUsed: slot.used, storageMax: slot.max,
      storageSlots: group.storageSlots.length,
      currentSlot: group.currentSlot,
    });
  }

  if (action === 'vote_lock') {
    if (!address || !groupId) return res.status(400).json({ error: 'Missing fields.' });
    const raw = await redis.get(`wg:group:${groupId}`);
    if (!raw) return res.status(404).json({ error: 'Group not found.' });
    const group = JSON.parse(raw);
    if (!group.members.includes(address)) return res.status(403).json({ error: 'Not a member.' });
    if (group.locked) return res.status(400).json({ error: 'Already locked.' });
    group.lockVotes[address] = vote === true;
    const yes = Object.values(group.lockVotes).filter(v => v).length;
    const no = Object.values(group.lockVotes).filter(v => !v).length;
    if (no > 0) {
      group.lockVotes = {};
      await redis.set(`wg:group:${groupId}`, JSON.stringify(group));
      return res.status(200).json({ success: true, status: 'reset', reason: 'Someone voted No.' });
    }
    if (yes === group.members.length) {
      group.locked = true;
      group.lockVotes = {};
      await redis.set(`wg:group:${groupId}`, JSON.stringify(group));
      return res.status(200).json({ success: true, status: 'locked' });
    }
    await redis.set(`wg:group:${groupId}`, JSON.stringify(group));
    return res.status(200).json({ success: true, status: 'pending', yes, total: group.members.length });
  }

  if (action === 'vote_hide') {
    if (!address || !groupId) return res.status(400).json({ error: 'Missing fields.' });
    const raw = await redis.get(`wg:group:${groupId}`);
    if (!raw) return res.status(404).json({ error: 'Group not found.' });
    const group = JSON.parse(raw);
    if (!group.members.includes(address)) return res.status(403).json({ error: 'Not a member.' });
    group.hideVotes[address] = vote === true;
    const yes = Object.values(group.hideVotes).filter(v => v).length;
    const majority = Math.floor(group.members.length / 2) + 1;
    if (yes >= majority) {
      group.hidden = !group.hidden;
      group.hideVotes = {};
      await redis.set(`wg:group:${groupId}`, JSON.stringify(group));
      return res.status(200).json({ success: true, status: group.hidden ? 'hidden' : 'visible' });
    }
    await redis.set(`wg:group:${groupId}`, JSON.stringify(group));
    return res.status(200).json({ success: true, status: 'pending', yes, needed: majority, total: group.members.length });
  }

  if (action === 'my_groups') {
    if (!address) return res.status(400).json({ error: 'Missing address.' });
    const gids = await redis.lrange(`wg:member:${address}`, 0, 20);
    const groups = [];
    for (const gid of gids) {
      const raw = await redis.get(`wg:group:${gid}`);
      if (raw) {
        const g = JSON.parse(raw);
        groups.push({ id: g.id, name: g.name, members: g.members.length, maxMembers: g.maxMembers, locked: g.locked, hidden: g.hidden });
      }
    }
    return res.status(200).json({ success: true, groups });
  }

  return res.status(400).json({ error: 'Unknown action.' });
}
