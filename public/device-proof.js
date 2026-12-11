// The server supplies the authenticated subject and the received HTTP target/body digest.
export function proofMessage({ scope, userId, deviceId, method, target, digest, issuedAt, proofId }) {
  return JSON.stringify(['vault-device-v1', scope, userId.toLowerCase(), deviceId,
    method, target, digest, issuedAt, proofId]);
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

export async function createDeviceKey() {
  const keys = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']
  );
  const publicKey = base64url(await crypto.subtle.exportKey('spki', keys.publicKey));
  return { privateKey: keys.privateKey, publicKey };
}

export async function signDeviceRequest(privateKey, { scope, userId, deviceId, method, target, body = '' }) {
  const encoder = new TextEncoder();
  const digest = base64url(await crypto.subtle.digest('SHA-256', encoder.encode(body)));
  const issuedAt = String(Math.floor(Date.now() / 1000));
  const proofId = crypto.randomUUID();
  const message = proofMessage({ scope, userId, deviceId, method, target, digest, issuedAt, proofId });
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey, encoder.encode(message)
  );
  return {
    'x-vault-device': deviceId, 'x-vault-proof': proofId,
    'x-vault-time': issuedAt, 'x-vault-signature': base64url(signature)
  };
}
