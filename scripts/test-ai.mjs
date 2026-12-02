// Self-tests for the AI answer checks (src/ai). Same loader as the other scripts. Usage:
//   node scripts/test-ai.mjs
import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';

const SRC = new URL('../src/', import.meta.url);
const alias = (s) => (s.startsWith('@/') ? new URL(s.slice(2), SRC).href : s);
registerHooks({
  resolve(specifier, context, next) {
    const resolved = alias(specifier);
    try {
      return next(resolved, context);
    } catch (error) {
      if (resolved.startsWith('.') || resolved !== specifier) return next(`${resolved}.ts`, context);
      throw error;
    }
  },
});

const { parseAiItems, parseAiAnswer, parseAiSummary, shorten } = await import('../src/ai/ai-text.ts');
const { buildAiContext, contextSignature } = await import('../src/ai/ai-context.ts');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('keeps plain, comparative items', () => {
  const r = parseAiItems({ items: [{ title: 'Resting heart rate above usual', body: 'On 2026-11-29 it was 68 bpm, above your baseline median of 58 bpm.', metrics: ['restingHeartRate'] }] });
  assert.equal(r.items.length, 1);
  assert.equal(r.dropped, 0);
});

test('drops items that diagnose, instruct or claim certainty', () => {
  const bad = [
    'You have an infection.',
    'You should rest today.',
    'This proves you are stressed.',
    'Your heart rate is abnormal.',
    'This was caused by poor sleep.',
  ];
  // One at a time: a list is capped at three items before it is checked.
  for (const body of bad) {
    const r = parseAiItems({ items: [{ title: 'A change', body }] });
    assert.equal(r.items.length, 0, `kept: ${body}`);
    assert.equal(r.dropped, 1, body);
  }
});

test('allows a limit stated in the negative', () => {
  const r = parseAiItems({ items: [{ title: 'Limits', body: 'This does not diagnose anything and is not a medical threshold.' }] });
  assert.equal(r.items.length, 1);
});

test('ignores malformed shapes without throwing', () => {
  assert.deepEqual(parseAiItems(null), { items: [], dropped: 0 });
  assert.deepEqual(parseAiItems({ items: 'x' }), { items: [], dropped: 0 });
  assert.equal(parseAiItems({ items: [1, null, { title: 3 }, { title: 'a', body: '' }] }).items.length, 0);
});

test('chat answer: clean passes, flagged or empty is null', () => {
  assert.equal(parseAiAnswer({ text: 'Resting heart rate was above your baseline on two days.' }), 'Resting heart rate was above your baseline on two days.');
  assert.equal(parseAiAnswer({ text: 'You have a fever.' }), null);
  assert.equal(parseAiAnswer({ text: '   ' }), null);
  assert.equal(parseAiAnswer({}), null);
});

test('everything the model writes is cut short', () => {
  const long = 'One short sentence here. Two more words. Three comes next. Four stays. Five goes. Six goes.';
  assert.equal(parseAiSummary({ summary: long }), 'One short sentence here. Two more words. Three comes next. Four stays.');
  assert.equal(parseAiAnswer({ text: long }), 'One short sentence here. Two more words. Three comes next.');
  const item = parseAiItems({ items: [{ title: 'Wind down earlier tonight please do', body: 'Dim the lights. Put the phone away. Read a book.' }] }).items[0];
  assert.equal(item.body, 'Dim the lights.');
  assert.ok(item.title.length <= 40);
  assert.equal(parseAiItems({ items: Array.from({ length: 6 }, (_, i) => ({ title: `T${i}`, body: 'Keep it steady.' })) }).items.length, 3);
  const runOn = shorten('word '.repeat(100), 1, 60);
  assert.ok(runOn.length <= 61 && runOn.endsWith('.'), runOn);
});

test('summary: clean passes, flagged or missing is null', () => {
  assert.equal(parseAiSummary({ summary: 'Resting heart rate rose on 2 of the last 7 days.' }), 'Resting heart rate rose on 2 of the last 7 days.');
  assert.equal(parseAiSummary({ summary: 'You have an infection.' }), null);
  assert.equal(parseAiSummary({ items: [] }), null);
});

test('context leaves out withheld items and is stable', () => {
  const item = (id, status) => ({ id, status, kind: 'deviation', title: `T ${id}`, summary: 'S', whatChanged: 'W', comparison: null, persistenceText: null, direction: 'above', dates: ['2026-11-29'], scientificContext: [{ text: 'secret research' }] });
  const report = { today: '2026-12-01', items: [item('a', 'ok'), item('b', 'withheld')], dataQuality: [], generalNotes: [], safety: { checked: 2, violations: [] } };
  const ctx = buildAiContext(report);
  assert.equal(ctx.findings.length, 1);
  assert.equal(ctx.findings[0].title, 'T a');
  assert.ok(!JSON.stringify(ctx).includes('secret research'));
  assert.equal(contextSignature(ctx), contextSignature(buildAiContext(report)));
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`  pass  ${name}`);
  } catch (e) {
    failed += 1;
    console.log(`  FAIL  ${name}\n        ${e.message}`);
  }
}
console.log(`\n${tests.length - failed} of ${tests.length} passed`);
process.exit(failed ? 1 : 0);
