import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('../apps/customer/src/services/fareEngine.ts', import.meta.url), 'utf8');
const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const module = { exports: {} };
vm.runInNewContext(output, { module, exports: module.exports });
const { calculateFare, calculateOfferCustomerCharge } = module.exports;
test('India time boundaries and half-down rounding', () => {
  for (const [time, expected, surcharge] of [['2026-12-11T21:59:59+05:30',30,0], ['2026-12-11T22:00:00+05:30',37,7], ['2026-12-12T05:59:59+05:30',37,7], ['2026-12-12T06:00:00+05:30',30,0]]) {
    const fare = calculateFare({ rideType:'bike', passengerCount:1, tripDistanceMeters:3400 }, new Date(time));
    assert.equal(fare.total, expected); assert.equal(fare.nightSurcharge, surcharge);
  }
  assert.equal(calculateFare({ rideType:'auto', passengerCount:1, tripDistanceMeters:3500 }, new Date('2026-12-11T22:00:00+05:30')).total,50);
  assert.equal(calculateOfferCustomerCharge(37, 'free_ride', null, null),0);
  assert.equal(calculateOfferCustomerCharge(50, 'percentage', 20, null),40);
});
