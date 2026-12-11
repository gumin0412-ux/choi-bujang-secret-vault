import {
  requireLogin,
  responseHeaders
} from '../../src/notes-api.mjs';

import { prepareServerRecovery } from '../../scripts/restore-note.mjs';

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

    const input = req.body;

    if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.hasOwn(input, 'id') ||
        Object.keys(input).length !== 1 ||
        typeof input.id !== 'string') {
      return res.status(400).json({
        error: 'Invalid request'
      });
    }

    let recovery;
    try {
      recovery = await prepareServerRecovery(env);
    } catch {
      return res.status(503).json({ error: 'Recovery unavailable' });
    }

    if (recovery.ownerId !== auth.identity.userId ||
        recovery.id !== input.id.toLowerCase()) {
      return res.status(404).json({
        error: 'Note not found'
      });
    }

    try {
      const { result, created } = await recovery.restore(auth.database);

      return res.status(
        created ? 201 : 200
      ).json({
        id: recovery.id,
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
