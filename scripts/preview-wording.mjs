// Prints the finding text a person would read, for a few scenarios, so the wording can be
// judged by eye. Not a test. Usage: node scripts/preview-wording.mjs
import { registerHooks } from 'node:module';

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

const { analyzeHealth } = await import('../src/health/intelligence/analyze.ts');
const { FIXTURE_TODAY, HRV_BASELINE, RHR_BASELINE, series } = await import('../src/health/intelligence/fixtures.ts');
const { interpret } = await import('../src/health/interpretation/interpret.ts');

const run = (readings) => interpret(analyzeHealth({ readings, dailySteps: [], today: FIXTURE_TODAY }), {});

const scenarios = {
  'Two readings changed together, repeated': [
    ...series('restingHeartRate', [...RHR_BASELINE, 55, 63, 64]),
    ...series('hrvRmssd', [...HRV_BASELINE, 50, 30, 31]),
  ],
  'One reading, once': series('restingHeartRate', [...RHR_BASELINE, 55, 56, 63]),
  'Nothing stood out': series('restingHeartRate', [...RHR_BASELINE, 55, 56, 54]),
  'Not enough days': series('restingHeartRate', [...Array(11).fill(null), ...RHR_BASELINE.slice(0, 10), 55, 56, 80]),
};

for (const [name, readings] of Object.entries(scenarios)) {
  console.log(`\n=== ${name}`);
  for (const i of run(readings).items) {
    console.log(`\n[${i.kind}] ${i.title}`);
    console.log(`  summary:     ${i.summary}`);
    if (i.comparison) console.log(`  compared:    ${i.comparison}`);
    if (i.persistenceText) console.log(`  repeats:     ${i.persistenceText}`);
    console.log(`  in short:    ${i.understand}`);
  }
}
