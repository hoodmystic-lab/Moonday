// api/comments.js
import { kv } from '@vercel/kv';

// Helper to read body safely
async function readBody(req) {
  try { return await new Response(req.body).json(); } catch { return null; }
}

export default async function handler(req, res) {
  // Allow only same-origin by default; CORS not needed for your site
  try {
    if (req.method === 'GET') {
      const date = String(req.query.date || '').slice(0, 10);
      if (!date) return res.status(400).json({ error: 'date required' });

      // If KV not configured, signal fallback
      if (!process.env.KV_URL || !process.env.KV_REST_API_TOKEN) {
        return res.status(503).json({ error: 'kv unavailable' });
      }

      const key = `moonday:comments:${date}`;
      const items = (await kv.lrange(key, 0, -1)).map(JSON.parse);
      return res.status(200).json({ comments: items });

    } else if (req.method === 'POST') {
      // If KV not configured, signal fallback
      if (!process.env.KV_URL || !process.env.KV_REST_API_TOKEN) {
        return res.status(503).json({ error: 'kv unavailable' });
      }

      const body = await readBody(req);
      const date = String(body?.date || '').slice(0, 10);
      let text = String(body?.text || '');
      if (!date || !text) return res.status(400).json({ error: 'date and text required' });

      // sanitize: strip tags & control chars; neutralize links
      text = text.replace(/[\u0000-\u001F\u007F]/g, '').replace(/<[^>]*>/g, '').replace(/https?:\/\/\S+/gi, '[link]').trim();
      if (!text) return res.status(400).json({ error: 'empty text' });
      if (text.length > 300) text = text.slice(0, 300);

      // naive rate limit per IP per 10s using KV
      const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim();
      const rlKey = `moonday:rl:${ip}`;
      const last = await kv.get(rlKey);
      const now = Date.now();
      if (last && now - Number(last) < 10_000) {
        return res.status(429).json({ error: 'Too fast. Wait a few seconds.' });
      }
      await kv.set(rlKey, String(now), { ex: 15 }); // expire quickly

      const item = { id: Math.random().toString(36).slice(2, 8), ts: now, text };
      const key = `moonday:comments:${date}`;
      await kv.rpush(key, JSON.stringify(item));
      await kv.ltrim(key, -100, -1); // keep last 100

      return res.status(200).json({ ok: true, item });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'server error' });
  }
}
