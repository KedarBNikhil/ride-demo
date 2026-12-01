import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../apps/customer/src/navigation/customerRefreshPolicy.ts', import.meta.url), 'utf8');
const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const module = { exports: {} };
vm.runInNewContext(output, { module, exports: module.exports });
const { customerSessionChanged, shouldRefreshCustomerOnResume } = module.exports;

test('token refresh does not reset a signed-in customer, while sign-in, sign-out and account changes do', () => {
  assert.equal(customerSessionChanged('customer-a', 'customer-a'), false);
  assert.equal(customerSessionChanged(undefined, null), true);
  assert.equal(customerSessionChanged(null, 'customer-a'), true);
  assert.equal(customerSessionChanged('customer-a', null), true);
  assert.equal(customerSessionChanged('customer-a', 'customer-b'), true);
});

test('idle resume waits ten minutes, but active rides always reconcile', () => {
  assert.equal(shouldRefreshCustomerOnResume(1_000, 600_999, false), false);
  assert.equal(shouldRefreshCustomerOnResume(1_000, 601_000, false), true);
  assert.equal(shouldRefreshCustomerOnResume(1_000, 2_000, true), true);
  assert.equal(shouldRefreshCustomerOnResume(null, 900_000, false), false);
});
