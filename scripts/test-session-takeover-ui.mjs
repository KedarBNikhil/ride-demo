import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';

for (const variant of ['customer', 'captain']) {
  async function setup(result) {
    const source = fs.readFileSync(new URL(`../apps/${variant}/src/services/sessionTakeover.ts`, import.meta.url), 'utf8');
    const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
    const effects = { logout: 0, alert: 0, stop: 0, stopAlert: 0 };
    const session = { access_token: 'valid-token' };
    const client = { auth: { getSession: async () => ({ data: { session } }), signOut: async () => { effects.logout++; } }, rpc: async () => result };
    const modules = {
      'react-native': { Alert: { alert: () => { effects.alert++; } }, AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
      '../lib/supabase': { supabase: client },
      './activeRideGpsTracking': { activeRideGpsTracking: { stop: async () => { effects.stop++; } } },
      './incomingRideAlert': { incomingRideAlertService: { stop: () => { effects.stopAlert++; } } },
    };
    const sandbox = { module: { exports: {} }, exports: {}, require: name => modules[name], setInterval: () => 1, clearInterval() {} };
    sandbox.exports = sandbox.module.exports;
    vm.runInNewContext(compiled, sandbox);
    const close = sandbox.module.exports.watchSessionTakeover();
    await new Promise(resolve => setImmediate(resolve));
    close();
    return effects;
  }
  test(`${variant}: replaced session logs out`, async () => {
    const effects = await setup({ data: false, error: null });
    assert.equal(effects.logout, 1); assert.equal(effects.alert, 1);
    assert.equal(effects.stop, variant === 'captain' ? 1 : 0);
    assert.equal(effects.stopAlert, variant === 'captain' ? 1 : 0);
  });
  test(`${variant}: a network error does not log the user out`, async () => {
    const effects = await setup({ data: null, error: { message: 'offline' } });
    assert.equal(effects.logout, 0); assert.equal(effects.alert, 0);
  });
  test(`${variant}: current session stays signed in`, async () => {
    const effects = await setup({ data: true, error: null });
    assert.equal(effects.logout, 0); assert.equal(effects.alert, 0);
  });
}
