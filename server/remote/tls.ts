import { X509Certificate, createPrivateKey, randomBytes, webcrypto } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';

/**
 * Key pair and self-signed certificate of the HTTPS access (Android app). Made once, on the first switch-on of remote
 * access, and kept in the app data (never in the vault). The app trusts exactly this certificate: its SHA-256
 * fingerprint travels in the pairing QR code, so the certificate carries no addresses and stays valid when they change.
 *
 * Node has no X.509 writer; pkijs (BSD-3-Clause, already in the tree through electron-builder) builds and signs it.
 */

export const CERT_FILE = 'remote-cert.pem';
export const KEY_FILE = 'remote-key.pem';
const VALID_YEARS = 20;

export interface TlsMaterial {
  key: string;
  cert: string;
  /** SHA-256 of the certificate's DER, lower-case hex without separators (64 characters). */
  fingerprint: string;
}

const pem = (label: string, der: ArrayBuffer | Buffer) =>
  `-----BEGIN ${label}-----\n${Buffer.from(der as ArrayBuffer).toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END ${label}-----\n`;

export const fingerprintOf = (certPem: string): string => new X509Certificate(certPem).fingerprint256.replace(/:/g, '').toLowerCase();

async function create(): Promise<{ key: string; cert: string }> {
  // pkijs signs through globalThis.crypto (Node's WebCrypto).
  const keys = (await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as webcrypto.CryptoKeyPair;

  const cert = new pkijs.Certificate();
  cert.version = 2;
  const serial = randomBytes(16);
  serial[0] = (serial[0]! & 0x7f) | 0x40; // positive, and no leading zero byte (DER wants the shortest form)
  cert.serialNumber = new asn1js.Integer({ valueHex: serial });
  const name = () => new pkijs.AttributeTypeAndValue({ type: '2.5.4.3', value: new asn1js.Utf8String({ value: 'Aether' }) });
  cert.issuer.typesAndValues.push(name());
  cert.subject.typesAndValues.push(name());
  const now = Date.now();
  cert.notBefore.value = new Date(now - 24 * 3600_000);
  cert.notAfter.value = new Date(now + VALID_YEARS * 365 * 24 * 3600_000);
  await cert.subjectPublicKeyInfo.importKey(keys.publicKey as CryptoKey);
  await cert.sign(keys.privateKey as CryptoKey, 'SHA-256');

  const der = cert.toSchema(true).toBER(false);
  const pkcs8 = await webcrypto.subtle.exportKey('pkcs8', keys.privateKey);
  return { key: pem('PRIVATE KEY', pkcs8), cert: pem('CERTIFICATE', der) };
}

/** Reads the kept key and certificate, or makes new ones when they are missing or do not belong together. */
export async function loadOrCreateTls(appDir: string): Promise<TlsMaterial> {
  const keyPath = path.join(appDir, KEY_FILE);
  const certPath = path.join(appDir, CERT_FILE);
  const [key, cert] = await Promise.all([fs.readFile(keyPath, 'utf8').catch(() => ''), fs.readFile(certPath, 'utf8').catch(() => '')]);
  if (key && cert) {
    try {
      if (new X509Certificate(cert).checkPrivateKey(createPrivateKey(key))) {
        // A kept key may have been copied in or restored with wider rights.
        await fs.chmod(keyPath, 0o600).catch((err) => console.error('[remote] could not restrict the HTTPS key file:', err));
        return { key, cert, fingerprint: fingerprintOf(cert) };
      }
    } catch {
      /* unreadable: made anew below */
    }
    console.error('[remote] the kept HTTPS certificate is unusable; a new one is made (the app has to pair again)');
  }
  const made = await create();
  await fs.mkdir(appDir, { recursive: true });
  // The key first: a certificate without its key would be useless.
  await fs.writeFile(keyPath, made.key, { mode: 0o600 });
  await fs.writeFile(certPath, made.cert, { mode: 0o600 });
  // writeFile keeps the mode of a file that already existed.
  await Promise.all([fs.chmod(keyPath, 0o600), fs.chmod(certPath, 0o600)]);
  return { ...made, fingerprint: fingerprintOf(made.cert) };
}
