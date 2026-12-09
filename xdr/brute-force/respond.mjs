import { readFile, writeFile, appendFile } from 'node:fs/promises';

const fixture = JSON.parse(
  await readFile(
    new URL('../fixtures/brute-force.json', import.meta.url),
    'utf8'
  )
);

const result = JSON.parse(
  await readFile(
    new URL('./result.json', import.meta.url),
    'utf8'
  )
);

const rules = [];
const logs = [];

for (const decision of result.decisions) {
  const alert = fixture.alerts.find(
    item => item.id === decision.alertId
  );

  if (!alert) continue;

  if (!/^[a-zA-Z0-9_.-]{1,80}$/.test(decision.alertId)) continue;

  const reason = [
    'password_guessing',
    'password_spraying'
  ].includes(decision.reason)
    ? decision.reason
    : 'no_matching_pattern';

  if (decision.action === 'block' &&
      decision.confidence >= 0.85) {

    rules.push({
      action: 'deny',
      status: 'candidate',
      alertId: decision.alertId,
      reason,
      expiresAt: new Date(
        Date.now() + 15 * 60 * 1000
      ).toISOString()
    });
  }

  if (decision.action === 'block' ||
      decision.action === 'alert') {

    logs.push(JSON.stringify({
      at: new Date().toISOString(),
      alertId: decision.alertId,
      action: decision.action,
      confidence: decision.confidence,
      reason
    }));
  }
}

await writeFile(
  new URL('./deny-candidates.json', import.meta.url),
  JSON.stringify(rules, null, 2) + '\n',
  'utf8'
);

if (logs.length) {
  await appendFile(
    new URL('../alerts.log', import.meta.url),
    logs.join('\n') + '\n',
    'utf8'
  );
}

console.log('Deny candidates:', rules.length);
console.log('Alert records:', logs.length);
console.log('ZTNA integration: not connected');