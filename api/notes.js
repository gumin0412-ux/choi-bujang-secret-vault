export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({
      error: 'Method not allowed'
    });
  }

  const url = (process.env.SUPABASE_URL || '').trim();
  const key = (process.env.SUPABASE_SECRET_KEY || '').trim();

  const urlOK = /^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(url);
  const keyOK = /^sb_secret_[A-Za-z0-9_-]+$/.test(key);

  if (!urlOK || !keyOK) {
    console.error('SUPABASE_CONFIG_INVALID', {
      urlOK, keyOK
    });

    return res.status(503).json({
      error: '서버 환경변수를 확인해 주세요.'
    });
  }

  try {
    const endpoint = new URL('/rest/v1/notes', url);

    endpoint.searchParams.set('select', 'title,content');
    endpoint.searchParams.set('order', 'id.asc');

    const response = await fetch(endpoint, {
      method: 'GET',
      headers: {
        apikey: key,
        Accept: 'application/json'
      },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(10000)
    });

    if (!response.ok) {
      console.error('SUPABASE_HTTP_ERROR', {
        status: response.status
      });

      return res.status(502).json({
        error: '자료를 불러올 수 없습니다.'
      });
    }

    const data = await response.json();

    if (!Array.isArray(data)) {
      return res.status(502).json({
        error: '자료 형식 오류'
      });
    }

    return res.status(200).json({
      sampleMarker: 'SAMPLE_NOTE_1',
      notes: data.map(({ title, content }) => ({
        title, content
      }))
    });

  } catch {
    console.error('SUPABASE_FETCH_FAILED');

    return res.status(502).json({
      error: '자료를 불러올 수 없습니다.'
    });
  }
}