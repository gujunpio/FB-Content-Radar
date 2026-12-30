const encoder = new TextEncoder();

/**
 * Compute lowercase hex SHA-256 digest using Web Crypto.
 */
export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return bytesToHex(new Uint8Array(digest));
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function hexToBytes(hex: string): Uint8Array | null {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 !== 0) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Constant-time secret comparison using SHA-256 fixed-length hashing + crypto.subtle.timingSafeEqual.
 */
export async function timingSafeEqualStrings(a: string, b: string): Promise<boolean> {
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(a)),
    crypto.subtle.digest('SHA-256', encoder.encode(b)),
  ]);
  return crypto.subtle.timingSafeEqual(hashA, hashB);
}

/**
 * Generate a cryptographically secure random API or session token using Web Crypto.
 */
export function generateSecureToken(prefix: 'gtr_ing_' | 'gtr_tv_' | 'gtr_ses_'): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return `${prefix}${bytesToHex(bytes)}`;
}

const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_HASH = 'SHA-256';

/**
 * Hash a user password with PBKDF2-SHA256 + 16-byte random salt.
 * Format: pbkdf2$100000$<saltHex>$<derivedHex>
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );

  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: PBKDF2_HASH,
    },
    keyMaterial,
    256,
  );

  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(derived))}`;
}

/**
 * Verify a plaintext password against a stored PBKDF2 hash in constant time.
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') {
    return false;
  }

  const iterations = Number.parseInt(parts[1] ?? '', 10);
  const salt = hexToBytes(parts[2] ?? '');
  const expectedHex = parts[3] ?? '';

  if (!Number.isFinite(iterations) || iterations < 10_000 || !salt || !expectedHex) {
    return false;
  }

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );

  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: PBKDF2_HASH,
    },
    keyMaterial,
    256,
  );

  const derivedHex = bytesToHex(new Uint8Array(derived));
  return timingSafeEqualStrings(derivedHex, expectedHex);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deriveAes256Key(masterSecret: string): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.digest('SHA-256', encoder.encode(masterSecret));
  return crypto.subtle.importKey('raw', keyMaterial, { name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
}

/**
 * Encrypt a secret string with AES-256-GCM using the Worker secret ENCRYPTION_KEY (Section 11).
 * Format: aesgcm$v1$<ivBase64>$<cipherBase64>
 */
export async function encryptSecretAesGcm(plaintext: string, masterSecret: string): Promise<string> {
  if (!masterSecret.trim()) {
    throw new Error('ENCRYPTION_KEY secret is required');
  }
  const key = await deriveAes256Key(masterSecret);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(plaintext),
  );
  return `aesgcm$v1$${bytesToBase64(iv)}$${bytesToBase64(new Uint8Array(cipherBuffer))}`;
}

/**
 * Decrypt an AES-256-GCM ciphertext produced by encryptSecretAesGcm.
 */
export async function decryptSecretAesGcm(encoded: string, masterSecret: string): Promise<string> {
  if (!masterSecret.trim()) {
    throw new Error('ENCRYPTION_KEY secret is required');
  }
  const parts = encoded.split('$');
  if (parts.length !== 4 || parts[0] !== 'aesgcm' || parts[1] !== 'v1') {
    throw new Error('Invalid encrypted secret format');
  }
  const iv = base64ToBytes(parts[2] ?? '');
  const cipherBytes = base64ToBytes(parts[3] ?? '');
  const key = await deriveAes256Key(masterSecret);
  const plainBuffer = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
  return new TextDecoder().decode(plainBuffer);
}

