import assert from 'node:assert/strict';
import { test } from 'node:test';
import { annotate, segments, spokenText, stripAnnotations } from '../src/lib/pronuncia.js';

test('spoken form keeps punctuation and word count per term', () => {
  assert.equal(spokenText('Deu LGTM no PR.'), 'Deu lúks gud tu mi no pê érre.');
  const segs = segments('Deu LGTM no PR.');
  assert.deepEqual(segs.map((s) => s.display.join(' ')), ['Deu', 'LGTM', 'no', 'PR.']);
});

test('annotations round-trip', () => {
  const text = 'Subiu o PR, deu LGTM.';
  assert.equal(stripAnnotations(annotate(text)), text);
});
