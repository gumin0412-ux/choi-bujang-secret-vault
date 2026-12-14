import { appendFile, readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { decide } from './decide.mjs';
import { checkAccess as previous } from '../privilege/respond.mjs';

const rules = new Map();
const log = new URL('../alerts.log', import.meta.url);

export async function respond(alert) {
  const result = decide(alert);

  if (result.action === 'record') return result;

  const { id, timestamp, data } = alert;
  const start = Date.parse(timestamp);

  if (!id || !Number.isFinite(start)) {
    throw Error('Invalid event');
  }

  const item = {
    id,
    at: timestamp,
    ...result
  };

  if (result.action === 'block') {
    const dst = data?.dstip;

    if (!isIP(dst)) {
      throw Error('Invalid destination');
    }

    const end = start + 900000;

    item.expiresAt = new Date(end).toISOString();

    rules.set(id, {
      dst,
      start,
      end,
      alertId: id,
      expiresAt: item.expiresAt
    });
  }

  await appendFile(
    log,
    JSON.stringify(item) + '\n',
    'utf8'
  );

  return result;
}

export async function checkAccess(req, src, dst, now = Date.now()) {
  for (const r of rules.values()) {
    if (
      dst === r.dst &&
      now >= r.start &&
      now < r.end
    ) {
      return {
        decision: 'deny',
        alertId: r.alertId,
        expiresAt: r.expiresAt
      };
    }
  }

  return previous(req, src, now);
}

export async function replay() {
  rules.clear();

  const file = new URL(
    '../fixtures/exfiltration.json',
    import.meta.url
  );

  const { alerts } = JSON.parse(
    await readFile(file, 'utf8')
  );

  const counts = {
    block: 0,
    alert: 0,
    record: 0
  };

  alerts.sort(
    (a,b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)
  );

  for (const a of alerts) {
    const { action } = await respond(a);
    counts[action]++;

    const req = {
      requestId: a.id,
      subjectId: a.data.srcuser,
      deviceRegistered: true,
      service: 'notes',
      method: 'GET',
      path: '/notes/sample',
      route: 'GET /notes/:id'
    };

    const v = await checkAccess(
      req,
      a.data.srcip,
      a.data.dstip,
      Date.parse(a.timestamp)
    );

    if (v.decision !== (
      action === 'block' ? 'deny' : 'allow'
    )) {
      throw Error('Replay failed: ' + a.id);
    }
  }

  console.log(counts);
}