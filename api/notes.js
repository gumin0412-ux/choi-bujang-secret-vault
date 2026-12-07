import { createClient } from '@supabase/supabase-js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) return res.status(503).json({ error: '자료 서비스 설정을 확인해 주세요.' });
  try {
    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const { data, error } = await db.from('notes').select('title,content').order('id', { ascending: true });
    if (error || !Array.isArray(data)) return res.status(502).json({ error: '자료를 불러올 수 없습니다.' });
    return res.status(200).json({ sampleMarker: 'SAMPLE_NOTE_1', notes: data.map(({title, content}) => ({title, content})) });
  } catch {
    return res.status(502).json({ error: '자료를 불러올 수 없습니다.' });
  }
}
