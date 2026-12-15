import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../supabase/functions/_shared/currentPhoneSession.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const sandbox = { module: { exports: {} }, exports: {}, atob, JSON };
sandbox.exports = sandbox.module.exports;
vm.runInNewContext(js, sandbox);
const { currentPhoneSession } = sandbox.module.exports;
const sessionId = 'e4000000-0000-4000-8000-000000000003';
const token = payload => `header.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`;

test('allows the verified current session', async () => {
  let args;
  const admin = { rpc: async (name, input) => { args = { name, ...input }; return { data: true, error: null }; } };
  assert.equal(await currentPhoneSession(admin, token({ session_id: sessionId }), 'user'), true);
  assert.equal(args.p_session_id, sessionId);
  assert.equal(args.p_user_id, 'user');
});
test('rejects a replaced session and database errors', async () => {
  assert.equal(await currentPhoneSession({ rpc: async () => ({ data: false, error: null }) }, token({ session_id: sessionId }), 'user'), false);
  assert.equal(await currentPhoneSession({ rpc: async () => ({ data: null, error: 'unavailable' }) }, token({ session_id: sessionId }), 'user'), false);
});
test('rejects missing or malformed session claims without querying', async () => {
  const admin = { rpc: async () => { throw new Error('must not query'); } };
  assert.equal(await currentPhoneSession(admin, token({}), 'user'), false);
  assert.equal(await currentPhoneSession(admin, token({ session_id: 'bad' }), 'user'), false);
  assert.equal(await currentPhoneSession(admin, 'invalid', 'user'), false);
});
