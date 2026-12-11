import {
  requireLogin,
  itemId,
  responseHeaders,
  isUUID
} from '../../../src/notes-api.mjs';

import {
  isVerifiedInstructor
} from '../../../src/announcements-api.mjs';

export default async function handler(req, res) {
  responseHeaders(res);

  const auth = await requireLogin(req, res);
  if (!auth) return;

  if (!await isVerifiedInstructor(auth)) {
    return res.status(403).json({
      error: 'Instructor permission required'
    });
  }

  if (req.method !== 'PUT') {
    res.setHeader('Allow', 'PUT');
    return res.status(405).json({
      error: 'Method not allowed'
    });
  }

  const id = itemId(req);

  if (!isUUID(id)) {
    return res.status(400).json({
      error: 'Invalid ID'
    });
  }

  const input = req.body;

  if (!input ||
      typeof input.title !== 'string' ||
      typeof input.body !== 'string' ||
      !input.title.trim() ||
      input.title.length > 200 ||
      input.body.length > 10000) {
    return res.status(400).json({
      error: 'Invalid announcement'
    });
  }

  const { data, error } = await auth.database
    .from('announcements')
    .update({
      title: input.title.trim(),
      body: input.body
    })
    .eq('id', id)
    .eq('audience', 'class')
    .select('id,title,body')
    .maybeSingle();

  if (error) {
    return res.status(502).json({
      error: 'Unable to update announcement'
    });
  }

  if (!data) {
    return res.status(404).json({
      error: 'Announcement not found'
    });
  }

  return res.status(200).json({
    ...data,
    resourceId: 'announcements:' + data.id
  });
}
