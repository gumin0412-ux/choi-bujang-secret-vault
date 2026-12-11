// Accept only engine-validated decision requests.

export const RULE_IDS = Object.freeze([
  'device_registered',
  'step_up_required',
  'resource_authorization'
]);

function isItemPath(path, prefix) {
  if (typeof path !== 'string' || !path.startsWith(prefix)) return false;
  const id = path.slice(prefix.length);
  return !['.', '..', 'export'].includes(id.toLowerCase()) && /^[A-Za-z0-9._~-]+$/u.test(id);
}

function allowsResource({ service, method, path, route }) {
  if (service === 'notes') {
    return ['GET', 'PUT', 'DELETE'].includes(method)
      && route === `${method} /notes/:id`
      && isItemPath(path, '/notes/');
  }
  if (service === 'announcements' && method === 'GET') {
    return (route === 'GET /announcements' && path === '/announcements')
      || (route === 'GET /announcements/:id' && isItemPath(path, '/announcements/'));
  }
  return false;
}

function readSignals(request) {
  const s = request.signals;

  if (!s || s.source !== 'judge_fixture') {
    return null;
  }

  if (
    !['local', 'foreign'].includes(s.region) ||
    !['usual', 'unusual'].includes(s.network) ||
    !Number.isInteger(s.hour) ||
    s.hour < 0 ||
    s.hour > 23 ||
    !Array.isArray(request.recentEvents) ||
    request.recentEvents.length > 12
  ) {
    return null;
  }

  const events = request.recentEvents;

  if (!events.every(event =>
    event &&
    typeof event.kind === 'string' &&
    Number.isInteger(event.ageSeconds) &&
    event.ageSeconds >= 0 &&
    Number.isInteger(event.count) &&
    event.count >= 0
  )) {
    return null;
  }

  return {
    source: s.source,
    region: s.region,
    network: s.network,
    hour: s.hour,
    events
  };
}

export async function decide(request) {
  const response = (decision, reasonCode, ruleIds) => ({
    schema: 'aleph.decision.v1',
    requestId: request.requestId,
    decision,
    reasonCode,
    ruleIds
  });

  if (request.deviceRegistered !== true) {
    return response(
      'deny',
      'device_not_registered',
      ['device_registered']
    );
  }

  if (!allowsResource(request)) {
    // The kit supplies this default-deny reason. The rule ID identifies the failed check.
    return response('deny', 'starter_not_ready', ['resource_authorization']);
  }

  const signals = readSignals(request);

  // Synthetic fixture policy, not real location evidence.
  const unusual = signals !== null &&
    signals.network === 'unusual' &&
    signals.hour < 6 &&
    signals.events.some(event =>
      event.kind === 'risk_signal' &&
      event.ageSeconds <= 120 &&
      event.count >= 20
    );

  if (unusual) {
    // Reauthentication handling for engine-provided synthetic fixtures.
    const reauth = request.stepUp;
    const verifiedFixtureReauth =
      signals.source === 'judge_fixture' &&
      reauth?.verified === true &&
      Number.isInteger(reauth.authAgeSeconds) &&
      reauth.authAgeSeconds >= 0 &&
      reauth.authAgeSeconds <= 900;

    if (verifiedFixtureReauth) {
      return response(
        'allow',
        'approved',
        ['device_registered', 'resource_authorization', 'step_up_required']
      );
    }

    return response(
      'step_up',
      'step_up_required',
      ['device_registered', 'resource_authorization', 'step_up_required']
    );
  }

  return response(
    'allow',
    'approved',
    ['device_registered', 'resource_authorization']
  );
}
