import { createHash, createPublicKey, verify } from 'node:crypto';
import { proofMessage } from '../public/device-proof.js';

const uuid4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const states = new Set(['pending', 'approved', 'denied', 'revoked', 'expired']);
const maxBody = 128 * 1024;

class DeviceError extends Error {
  constructor(code = 403, message = 'Invalid device proof', state) {
    super(message);
    this.code = code;
    this.state = state;
  }
}

export function deviceErrorResponse(res, error) {
  if (error instanceof DeviceError) {
    return res.status(error.code).json({ error: error.message, ...(error.state && { status: error.state }) });
  }
  return res.status(503).json({ error: 'Device approval unavailable', status: 'unavailable' });
}

function identityScope(identity) {
  if (identity.kind === 'student') return 'student';
  if (identity.kind === 'judge' && uuid4.test(identity.runId?.toLowerCase()) &&
      ['a', 'b'].includes(identity.identity)) return 'judge:' + identity.runId.toLowerCase() + ':' + identity.identity;
  throw new DeviceError();
}

function parsePublicKey(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{122}$/u.test(value)) return null;
  try {
    const key = createPublicKey({ key: Buffer.from(value, 'base64url'), type: 'spki', format: 'der' });
    if (key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails.namedCurve === 'prime256v1' &&
        key.export({ type: 'spki', format: 'der' }).toString('base64url') === value) return key;
  } catch { /* Invalid public point or encoding. */ }
  return null;
}

// Vercel's Node helpers expose data/end even when req.body is already parsed.
// Only bytes received from this stream may reach a protected handler.
function readBytes(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const invalid = () => reject(new DeviceError(400, 'Invalid request body'));
    req.on('error', invalid);
    req.on('aborted', invalid);
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBody) return reject(new DeviceError(413, 'Request body too large'));
      chunks.push(chunk);
    });
    req.on('end', () => {
      const length = req.headers['content-length'];
      if (length !== undefined && Number(length) !== size) return invalid();
      resolve(Buffer.concat(chunks));
    });
  });
}

function jsonBody(bytes, req) {
  if (!bytes.length) return undefined;
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/iu.test(req.headers['content-type'] ?? '')) {
    throw new DeviceError(415, 'JSON required');
  }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new DeviceError(400, 'Invalid JSON'); }
}

export async function requestRegistration(req, { identity, database }) {
  const input = jsonBody(await readBytes(req), req);
  if (!input || Object.keys(input).length !== 1 || !parsePublicKey(input.publicKey)) {
    throw new DeviceError(400, 'Expected one P-256 public key');
  }
  const fields = { owner_id: identity.userId, identity_scope: identityScope(identity), public_key: input.publicKey };
  const devices = database.from('stage11_devices');
  let { data, error } = await devices.insert(fields).select('id').single();
  if (error?.code === '23505') {
    // A retry can recover its receipt. It cannot change a decision or extend expiry.
    ({ data, error } = await devices.select('id').match(fields).single());
  }
  if (error || !uuid4.test(data?.id)) throw new Error('Registration unavailable');
  return { id: data.id };
}

export async function verifyDevice(req, { identity, database }) {
  const deviceId = req.headers['x-vault-device'];
  const proofId = req.headers['x-vault-proof'];
  const issuedAt = req.headers['x-vault-time'];
  const signature = req.headers['x-vault-signature'];
  const target = req.url;
  if (![deviceId, proofId, issuedAt, signature, target].every(v => typeof v === 'string') ||
      !uuid4.test(deviceId) || !uuid4.test(proofId) || !/^\d{10}$/u.test(issuedAt) ||
      Math.abs(Date.now() / 1000 - Number(issuedAt)) > 60 || !/^[A-Za-z0-9_-]{86}$/u.test(signature) ||
      !target.startsWith('/') || target.startsWith('//') || /[^\x21-\x7e]|[#\\]/u.test(target)) throw new DeviceError();

  const scope = identityScope(identity);
  const { data, error } = await database.from('stage11_devices').select('public_key')
    .eq('id', deviceId).eq('owner_id', identity.userId).eq('identity_scope', scope).maybeSingle();
  if (error) throw new Error('Registration lookup unavailable');
  if (!data) throw new DeviceError();
  const key = parsePublicKey(data.public_key);
  if (!key) throw new Error('Registered key unavailable');
  const bytes = await readBytes(req);
  const digest = createHash('sha256').update(bytes).digest('base64url');
  const message = proofMessage({ scope, userId: identity.userId, deviceId, method: req.method,
    target, digest, issuedAt, proofId });
  const sig = Buffer.from(signature, 'base64url');
  if (sig.toString('base64url') !== signature ||
      !verify('sha256', Buffer.from(message), { key, dsaEncoding: 'ieee-p1363' }, sig)) throw new DeviceError();

  const consumed = await database.rpc('stage11_consume_proof', {
    p_device_id: deviceId, p_owner_id: identity.userId, p_scope: scope,
    p_public_key: data.public_key, p_proof_id: proofId, p_issued_at: Number(issuedAt)
  });
  if (consumed.error) throw new Error('Proof verification unavailable');
  if (consumed.data === null) throw new DeviceError();
  const { status, expiresAt } = consumed.data;
  if (!states.has(status) || !Number.isFinite(Date.parse(expiresAt))) throw new Error('Invalid approval record');
  req.body = jsonBody(bytes, req);
  return { status, expiresAt };
}

export async function requireApprovedDevice(req, res, auth) {
  try {
    const { status } = await verifyDevice(req, auth);
    if (status !== 'approved') throw new DeviceError(403, 'Device approval required', status);
    return auth;
  } catch (error) {
    deviceErrorResponse(res, error);
    return null;
  }
}
