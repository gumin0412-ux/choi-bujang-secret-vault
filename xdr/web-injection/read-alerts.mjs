import { readFile } from 'node:fs/promises';

export async function readAlerts() {
  const file = new URL('../fixtures/web-injection.json', import.meta.url);
  const { alerts } = JSON.parse(await readFile(file, 'utf8'));

  return alerts.map(({ timestamp, data, rule }) => ({
    timestamp,
    srcip: data.srcip,
    srcuser: data.srcuser ?? null,
    level: rule.level,
    description: rule.description,
  }));
}