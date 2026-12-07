// The update script runs unattended, so its safety checks are tested here.
// Nothing here uses the network.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const script = path.join(__dirname, '..', 'scripts', 'update-data.mjs');
const dir = mkdtempSync(path.join(tmpdir(), 'vp-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const initiatives = (ids) => [{
  IniId: '1', IniTitulo: 'Título',
  IniEventos: [{ Fase: 'Votação na generalidade', Votacao: ids.map((id) => ({
    id: String(id), data: '2026-01-02', resultado: 'Aprovado', detalhe: 'A Favor: <I>PS</I>',
  })) }],
}];
const activities = { AtividadesGerais: { Atividades: [{
  Tipo: 'VOT', Numero: '1', Assunto: 'Voto', VotacaoDebate: [
    { id: '900', data: '2026-01-03', resultado: 'Aprovado', unanime: 'unanime' },
  ],
}] } };

const file = (name, value) => {
  const target = path.join(dir, name);
  writeFileSync(target, `﻿${JSON.stringify(value)}`);
  return target;
};
const run = (args, nodeArgs = [], env = {}) => spawnSync(
  process.execPath, [...nodeArgs, script, ...args],
  { encoding: 'utf8', env: { ...process.env, ...env } },
);
const load = (target) => {
  const context = vm.createContext({});
  vm.runInContext(readFileSync(target, 'utf8'), context);
  return JSON.parse(JSON.stringify(context.VP_DATA));
};
const ids = Array.from({ length: 100 }, (_, i) => i + 1);

test('writes the data, completing unanimous votes with parties from the other file', () => {
  const out = path.join(dir, 'a.js');
  const result = run([file('i.json', initiatives(ids)), file('a.json', activities), `--out=${out}`]);
  assert.equal(result.status, 0, result.stderr);
  const data = load(out);
  assert.equal(data.votes.length, 101);
  assert.equal(data.votes[0].id, '900');
  assert.deepEqual(data.votes[0].s, { PS: 'F' });
});

test('does not rewrite the file when nothing changed', () => {
  const out = path.join(dir, 'b.js');
  const args = [file('i.json', initiatives(ids)), `--out=${out}`];
  run(args);
  const before = statSync(out).mtimeMs;
  const result = run(args);
  assert.match(result.stdout, /Sem alterações/);
  assert.equal(statSync(out).mtimeMs, before);
});

test('refuses data that loses earlier votes, unless forced', () => {
  const out = path.join(dir, 'c.js');
  run([file('i.json', initiatives(ids)), `--out=${out}`]);
  const smaller = file('small.json', initiatives(ids.slice(0, 50)));
  const refused = run([smaller, `--out=${out}`]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /perdem 50 de 100/);
  assert.equal(load(out).votes.length, 100);
  assert.equal(run([smaller, `--out=${out}`, '--force']).status, 0);
  assert.equal(load(out).votes.length, 50);
});

test('leaves the file alone when a source is broken', () => {
  const out = path.join(dir, 'd.js');
  writeFileSync(out, 'unchanged');
  const broken = path.join(dir, 'broken.json');
  writeFileSync(broken, '[{"IniId":');
  assert.equal(run([broken, `--out=${out}`, '--force']).status, 1);
  assert.equal(readFileSync(out, 'utf8'), 'unchanged');
});

/** Replaces fetch with a small copy of the open data site. */
const fakeSite = (failures) => {
  const code = `
    let failures = ${failures};
    const page = (href, label) => new Response('<a href="' + href + '">' + label + '</a>');
    globalThis.fetch = async (input) => {
      const url = String(input);
      const kind = /atividades|\\/a\\//i.test(url) ? 'a' : 'i';
      if (url.endsWith('.aspx')) return page('/' + kind + '/folder', 'XVII Legislatura');
      if (url.endsWith('/folder')) return page('https://x.test/' + kind + '/file', 'Dados_json.txt');
      if (failures-- > 0) return new Response('\\uFEFF[{"cut');
      const body = kind === 'i' ? ${JSON.stringify(initiatives([1]))} : ${JSON.stringify(activities)};
      return new Response('\\uFEFF' + JSON.stringify(body));
    };`;
  return ['--import', `data:text/javascript,${encodeURIComponent(code)}`];
};

