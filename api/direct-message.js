import { randomBytes } from 'crypto';
import { redis, OWNER_SAI288, getSession } from '../lib/config.js';

const valid = a => typeof a === 'string' && /^[0-9A-F]{72}$/i.test(a);
const thread = (a,b) => 'direct:dm:thread:' + [a,b].sort().join(':');

export default async function handler(req,res) {
  if(req.method !== 'POST') return res.status(405).json({error:'Method not allowed'});
  try {
    const me = await getSession(req);
    if(!me) return res.status(401).json({error:'Sesi tidak valid.'});
    if(!valid(OWNER_SAI288)) return res.status(503).json({error:'OWNER_SAI288 belum dikonfigurasi.'});

    const owner = OWNER_SAI288.toUpperCase();
    const {action} = req.body || {};

    if(action === 'list') {
      const key = me === owner ? 'direct:dm:owner-inbox' : thread(me,owner);
      const rows = await redis.lrange(key,0,199) || [];
      return res.status(200).json({
        success:true,
        owner:me === owner,
        messages:rows.map(x=>JSON.parse(x)).reverse()
      });
    }

    if(action === 'send') {
      const message = String(req.body.message || '').trim();
      if(!message || message.length > 2000)
        return res.status(400).json({error:'Pesan wajib diisi, maksimal 2000 karakter.'});

      const peer = me === owner ? String(req.body.peer || '').toUpperCase() : owner;
      if(!valid(peer) || peer === me)
        return res.status(400).json({error:'Alamat tujuan tidak valid.'});

      const item = {
        id:randomBytes(12).toString('hex'),
        from:me,to:peer,message,createdAt:Date.now()
      };

      const key = thread(me,peer);
      await redis.lpush(key,JSON.stringify(item));
      await redis.ltrim(key,0,499);
      await redis.expire(key,7776000);

      if(me !== owner) {
        await redis.lpush('direct:dm:owner-inbox',JSON.stringify(item));
        await redis.ltrim('direct:dm:owner-inbox',0,999);
      }

      return res.status(200).json({success:true,message:item});
    }

    return res.status(400).json({error:'Action tidak dikenal.'});
  } catch(e) {
    return res.status(500).json({error:'Direct DM gagal diproses.'});
  }
}
