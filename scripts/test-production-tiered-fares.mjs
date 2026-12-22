import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../apps/customer/src/services/fareEngine.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const module = { exports: {} };
vm.runInNewContext(js, { module, exports: module.exports });
const { calculateFare } = module.exports;
const daytime = new Date('2026-12-20T12:00:00+05:30');
const night = new Date('2026-12-20T22:00:00+05:30');
const fare = (rideType, passengerCount, tripDistanceMeters, pickupDistanceMeters = 0, at = daytime) => calculateFare({ rideType, passengerCount, tripDistanceMeters, pickupDistanceMeters }, at);

test('daytime fare tiers, 100m boundaries and passenger grouping', () => {
  for (const [distance, bike, smallAuto, largeAuto] of [[2000,18,39,49],[2001,19,39,49],[4000,34,48,58],[4001,34,49,59],[4101,35,50,60],[4200,35,50,60],[6400,44,72,82]]) {
    assert.equal(fare('bike', 1, distance).total, bike);
    assert.equal(fare('auto', 1, distance).total, smallAuto);
    assert.equal(fare('auto', 2, distance).total, smallAuto);
    assert.equal(fare('auto', 3, distance).total, largeAuto);
  }
});

test('existing pickup and night calculation remain unchanged', () => {
  assert.equal(fare('bike', 1, 2000, 500).total, 18);
  assert.equal(fare('bike', 1, 2000, 501).total, 19);
  assert.equal(fare('bike', 1, 2000, 1000, night).total, 27);
  assert.equal(fare('auto', 3, 2000, 600, night).total, 61);
  assert.equal(fare('auto', 3, 2000, 700, night).total, 62);
  assert.equal(fare('bike', 1, 4200, 0, night).total, 44);
  assert.equal(fare('auto', 3, 4200, 0, night).total, 75);
});
