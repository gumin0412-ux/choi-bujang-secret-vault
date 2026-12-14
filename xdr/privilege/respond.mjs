import { appendFile, readFile } from 'node:fs/promises';

import { decide } from './decide.mjs';
import { checkAccess as ztna } from '../persistence/respond.mjs';

const log = new URL('../alerts.log', import.meta.url);
const rules = new Map();

export async function respond(alert) {
  const result = decide(alert);
  const account = alert.data?.srcuser;
  const start = Date.parse(alert.timestamp);
  const id = alert.id;

  if (!id || !Number.isFinite(start)) {
    throw Error('경보 ID 또는 시각 오류');
  }

  if (result.action === 'record') return result;

  if (result.action === 'block' && !(typeof account === 'string' && account.trim())) {
    throw Error('계정 오류');
  }

  const item = {
    id,
    at: alert.timestamp,
    ...result
  };

  if (result.action === 'block') {
    item.expiresAt = new Date(start + 3 * 60000).toISOString();

    rules.set(id, {
      account,
      start,
      expiresAt: item.expiresAt,
      alertId: id
    });
  }

  await appendFile(log, JSON.stringify(item) + '\n', 'utf8');
  return result;
}

export async function checkAccess(request, verifiedIp, now = Date.now()) {
  for (const rule of rules.values()) {
    if (
      rule.account === request.subjectId &&
      rule.start <= now &&
      now < Date.parse(rule.expiresAt)
    ) {
      return {
        decision: 'deny',
        alertId: rule.alertId,
        expiresAt: rule.expiresAt
      };
    }
  }

  return ztna(request, verifiedIp, now);
}

export async function replay() {
  const file = new URL('../fixtures/privilege.json', import.meta.url);
  const { alerts } = JSON.parse(await readFile(file, 'utf8'));

  const counts = {
    block: 0,
    alert: 0,
    record: 0
  };

  for (const alert of alerts) {
    const result = await respond(alert);
    counts[result.action]++;
  }

  for (const alert of alerts) {
    const at = Date.parse(alert.timestamp);

    const request = {
      requestId: alert.id,
      subjectId: alert.data.srcuser,
      deviceRegistered: true,
      service: 'notes',
      method: 'GET',
      path: '/notes/sample',
      route: 'GET /notes/:id'
    };

    const verdict = await checkAccess(
      request,
      alert.data.srcip,
      at
    );

    const expected = decide(alert).action === 'block'
      ? 'deny'
      : 'allow';

    if (verdict.decision !== expected) {
      throw Error('연결 확인 실패: ' + alert.id);
    }
  }

  console.log(counts);
}