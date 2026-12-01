import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../apps/customer/src/services/fareEngine.ts', import.meta.url), 'utf8');
const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
function fareEngine(environment) {
  const module = { exports: {} };
  vm.runInNewContext(output, { module, exports: module.exports, require: (name) => {
    if (name !== 'expo-constants') throw new Error(`Unexpected import: ${name}`);
    return { __esModule: true, default: { expoConfig: { extra: { appEnvironment: environment } } } };
  } });
  return module.exports;
}

test('staging bike fare changes only the base', () => {
  const { calculateFare } = fareEngine('staging');
  for (const [meters, expected] of [[1000, 16], [2000, 16], [2001, 17], [3000, 26], [4167, 38]]) {
    assert.equal(calculateFare({ rideType: 'bike', passengerCount: 1, tripDistanceMeters: meters }).total, expected);
  }
  assert.equal(calculateFare({ rideType: 'auto', passengerCount: 1, tripDistanceMeters: 3000 }).total, 35);
});

test('production bike fare is 16', () => {
  const { calculateFare } = fareEngine('production');
  assert.equal(calculateFare({ rideType: 'bike', passengerCount: 1, tripDistanceMeters: 2000 }).total, 16);
  assert.equal(calculateFare({ rideType: 'bike', passengerCount: 1, tripDistanceMeters: 3000 }).total, 26);
});
