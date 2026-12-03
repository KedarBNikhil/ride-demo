import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../apps/customer/src/services/fareEngine.ts', import.meta.url), 'utf8');
const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
const module = { exports: {} };
vm.runInNewContext(output, { module, exports: module.exports, require: () => ({ __esModule: true, default: { expoConfig: { extra: { appEnvironment: 'staging' } } } }) });
const { calculateOfferCustomerCharge } = module.exports;

test('discounted customer fare uses half-down rounding', () => {
  assert.equal(calculateOfferCustomerCharge(17, 'percentage', 50, null), 8);
  assert.equal(calculateOfferCustomerCharge(25, 'percentage', 50, null), 12);
  assert.equal(calculateOfferCustomerCharge(18, 'percentage', 50, null), 9);
});
test('rounding never exceeds a maximum discount', () => {
  assert.equal(calculateOfferCustomerCharge(17, 'percentage', 50, 1.5), 16);
});
test('free rides remain zero', () => {
  assert.equal(calculateOfferCustomerCharge(17, 'free_ride', null, null), 0);
});
