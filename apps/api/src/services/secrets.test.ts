import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config';
import { demoSeedPassword } from '../db/seed';
import { decryptSecret, encryptSecret } from './email';

const randomKey = () => randomBytes(32).toString('hex');
const db = 'postgres://localhost/isp_sprint_test';
afterEach(() => vi.unstubAllEnvs());

describe('Credenciais e segredos', () => {
  it('recusa seed sem senha e não assume credenciais de demonstração', () => {
    vi.stubEnv('DEMO_SEED_PASSWORD', '');
    expect(() => demoSeedPassword()).toThrow(/DEMO_SEED_PASSWORD/);
    const provided = randomKey();
    expect(demoSeedPassword(provided)).toBe(provided);
  });
  it('exige chave de sessão forte em produção', () => {
    expect(() => loadConfig({ NODE_ENV: 'production', DATABASE_URL: db, COOKIE_SECURE: 'true' })).toThrow(/COOKIE_SECRET/);
    expect(() => loadConfig({ NODE_ENV: 'production', DATABASE_URL: db, COOKIE_SECURE: 'true', COOKIE_SECRET: randomKey(), APP_ENCRYPTION_KEY: 'curta' })).toThrow();
  });
  it('preserva a cifra das instalações que já usam COOKIE_SECRET', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_ENCRYPTION_KEY', undefined);
    vi.stubEnv('COOKIE_SECRET', randomKey());
    const value = randomKey();
    const cipher = encryptSecret(value);
    expect(cipher).not.toContain(value);
    expect(decryptSecret(cipher)).toBe(value);
    expect(encryptSecret(value)).not.toBe(cipher);
    vi.stubEnv('COOKIE_SECRET', randomKey());
    expect(decryptSecret(cipher)).toBeNull();
  });
  it('não cifra credenciais de produção com chave ausente ou curta', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('COOKIE_SECRET', undefined);
    vi.stubEnv('APP_ENCRYPTION_KEY', undefined);
    expect(() => encryptSecret(randomKey())).toThrow(/APP_ENCRYPTION_KEY/);
    vi.stubEnv('APP_ENCRYPTION_KEY', 'curta');
    expect(() => encryptSecret(randomKey())).toThrow(/APP_ENCRYPTION_KEY/);
    vi.stubEnv('APP_ENCRYPTION_KEY', randomKey());
    const value = randomKey();
    expect(decryptSecret(encryptSecret(value))).toBe(value);
  });
});
