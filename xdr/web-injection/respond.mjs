import {
  readFile,
  writeFile,
  appendFile
} from 'node:fs/promises';

const result = JSON.parse(
  await readFile(
    new URL('./result.json', import.meta.url),
    'utf8'
  )
);

const rules = [];
const logs = [];

const allowedReasons = [
  'sql_injection',
  'cross_site_scripting',
  'path_traversal',
  'command_injection',
  't1190_unconfirmed'
];

for (const decision of result.decisions) {
  if (!/^wi-\d+$/.test(decision.alertId)) continue;

  const reason = allowedReasons.includes(decision.reason)
    ? decision.reason
    : 'unconfirmed';

  if (
    decision.action === 'block' &&
    decision.confidence >= 0.85 &&
    reason !== 'unconfirmed' &&
    reason !== 't1190_unconfirmed'
  ) {
    rules.push({
      moduleKey: 'web-injection',
      action: 'deny',
      status: 'candidate',
      alertId: decision.alertId,
      reason,
      expiresAt: new Date(
        Date.now() + 15 * 60 * 1000
      ).toISOString()
    });
  }

  if (
    decision.action === 'block' ||
    decision.action === 'alert'
  ) {
    logs.push(JSON.stringify({
      at: new Date().toISOString(),
      moduleKey: 'web-injection',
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