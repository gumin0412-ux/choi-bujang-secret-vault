import { authenticate, responseHeaders } from '../../src/notes-api.mjs';
import { deviceErrorResponse, requestRegistration, verifyDevice } from '../../src/device-approval.mjs';

export default async function handler(req, res) {
  responseHeaders(res);
  const auth = await authenticate(req, res);
  if (!auth) return;
  try {
    if (req.method === 'POST') return res.status(200).json(await requestRegistration(req, auth));
    if (req.method === 'GET') return res.status(200).json(await verifyDevice(req, auth));
    res.setHeader('Allow', 'POST, GET');
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    return deviceErrorResponse(res, error);
  }
}
