import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { createLoginVerifier } from './verify-login.mjs';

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

export async function requireLogin(req, res) {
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

    verifier ??= createLoginVerifier({
      config,
      supabaseSecretKey: key
    });

    const identity = await verifier(authorization);

    if (!identity) {
      res.status(401).json({ error: 'Invalid login' });
      return null;
    }

    database ??= createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false
      }
    });

    return { identity, database };

  } catch {
    res.status(503).json({ error: 'Service unavailable' });
    return null;
  }
}

export const isUUID = value =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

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
