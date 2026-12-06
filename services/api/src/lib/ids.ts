import { randomBytes } from 'node:crypto';

const alphabet = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function documentNumber(prefix: string): string {
  const now = new Date();
  const date = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(
    now.getUTCDate(),
  ).padStart(2, '0')}`;
  let suffix = '';
  const bytes = randomBytes(5);
  for (const byte of bytes) suffix += alphabet[byte % alphabet.length];
  return `${prefix}-${date}-${suffix}`;
}

export function idempotencyKey(): string {
  return randomBytes(24).toString('base64url');
}
