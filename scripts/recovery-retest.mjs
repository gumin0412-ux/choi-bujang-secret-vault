import { readFile } from 'node:fs/promises';
import { runAttackChecks } from '../src/attack-check.mjs';

try {
  const config = JSON.parse(await readFile(new URL('../aleph.config.json', import.meta.url), 'utf8'));
  if (config.step !== 10) throw new Error('10단계 설정이 필요합니다.');
  const checks = await runAttackChecks(config, { onFailure() { process.exitCode = 1; } });
  for (const { attackId, expected, observed } of checks) {
    console.log(`${attackId}\n  기대  ${expected}\n  관측  ${observed}`);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
