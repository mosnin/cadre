import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export const PROTOCOL = 'burst.runtime/0.1';

// Isolated contract proof; deliberately not selected by the worker composition root.
export async function* executeAuthorizedArtifact({ binary, stateDir, runId, spec, authorize }) {
  if (!(await authorize({ runId, spec }))) throw new Error('Platform authorization denied');
  const child = spawn(binary, ['--state-dir', stateDir], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH, LANG: 'C.UTF-8' },
  });
  const closed = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', code => resolve(code));
  });
  let errorText = '';
  child.stderr.on('data', chunk => { errorText = (errorText + chunk).slice(-2000); });
  const lines = createInterface({ input: child.stdout });
  let completed = false;
  const send = (id, method, extra = {}) => child.stdin.write(JSON.stringify({
    protocol: PROTOCOL, id, method, run_id: runId, ...extra,
  }) + '\n');
  send('hello', 'hello');
  try {
    for await (const line of lines) {
      const message = JSON.parse(line);
      if (message.event) {
        const event = message.event;
        if (event.protocol !== PROTOCOL || event.run_id !== runId) throw new Error('Unexpected event identity');
        // The status is produced by the executing child, never a canned UI progression.
        yield { type: 'progress', text: `Burst ${event.status}`, activity: true };
        continue;
      }
      if (message.protocol !== PROTOCOL || message.error) throw new Error(message.error?.message ?? 'Protocol mismatch');
      if (message.id === 'hello') {
        if (message.result.version !== '0.1.0' || !message.result.backends.includes('artifact')) throw new Error('Unsupported runtime');
        send('submit', 'submit', { spec });
      } else if (message.id === 'submit') {
        if (message.result.status === 'completed') send('result', 'status');
        else send('result', 'advance');
      } else if (message.id === 'result') {
        const run = message.result;
        if (run.status !== 'completed') throw new Error(`Runtime ${run.status}`);
        yield { type: 'checkpoint', blob: JSON.stringify({ protocol: PROTOCOL, runtimeId: run.id,
          specHash: run.spec_hash, after: run.events.at(-1).seq }) };
        yield { type: 'usage', inputTokens: 0, outputTokens: 0, provider: 'burst', model: 'deterministic' };
        yield { type: 'done', text: JSON.stringify(run.artifact.outputs) };
        completed = true;
        child.stdin.end();
      }
    }
    const code = await closed;
    if (code !== 0 || !completed) throw new Error(`Runtime failed (${code}): ${errorText}`);
  } finally {
    child.stdin.end();
    if (child.exitCode === null) child.kill('SIGTERM');
    await closed;
  }
}
