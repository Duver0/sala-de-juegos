import { neon } from '@neondatabase/serverless';
import { handle } from '../lib/room.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Usa POST' });
  try {
    const sql = neon(process.env.DATABASE_URL);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(await handle((text, params) => sql.query(text, params), req.body));
  } catch (e) {
    if (!e.status) console.error(e);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Error del servidor' });
  }
}
