import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ROOT } from '../src/lib/common.js';
import { acquireLock, closeDecision, decisionHistory, readDecision, runningLock, saveState, writeDecision, writeRequest, type State } from '../src/lib/state.js';

const slug = `teste-unitario-${process.pid}`;
after(() => rmSync(join(ROOT, 'out', slug), { recursive: true, force: true }));

test('a decision is accepted only for the open gate and current revision', () => {
  const state: State = { slug, url: 'https://example.com/a', phase: 'A', waiting: 'roteiro', revisions: { roteiro: 2 }, createdAt: new Date().toISOString(), history: [] };
  saveState(state);
  writeRequest(slug, { gate: 'roteiro', revision: 2, openedAt: new Date().toISOString(), summary: 'x' });
  assert.throws(() => writeDecision(slug, { gate: 'presets', revision: 2, by: 'cli', imagem: 'a', legenda: 'b' }), /não está aguardando/);
  assert.throws(() => writeDecision(slug, { gate: 'roteiro', revision: 1, by: 'cli', verdict: 'aprovado' }), /ficou velha/);
  const d = writeDecision(slug, { gate: 'roteiro', revision: 2, by: 'cli', verdict: 'aprovado' });
  assert.throws(() => writeDecision(slug, { gate: 'roteiro', revision: 2, by: 'cli', verdict: 'aprovado' }), /já existe/);
  assert.equal(readDecision(slug, 'roteiro')?.ref, d.ref);
  closeDecision(slug, d, 'ok');
  assert.equal(readDecision(slug, 'roteiro'), null);
  assert.equal(decisionHistory(slug).length, 1);
});

test('the lock is exclusive and released', () => {
  const release = acquireLock(slug, ['avancar', slug]);
  assert.equal(runningLock(slug)?.pid, process.pid);
  release();
  assert.equal(runningLock(slug), null);
});
