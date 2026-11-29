// Runs the interpretation-layer self-tests in Node, with no test framework.
// Needs Node 22.18+ or 24+ (built-in TypeScript type stripping). Usage:
//   node scripts/test-interpretation.mjs
// The source uses extensionless relative imports (as Metro expects), so a resolve hook
// retries them with ".ts". Only type-only imports reach react-native-health-connect, and
// those are erased, so no native code is loaded.
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (specifier.startsWith('.')) return next(`${specifier}.ts`, context);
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
