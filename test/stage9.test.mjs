import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detect } from '../src/detect.mjs';

const START = Date.UTC(2026, 9, 1);
const subject = 'learner_fixture';

const observe = { action: 'observe' };

const revoke = {
  action: 'propose_revocation',
  reasonCode: 'burst_read',
  subject
};

function reads(count, interval = 2000, owner = subject, method = 'GET') {
  return Array.from({ length: count }, (_, i) => ({
    at: new Date(START + i * interval).toISOString(),
    method,
    identity: { sub: owner }
  }));
}

test('empty events', () => {
  assert.deepEqual(detect([]), observe);
});

test('normal 30 reads', () => {
  assert.deepEqual(detect(reads(30)), observe);
});

test('exactly 120 reads', () => {
  assert.deepEqual(detect(reads(120)), observe);
});

test('121 reads', () => {
  assert.deepEqual(detect(reads(121)), revoke);
});

test('200 burst reads', () => {
  assert.deepEqual(detect(reads(200)), revoke);
});

test('slow reads', () => {
  assert.deepEqual(detect(reads(200, 7000)), observe);
});

test('separate subjects', () => {
  assert.deepEqual(
    detect([
      ...reads(100),
      ...reads(100, 2000, 'other_fixture')
    ]),
    observe
  );
});

test('non-GET events are excluded', () => {
  assert.deepEqual(
    detect(reads(200, 1000, subject, 'POST')),
    observe
  );
});

test('mixed methods', () => {
  assert.deepEqual(
    detect([
      ...reads(120),
      ...reads(100, 1000, subject, 'PUT')
    ]),
    observe
  );
});

test('unsorted timestamps', () => {
  assert.deepEqual(detect(reads(121).reverse()), revoke);
});

test('exact ten minute boundary', () => {
  assert.deepEqual(detect(reads(121, 5000)), revoke);
});

test('outside ten minute boundary', () => {
  const events = reads(120, 0);

  events.push({
    at: new Date(START + 600001).toISOString(),
    method: 'GET',
    identity: { sub: subject }
  });

  assert.deepEqual(detect(events), observe);
});

test('invalid events do not count', () => {
  assert.deepEqual(
    detect([
      ...reads(120),
      null,
      {},
      { at: 'invalid', method: 'GET', identity: { sub: subject } },
      { at: new Date(START).toISOString(), method: 'GET' }
    ]),
    observe
  );
});

test('only documented event fields are read', () => {
  const events = reads(121);

  for (const event of events) {
    for (const key of ['network', 'device', 'region', 'body', 'token']) {
      Object.defineProperty(event, key, {
        get() { throw new Error('Unexpected field access'); }
      });
    }
  }

  assert.deepEqual(detect(events), revoke);
});

test('input is preserved', () => {
  const events = reads(121).reverse();
  const before = JSON.stringify(events);

  detect(events);

  assert.equal(JSON.stringify(events), before);
});

test('invalid container', () => {
  assert.throws(() => detect(null), TypeError);
});