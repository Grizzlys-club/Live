// Erzeugt ein VAPID-Schlüsselpaar für Push-Benachrichtigungen (wird nur einmal gebraucht).
const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const jwk = await crypto.subtle.exportKey('jwk', k.privateKey);
const pub = Buffer.from(await crypto.subtle.exportKey('raw', k.publicKey)).toString('base64url');
process.stdout.write(JSON.stringify({ priv: JSON.stringify(jwk), pub }));
