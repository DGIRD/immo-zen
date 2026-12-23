import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanCode, createDemoMfa, createSupabaseMfa, DEMO_CODE, mfaMessage } from '../src/data/mfa.ts';

class MemStorage implements Storage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  clear() { this.m.clear(); }
  getItem(k: string) { return this.m.get(k) ?? null; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string) { this.m.delete(k); }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
}

test('code saisi : chiffres seuls', () => {
  assert.equal(cleanCode('123 456'), '123456');
  assert.equal(cleanCode('12a3-4567890'), '123456');
});

test('démonstration : activation, code demandé dans une nouvelle session, suspension et réactivation', async () => {
  const storage = new MemStorage();
  const mfa = createDemoMfa(storage, new MemStorage());
  assert.deepEqual(await mfa.status(), { enabled: false, suspended_at: null, devices: [], ok: true });
  const e = await mfa.enroll('Mon téléphone');
  assert.equal((await mfa.status())!.enabled, false, 'actif seulement après un premier code');
  await assert.rejects(mfa.confirm(e.id, '000000'), /Code incorrect/);
  await mfa.confirm(e.id, DEMO_CODE);
  assert.equal((await mfa.status())!.ok, true);
  const other = createDemoMfa(storage, new MemStorage());
  assert.equal((await other.status())!.ok, false, 'nouvelle session : code demandé');
  await assert.rejects(other.suspend('000000'), /Code incorrect/);
  assert.equal((await other.status())!.suspended_at, null);
  await mfa.suspend(DEMO_CODE);
  assert.equal((await other.status())!.ok, true, 'suspendue : pas de code');
  await mfa.resume();
  assert.equal((await other.status())!.ok, false);
  await other.verify(DEMO_CODE);
  assert.equal((await other.status())!.ok, true);
});

test('en ligne : le code est essayé sur chaque appareil, la suspension exige un code accepté', async () => {
  const calls: string[] = [];
  const sb = {
    auth: { mfa: {
      listFactors: async () => ({ data: { all: [], totp: [{ id: 'a' }, { id: 'b' }] }, error: null }),
      challengeAndVerify: async ({ factorId, code }: { factorId: string; code: string }) => {
        calls.push(factorId);
        return factorId === 'b' && code === '111111' ? { data: {}, error: null } : { data: null, error: { message: 'Invalid TOTP code entered', code: 'mfa_verification_failed' } };
      },
    } },
    rpc: async (name: string, args: unknown) => { calls.push(`${name}:${JSON.stringify(args)}`); return { data: null, error: null }; },
  };
  const mfa = createSupabaseMfa(sb as never);
  await assert.rejects(mfa.suspend('222222'), /Code incorrect ou expiré/);
  assert.deepEqual(calls, ['a', 'b'], 'code refusé : la base n’est pas appelée');
  calls.length = 0;
  await mfa.suspend('111111');
  assert.deepEqual(calls, ['a', 'b', 'iz_mfa_suspend:{"p_suspend":true}']);
});

test('messages en français', () => {
  assert.match(mfaMessage({ message: 'x', code: 'insufficient_aal' }), /appareil déjà enregistré/);
  assert.match(mfaMessage({ message: 'Request rate limit reached' }), /Trop d’essais/);
});
