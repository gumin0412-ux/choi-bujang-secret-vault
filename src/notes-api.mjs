import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { createLoginVerifier } from './verify-login.mjs';
import { requireApprovedDevice } from './device-approval.mjs';

const config = JSON.parse(
  readFileSync(
    new URL('../aleph.config.json', import.meta.url),
    'utf8'
  )
);

let verifier;
let database;

export function responseHeaders(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

// Enrollment/status may authenticate without vault access. All vault routes use requireLogin.
export async function authenticate(req, res) {
  const authorization = req.headers.authorization;

  if (!authorization) {
    res.status(401).json({ error: 'Login required' });
    return null;
  }

  try {
    const url = (process.env.SUPABASE_URL || '').trim();
    const key = (process.env.SUPABASE_SECRET_KEY || '').trim();

    if (!url || !key) {
      throw new Error('Configuration unavailable');
    }

    if (new URL(url).origin !==
        new URL(config.identityProvider.issuer).origin) {
      throw new Error('Configuration mismatch');
    }

    database ??= createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false
      }
    });
    verifier ??= createLoginVerifier({ config, supabaseClient: database });
    const identity = await verifier(authorization);
    if (!identity) {
      res.status(401).json({ error: 'Invalid login' });
      return null;
    }

    return { identity, database };

  } catch {
    res.status(503).json({ error: 'Service unavailable' });
    return null;
  }
}

export async function requireLogin(req, res) {
  const auth = await authenticate(req, res);
  return auth && requireApprovedDevice(req, res, auth);
}

export const isUUID = value =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

// The item used by storage comes from the signed request path. Query parameters
// (including a second "id") cannot select a different item.
export function itemId(req) {
  return req.url.split('?', 1)[0].split('/').at(-1);
}

export function validNote(body) {
  return body &&
    typeof body.title === 'string' &&
    typeof body.body === 'string' &&
    body.title.trim().length > 0 &&
    body.title.length <= 200 &&
    body.body.length <= 10000;
}

export function formatNote(note) {
  return {
    id: note.id,
    resourceId: 'notes:' + note.id,
    title: note.title,
    body: note.content
  };
}
