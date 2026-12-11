import { isUUID, itemId, requireLogin, responseHeaders } from './notes-api.mjs';

export async function isVerifiedInstructor({ identity, database }) {
  if (identity.kind !== 'student') return false;
  try {
    const { data, error } = await database.auth.admin.getUserById(identity.userId);
    const user = data?.user;
    return !error && user?.id === identity.userId && user.app_metadata?.role === 'instructor';
  } catch {
    return false;
  }
}

// Each server entry point fixes its own audience and whether it accepts an item ID.
export function announcementReader({ audience, byId = false }, login = requireLogin) {
  return async function handler(req, res) {
    responseHeaders(res);
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return res.status(405).json({ error: 'Method not allowed' });
    }

    const auth = await login(req, res);
    if (!auth) return;
    if (audience === 'instructor' && !await isVerifiedInstructor(auth)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const id = byId ? itemId(req) : null;
    if (byId && !isUUID(id)) {
      return res.status(400).json({ error: 'Invalid UUID' });
    }

    const query = auth.database.from('announcements')
      .select('id,title,body')
      .eq('audience', audience);
    const { data, error } = byId
      ? await query.eq('id', id).maybeSingle()
      : await query.order('id');

    if (error) return res.status(502).json({ error: 'Unable to load announcements' });
    if (byId && !data) return res.status(404).json({ error: 'Announcement not found' });
    const format = item => ({
      ...item,
      resourceId: 'announcements:' + item.id
    });
    return res.status(200).json(
      byId ? format(data) : data.map(format)
    );
  };
}
