import {
  responseHeaders,
  requireLogin,
  itemId,
  isUUID,
  validNote,
  formatNote
} from '../../src/notes-api.mjs';

export default async function handler(req, res) {
  responseHeaders(res);

  const auth = await requireLogin(req, res);
  if (!auth) return;

  const { identity, database } = auth;
  const id = itemId(req);

  if (!isUUID(id)) {
    return res.status(400).json({
      error: 'Invalid UUID'
    });
  }

  if (req.method === 'GET') {
    const { data, error } = await database
      .from('notes')
      .select('id,title,content')
      .eq('id', id)
      .eq('owner_id', identity.userId)
      .maybeSingle();

    if (error) {
      return res.status(502).json({
        error: 'Unable to read note'
      });
    }

    if (!data) {
      return res.status(404).json({
        error: 'Note not found'
      });
    }

    return res.status(200).json(formatNote(data));
  }

  if (req.method === 'PUT') {
    if (!validNote(req.body)) {
      return res.status(400).json({
        error: 'Invalid note'
      });
    }

    const { data, error } = await database
      .from('notes')
      .update({
        title: req.body.title.trim(),
        content: req.body.body
      })
      .eq('id', id)
      .eq('owner_id', identity.userId)
      .select('id,title,content')
      .maybeSingle();

    if (error) {
      return res.status(502).json({
        error: 'Unable to update note'
      });
    }

    if (!data) {
      return res.status(404).json({
        error: 'Note not found'
      });
    }

    return res.status(200).json(formatNote(data));
  }

  if (req.method === 'DELETE') {
    const { data, error } = await database
      .from('notes')
      .delete()
      .eq('id', id)
      .eq('owner_id', identity.userId)
      .select('id')
      .maybeSingle();

    if (error) {
      return res.status(502).json({
        error: 'Unable to delete note'
      });
    }

    if (!data) {
      return res.status(404).json({
        error: 'Note not found'
      });
    }

    return res.status(200).json({
      deleted: true,
      id
    });
  }

  res.setHeader('Allow', 'GET, PUT, DELETE');

  return res.status(405).json({
    error: 'Method not allowed'
  });
}
