import { randomUUID } from 'node:crypto';
import {
  responseHeaders,
  requireLogin,
  isUUID,
  validNote,
  formatNote
} from '../src/notes-api.mjs';

export default async function handler(req, res) {
  responseHeaders(res);

  const auth = await requireLogin(req, res);
  if (!auth) return;

  const { identity, database } = auth;

  if (req.method === 'GET') {
    const { data, error } = await database
      .from('notes')
      .select('id,title,content')
      .eq('owner_id', identity.userId)
      .order('legacy_id', {
        ascending: true,
        nullsFirst: false
      });

    if (error) {
      return res.status(502).json({
        error: 'Unable to load notes'
      });
    }

    return res.status(200).json(data.map(formatNote));
  }

  if (req.method === 'POST') {
    const input = req.body;

    if (!validNote(input)) {
      return res.status(400).json({
        error: 'Invalid note'
      });
    }

    const id = input.id === undefined
      ? randomUUID()
      : input.id;

    if (!isUUID(id)) {
      return res.status(400).json({
        error: 'Invalid UUID'
      });
    }

    const { error } = await database
      .from('notes')
      .insert({
        id,
        title: input.title.trim(),
        content: input.body,
        owner_id: identity.userId
      });

    if (error) {
      return res.status(error.code === '23505' ? 409 : 502)
        .json({ error: 'Unable to create note' });
    }

    return res.status(201).json({ id, resourceId: 'notes:' + id });
  }

  res.setHeader('Allow', 'GET, POST');

  return res.status(405).json({
    error: 'Method not allowed'
  });
}
