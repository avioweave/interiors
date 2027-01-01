import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Bug this guards against: docs/index.html's "Status:" paragraph was left describing the
// OLD unlabelled-BSP-only generator ("a real BSP room subdivision runs client-side... nothing
// here is a static mockup... balcony/pulpit boxes are labelled placeholders") after
// src/layout.js shipped real rule-based residential/church layout programs with real pulpit +
// pew geometry. That left the live demo telling visitors the pulpit/pews were still stub boxes
// when they are not -- silently wrong, since no test read the demo's own prose. This test reads
// the actual shipped docs/index.html and makes a couple of cheap, specific assertions so a future
// regression to the same stale wording fails loudly instead of only showing up to a human reading
// the live page.
const html = readFileSync(fileURLToPath(new URL('../docs/index.html', import.meta.url)), 'utf8');

test('demo status text names the real rule-based layout system, not just "BSP"', () => {
  assert.match(html, /layout\.js/, 'status text should point at src/layout.js, the real rule-based generator');
  assert.doesNotMatch(
    html,
    /a real BSP room subdivision runs client-side/,
    'stale pre-layout.js wording ("a real BSP room subdivision runs client-side") should not reappear'
  );
});

test('demo status text does not claim pulpit/pews are still stub boxes', () => {
  assert.doesNotMatch(
    html,
    /balcony\/pulpit boxes are labelled placeholders/,
    'pulpit + pew rows are real generated geometry now (README); only the balcony boxes are still stubs'
  );
  assert.match(html, /[Pp]ulpit and pew rows are real\s+generated geometry/);
});
