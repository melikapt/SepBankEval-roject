import { fork, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';

type Reply =
  | { type: 'ready'; port?: number; host?: string }
  | { type: 'response'; status: number; body: string }
  | { type: 'response-error' };

function receive(
  child: ChildProcess,
  matches: (reply: Reply) => boolean,
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => finish(new Error('Timed out waiting for the native API.')),
      12000,
    );
    function finish(error: Error | undefined, reply?: Reply) {
      clearTimeout(timeout);
      child.off('message', onMessage).off('exit', onExit).off('error', onError);
      if (error) reject(error);
      else if (reply) resolve(reply);
    }
    function onMessage(message: Reply) {
      if (matches(message)) finish(undefined, message);
    }
    function onExit(code: number | null) {
      finish(new Error(`The native API exited (code ${code}).`));
    }
    function onError() {
      finish(new Error('Could not launch the native API.'));
    }
    child.on('message', onMessage).once('exit', onExit).once('error', onError);
  });
}

export async function startNativeApp(
  mode: 'inject' | 'listen',
  env: NodeJS.ProcessEnv = {},
  cwd = process.cwd(),
) {
  const child = fork(
    join(process.cwd(), 'test/support/native-app.cjs'),
    [mode],
    {
      cwd,
      env: {
        ...process.env,
        API_PREFIX: 'api/v1',
        API_HOST: '127.0.0.1',
        PORT: '0',
        ...env,
      },
      execArgv: [],
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    },
  );
  const exited = new Promise<void>((resolve) => {
    child.once('close', () => resolve());
  });
  let ready: Reply;
  try {
    ready = await receive(child, (reply) => reply.type === 'ready');
  } catch (error) {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
    throw error;
  }
  return {
    host: ready.type === 'ready' ? ready.host : undefined,
    url:
      ready.type === 'ready' && ready.port
        ? `http://127.0.0.1:${ready.port}`
        : '',
    async inject(options: {
      method: string;
      url: string;
      headers?: Record<string, string>;
    }) {
      const response = receive(
        child,
        ({ type }) => type === 'response' || type === 'response-error',
      );
      child.send({ type: 'request', options });
      const reply = await response;
      if (reply.type !== 'response')
        throw new Error('Native request injection failed.');
      return reply;
    },
    async close(): Promise<void> {
      if (child.connected) child.send({ type: 'close' });
      const timeout = setTimeout(() => child.kill(), 5000);
      try {
        await exited;
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}

export type NativeApp = Awaited<ReturnType<typeof startNativeApp>>;
