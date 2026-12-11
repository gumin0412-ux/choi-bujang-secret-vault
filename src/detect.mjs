// Only accept events supplied by the verified engine.
// Read only at, method and identity.sub.

const WINDOW_MS = 10 * 60 * 1000;
const LIMIT = 120;

function readEvent(event) {
  if (!event || typeof event !== 'object') return null;

  const at = event.at;
  const method = event.method;
  const sub = event.identity?.sub;

  if (
    typeof at !== 'string' ||
    typeof method !== 'string' ||
    typeof sub !== 'string' ||
    !sub.trim()
  ) {
    return null;
  }

  const time = Date.parse(at);

  if (!Number.isFinite(time)) return null;

  return { time, method, sub };
}

export function detect(events) {
  if (!Array.isArray(events)) {
    throw new TypeError('invalid_detection_events');
  }

  const bySubject = new Map();

  for (const event of events) {
    const item = readEvent(event);

    if (!item || item.method !== 'GET') continue;

    if (!bySubject.has(item.sub)) {
      bySubject.set(item.sub, []);
    }

    bySubject.get(item.sub).push(item.time);
  }

  for (const [subject, times] of bySubject) {
    times.sort((a, b) => a - b);

    let left = 0;

    for (let right = 0; right < times.length; right++) {
      while (times[right] - times[left] > WINDOW_MS) {
        left++;
      }

      if (right - left + 1 > LIMIT) {
        return {
          action: 'propose_revocation',
          reasonCode: 'burst_read',
          subject
        };
      }
    }
  }

  return { action: 'observe' };
}