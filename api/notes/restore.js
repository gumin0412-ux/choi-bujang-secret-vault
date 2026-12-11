import {
  requireLogin,
  responseHeaders
} from '../../src/notes-api.mjs';

import {
  restoreNote,
  verifiedNote
} from '../../scripts/restore-note.mjs';

export function createRestoreHandler(
  login = requireLogin,
  env = process.env
) {
  return async function handler(req, res) {
    responseHeaders(res);

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({
        error: 'Method not allowed'
      });
    }

    const auth = await login(req, res);
    if (!auth) return;

    const encoded = env.STAGE10_BACKUP_BASE64;
    const hash = env.STAGE10_BACKUP_SHA256;

    if (!encoded || !hash) {
      return res.status(503).json({
        error: 'Recovery unavailable'
      });
    }

    let bytes;
    let note;

    try {
      bytes = Buffer.from(encoded, 'base64');
      note = verifiedNote(bytes, hash);
    } catch {
      return res.status(503).json({
        error: 'Invalid server backup'
      });
    }

    const input = req.body;

    if (!input ||
        Object.keys(input).length !== 1 ||
        typeof input.id !== 'string') {
      return res.status(400).json({
        error: 'Invalid request'
      });
    }

    if (note.owner_id !== auth.identity.userId ||
        note.id !== input.id.toLowerCase()) {
      return res.status(404).json({
        error: 'Note not found'
      });
    }

    try {
      const result = await restoreNote(
        bytes, hash, auth.database
      );

      return res.status(
        result === 'restored' ? 201 : 200
      ).json({
        id: note.id,
        result
      });
    } catch {
      return res.status(409).json({
        error: 'Recovery could not be verified'
      });
    }
  };
}

export default createRestoreHandler();