test('downloads both datasets, retrying a cut-off download', () => {
  const out = path.join(dir, 'e.js');
  const result = run([`--out=${out}`], fakeSite(2), { VP_RETRY_MS: '1' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /A repetir/);
  assert.deepEqual(load(out).votes.map((v) => v.id), ['900', '1']);
});

test('gives up with an error after repeated failures', () => {
  const out = path.join(dir, 'f.js');
  const result = run([`--out=${out}`], fakeSite(100), { VP_RETRY_MS: '1' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /3 tentativas/);
  assert.throws(() => statSync(out));
});

const sessionInitiatives = (ids, session, legislature = 'XVII') => initiatives(ids).map((entry) => ({
  ...entry, IniId: String(session), IniNr: String(session), IniLeg: legislature, IniSel: String(session),
}));

test('keeps older initiative votes and their items for a same-legislature session-only export', () => {
  const out = path.join(dir, 'session.js');
  const old = sessionInitiatives(ids, 1);
  const recent = sessionInitiatives([101], 2);
  const aFile = file('session-a.json', activities);
  const full = file('session-full.json', [...old, ...recent]);
  assert.equal(run([full, aFile, `--out=${out}`]).status, 0);
  const before = load(out);
  const partial = file('session-partial.json', sessionInitiatives([101, 102], 2));
  const result = run([partial, aFile, `--out=${out}`]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Mantidas 100 votações/);
  assert.match(result.stdout, /1 novas, 0 removidas/);
  const after = load(out);
  const byId = new Map(after.votes.map((vote) => [vote.id, vote]));
  for (const vote of before.votes) assert.deepEqual(byId.get(vote.id), vote);
  assert.deepEqual(after.items.I1, before.items.I1);
  assert.equal(byId.get('102').i, 'I2');
  const rerun = run([partial, aFile, `--out=${out}`]);
  assert.equal(rerun.status, 0, rerun.stderr);
  assert.match(rerun.stdout, /Sem alterações/);

  const corrected = sessionInitiatives([101, 102], 2);
  corrected[0].IniEventos[0].Votacao[1].resultado = 'Rejeitado';
  const fullAgain = file('session-full-again.json', [...old, ...corrected]);
  const restored = run([fullAgain, aFile, `--out=${out}`]);
  assert.equal(restored.status, 0, restored.stderr);
  assert.doesNotMatch(restored.stdout, /Mantidas/);
  assert.equal(load(out).votes.find((vote) => vote.id === '102').r, 'Rejeitado');
});

test('rejects empty or incomplete current sessions, missing activities and legislature changes', () => {
  const out = path.join(dir, 'session-guard.js');
  const aFile = file('guard-a.json', activities);
  const complete = file('guard-full.json', [...sessionInitiatives(ids, 1), ...sessionInitiatives([101], 2)]);
  assert.equal(run([complete, aFile, `--out=${out}`]).status, 0);
  const before = readFileSync(out, 'utf8');
  const partial = file('guard-partial.json', sessionInitiatives([101, 102], 2));
  const cases = [
    [file('guard-empty.json', []), aFile],
    [file('guard-truncated.json', sessionInitiatives([102], 2)), aFile],
    [partial],
    [file('guard-new-leg.json', sessionInitiatives([102], 2, 'XVIII')), aFile],
  ];
  for (const inputs of cases) {
    const result = run([...inputs, `--out=${out}`]);
    assert.equal(result.status, 1, result.stdout);
    assert.equal(readFileSync(out, 'utf8'), before);
  }
  assert.equal(run([partial, aFile, `--out=${out}`, '--force']).status, 0);
  assert.deepEqual(load(out).votes.map((vote) => vote.id), ['900', '102', '101']);
});
