import { mkdtemp, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { call, ok } from '../support/http-test-app';
import { startNativeApp } from '../support/native-app';

describe('Compiled Fastify listener', () => {
  let directory: string;
  const env = {
    NODE_ENV: 'development',
    MOCK_AUTH_ENABLED: 'false',
    DB_PASSWORD: 'ListenerTestUnusedPassword',
    DB_PORT: '1',
  };

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'loan-api-listener-'));
  });
  afterAll(async () => {
    await rmdir(directory);
  });

  it.each([
    [undefined, '127.0.0.1'],
    ['0.0.0.0', '0.0.0.0'],
  ])(
    'binds API_HOST=%s to %s using the real bootstrap',
    async (configured, expected) => {
      const app = await startNativeApp(
        'listen',
        { ...env, API_HOST: configured },
        directory,
      );
      try {
        expect(app.host).toBe(expected);
        expect(await ok(await call(app, '/health'))).toEqual({ status: 'ok' });
      } finally {
        await app.close();
      }
    },
  );

  it('rejects a malformed bind address during startup', async () => {
    await expect(
      startNativeApp('listen', { ...env, API_HOST: '127.0.0.1/24' }, directory),
    ).rejects.toThrow('The native API exited (code 1).');
  });
});
