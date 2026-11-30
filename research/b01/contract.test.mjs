import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { executeAuthorizedArtifact } from './burst-client.mjs';

const binary = process.env.BURST_RESEARCH_BINARY;
assert.ok(binary, 'Set BURST_RESEARCH_BINARY to an installed Burst 0.1.0 executable');
const spec = {
  backend: 'artifact', model: 'deterministic',
  graph: { x: { op: 'input', deps: [] }, a: { op: 'affine', deps: ['x'], a: 2, b: 3 },
    b: { op: 'affine', deps: ['a'], a: 5, b: 7 } },
  roots: ['b'], inputs: [1, 2, 3],
  grant: { operations: ['input', 'affine'], elements: 3, retained_elements: 20 },
};

test('Cadre consumes actual Burst artifacts and resumes the same execution identity', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cadre-burst-contract-'));
  try {
    const request = { binary, stateDir: dir, runId: 'opaque-runtime-1', spec, authorize: async () => true };
    const first = await Array.fromAsync(executeAuthorizedArtifact(request));
    assert.deepEqual(first.filter(e => e.type === 'progress').map(e => e.text),
      ['Burst pending', 'Burst running', 'Burst completed']);
    assert.equal(first.at(-1).text, '[[32,42,52]]');
    const checkpoint = JSON.parse(first.find(e => e.type === 'checkpoint').blob);
    assert.equal(checkpoint.runtimeId, request.runId);
    assert.equal(checkpoint.after, 3);
    const stateBefore = await readFile(join(dir, 'state.json'), 'utf8');
    const second = await Array.fromAsync(executeAuthorizedArtifact(request));
    assert.equal(second.at(-1).text, first.at(-1).text);
    assert.equal(await readFile(join(dir, 'state.json'), 'utf8'), stateBefore);
    assert.ok(!stateBefore.includes('threadId'));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('platform denial prevents launching Burst', async () => {
  await assert.rejects(Array.fromAsync(executeAuthorizedArtifact({ binary: 'must-not-launch',
    stateDir: 'unused', runId: 'denied', spec, authorize: async () => false })), /authorization denied/);
});

test('runtime grant is enforced independently of platform authorization', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cadre-burst-denial-'));
  try {
    await assert.rejects(Array.fromAsync(executeAuthorizedArtifact({ binary, stateDir: dir,
      runId: 'denied', spec: { ...spec, grant: { ...spec.grant, operations: ['input'] } },
      authorize: async () => true })), /not granted/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
