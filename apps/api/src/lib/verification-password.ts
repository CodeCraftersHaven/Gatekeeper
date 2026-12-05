import { randomBytes, scrypt as scryptCallback } from 'node:crypto';

function derivePasswordKey(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scryptCallback(password, salt, 64, (error, key) => error ? reject(error) : resolve(key as Buffer));
  });
}

export async function hashVerificationPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  const key = await derivePasswordKey(password, salt);
  return `scrypt$${salt}$${key.toString('hex')}`;
}