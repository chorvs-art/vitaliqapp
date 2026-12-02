// Runs the interpretation-layer self-tests in Node, with no test framework.
// Needs Node 22.18+ or 24+ (built-in TypeScript type stripping). Usage:
//   node scripts/test-interpretation.mjs
// The source uses extensionless relative imports (as Metro expects), so a resolve hook
// retries them with ".ts". Only type-only imports reach react-native-health-connect, and
// those are erased, so no native code is loaded.
import { registerHooks } from 'node:module';

// "@/x" is the tsconfig path alias for "src/x". Metro and tsc both resolve it; Node does not,
// so it is rewritten to a file URL here before the ".ts" retry below.
const SRC = new URL('../src/', import.meta.url);
const alias = (specifier) => (specifier.startsWith('@/') ? new URL(specifier.slice(2), SRC).href : specifier);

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

const { runInterpretationSelfTests: runSelfTests } = await import('../src/health/interpretation/self-test.ts');
const results = runSelfTests();
for (const r of results) console.log(`${r.passed ? 'PASS' : 'FAIL'}  ${r.name}\n      ${r.detail}`);
const failed = results.filter((r) => !r.passed).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;
