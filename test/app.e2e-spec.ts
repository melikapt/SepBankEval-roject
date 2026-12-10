import { startNativeApp, type NativeApp } from './support/native-app';

describe('Application foundation (e2e)', () => {
  let app: NativeApp;

  beforeAll(async () => {
    app = await startNativeApp('inject', { MOCK_AUTH_ENABLED: 'false' });
  }, 15000);

  afterAll(async () => {
    await app?.close();
  });

  it('serves the health endpoint through Fastify', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/health' });

    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ status: 'ok' });
  });
});
