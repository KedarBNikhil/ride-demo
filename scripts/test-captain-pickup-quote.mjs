import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../supabase/functions/ride-maps/pickupCharge.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const module = { exports: {} };
new Function('exports', 'module', code)(module.exports, module);
const { pickupChargeForQuote: charge } = module.exports;
test('production bike pickup charges per started 250m after 500m free', () => {
  for (const [distance, expected] of [[0, 0], [500, 0], [501, 1], [750, 1], [751, 2], [2031, 7]])
    assert.equal(charge('bike', 'prod-bike-launch-offer-v1', distance, true), expected);
});
test('production auto pickup charges per started 200m after 500m free', () => {
  for (const [distance, expected] of [[0, 0], [500, 0], [501, 1], [700, 1], [701, 2], [2031, 8]])
    assert.equal(charge('auto', 'prod-auto-launch-offer-v1', distance, true), expected);
});
test('staging rules remain distinct', () => {
  assert.equal(charge('bike', 'legacy', 2031, true), 7);
  assert.equal(charge('auto', 'staging-auto-tiered-2026-12-20', 2031), 31);
  assert.equal(charge('bike', 'unknown', 2031), 0);
});
