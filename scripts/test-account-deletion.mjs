import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';

for (const variant of ['customer', 'captain']) {
  function load(client) {
    const filename = path.resolve(`apps/${variant}/src/services/accountDeletion.ts`);
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText;
    const module = { exports: {} };
    vm.runInNewContext(source, { module, exports: module.exports, require: () => ({ supabase: client }) });
    return module.exports;
  }

  test(`${variant}: deletion succeeds when local sign-out reports a server error`, async () => {
    let signedOut = false;
    const client = { rpc: async () => ({ error: null }), auth: { signOut: async () => { signedOut = true; return { error: new Error('server logout failed') }; } } };
    await load(client).deleteCurrentAccount(variant);
    assert.equal(signedOut, true);
  });

  test(`${variant}: failed deletion is reported without signing out`, async () => {
    const failure = new Error('active ride');
    let signedOut = false;
    const client = { rpc: async () => ({ error: failure }), auth: { signOut: async () => { signedOut = true; } } };
    await assert.rejects(load(client).deleteCurrentAccount(variant), failure);
    assert.equal(signedOut, false);
  });
}
