// Run the compiled bootstrap under Node's real module loader. Jest CommonJS
// cannot load the ESM dependency reached by the Fastify middleware adapter.
const {
  createHttpApplication,
  listenHttpApplication,
} = require('../../dist/bootstrap.js');

async function main() {
  const app = await createHttpApplication();
  const mode = process.argv[2];
  try {
    if (mode === 'listen') {
      await listenHttpApplication(app);
    } else {
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
    }
  } catch (error) {
    await app.close();
    throw error;
  }

  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    try {
      await app.close();
    } finally {
      if (process.connected) process.disconnect();
    }
  };
  process.on('disconnect', () => void close());
  process.on('message', async (message) => {
    if (message.type === 'close') {
      await close();
    } else if (mode === 'inject' && message.type === 'request') {
      try {
        const response = await app.inject(message.options);
        process.send({
          type: 'response',
          status: response.statusCode,
          body: response.body,
        });
      } catch {
        process.send({ type: 'response-error' });
      }
    }
  });
  const address = mode === 'listen' ? app.getHttpServer().address() : null;
  process.send({ type: 'ready', port: address?.port, host: address?.address });
}

void main().catch(() => {
  process.exitCode = 1;
  if (process.connected) process.disconnect();
});
