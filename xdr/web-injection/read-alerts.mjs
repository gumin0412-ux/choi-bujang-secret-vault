import { readFileSync } from 'node:fs';

const fixture = JSON.parse(
  readFileSync(
    new URL('../fixtures/web-injection.json', import.meta.url),
    'utf8'
  )
);

function safeText(value) {
  const text = String(value ?? '');

  if (/password\s*[:=]|token\s*[:=]|secret\s*[:=]|api[_-]?key\s*[:=]|bearer\s+|sb_secret_|PRIVATE KEY|eyJ[A-Za-z0-9_-]+\./i.test(text)) {
    return '[REDACTED]';
  }

  return text.replace(/[\r\n\t]/g, ' ').slice(0, 300);
}

for (const alert of fixture.alerts) {
  const account =
    alert.data?.srcuser ??
    alert.data?.dstuser ??
    alert.data?.user ??
    '';

  console.log(JSON.stringify({
    timestamp: safeText(alert.timestamp),
    srcip: safeText(alert.data?.srcip),
    account: /^user\d+$/i.test(account)
      ? account
      : '[REDACTED]',
    level: Number.isFinite(alert.rule?.level)
      ? alert.rule.level
      : null,
    description: safeText(alert.rule?.description)
  }));
}