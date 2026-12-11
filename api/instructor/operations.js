import { isVerifiedInstructor } from '../../src/announcements-api.mjs';
import { requireLogin, responseHeaders } from '../../src/notes-api.mjs';
import { collectEvidence } from '../../src/operations-evidence.mjs';

export function createOperationsHandler(collect = collectEvidence) {
  return async function handler(req, res) {
    responseHeaders(res);
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.setHeader('Allow', 'GET, HEAD');
      return res.status(405).json({ error: 'Method not allowed' });
    }
    const auth = await requireLogin(req, res);
    if (!auth) return;
    if (!await isVerifiedInstructor(auth)) return res.status(403).json({ error: 'Instructor role required' });
    if (req.method === 'HEAD') return res.status(200).end();
    try {
      return res.status(200).json(await collect({ database: auth.database }));
    } catch {
      return res.status(503).json({ error: 'Operations unavailable' });
    }
  };
}

export default createOperationsHandler();
