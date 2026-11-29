// Run with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const Parser = require('../js/parser.js');
const Score = require('../js/score.js');
const Store = require('../js/storage.js');

const detail = (favor, against, abstain) => [
  ['A Favor', favor], ['Contra', against], ['Abstenção', abstain],
].filter(([, v]) => v).map(([label, v]) => `${label}: ${v.split('|').map((t) => `<I>${t}</I>`).join(', ')}`).join('<BR>');

const initiative = (votes, extra = {}) => ({
  IniId: '1', IniNr: '5', IniLeg: 'XVII', IniSel: '1', IniTitulo: 'Título', IniDescTipo: 'Projeto de Lei',
  IniAutorGruposParlamentares: [{ GP: 'L' }],
  IniLinkTexto: 'http://app.parlamento.pt/doc.pdf?x=1',
  IniEventos: [{ Fase: 'Votação na generalidade', Votacao: votes }],
  ...extra,
});
const rawVote = (id, extra) => ({ id, data: '2026-01-02', resultado: 'Aprovado', tipoReuniao: 'RP', ...extra });

test('reads party positions', () => {
  const { stances, divided } = Parser.parseDetail(detail('PSD| CDS-PP', 'PS', 'IL'));
  assert.deepEqual(stances, { PSD: 'F', 'CDS-PP': 'F', PS: 'C', IL: 'A' });
  assert.deepEqual(divided, []);
});

test('named dissidents and small counts do not override the party position', () => {
  const { stances, divided } = Parser.parseDetail(detail('1-PS| Ana Silva (PS)', 'PSD', 'PS'));
  assert.deepEqual(stances, { PS: 'A', PSD: 'C' });
  assert.deepEqual(divided, ['PS']);
});

test('free votes follow the larger count; ties give no position', () => {
  assert.equal(Parser.parseDetail(detail('77-PSD', '5-PSD')).stances.PSD, 'F');
  assert.equal(Parser.parseDetail(detail('3-PSD', '3-PSD')).stances.PSD, undefined);
});

test('fills unanimous votes, leaving out absent parties', () => {
  const data = Parser.parse([initiative([
    rawVote('1', { detalhe: detail('PSD|PS|L') }),
    rawVote('2', { unanime: 'unanime', ausencias: ['L'] }),
  ])]);
  assert.deepEqual(data.votes[1].s, { PSD: 'F', PS: 'F' });
});

test('keeps plenary votes only and builds item details', () => {
  const data = Parser.parse([
    initiative([rawVote('1', { detalhe: detail('PSD') })]),
    initiative(null, { IniId: '2', IniEventos: [{ Fase: 'x', Votacao: null, Comissao: [{ Votacao: [rawVote('9')] }] }] }),
  ]);
  assert.deepEqual(data.votes.map((v) => v.id), ['1']);
  assert.deepEqual(Object.keys(data.items), ['I1']);
  assert.equal(data.items.I1.n, '5/XVII/1.ª');
  assert.equal(data.items.I1.pdf, 'https://app.parlamento.pt/doc.pdf?x=1');
});

test('reads the activities file', () => {
  const data = Parser.parse({ AtividadesGerais: { Atividades: [{
    Tipo: 'MOC', Numero: '1', Sessao: '1', Legislatura: 'XVII', Assunto: 'Moção', DescTipo: 'Moção',
    VotacaoDebate: [rawVote('7', { detalhe: detail('PCP') })],
  }] } });
  assert.equal(data.votes[0].s.PCP, 'F');
  assert.equal(data.items[data.votes[0].i].t, 'Moção');
});

test('rejects unknown files', () => {
  assert.throws(() => Parser.parse({ hello: 1 }), /Formato não reconhecido/);
  assert.throws(() => Parser.parse([initiative([])]), /não contém votações/);
});

test('only official links are accepted', () => {
  assert.equal(Parser.officialUrl('javascript:alert(1)'), '');
  assert.equal(Parser.officialUrl('https://parlamento.pt.evil.com/a'), '');
  assert.equal(Parser.officialUrl('https://evil.com/?u=https://parlamento.pt/'), '');
  assert.equal(Parser.officialUrl('http://debates.parlamento.pt/a'), 'https://debates.parlamento.pt/a');
});

test('merge replaces votes with the same id', () => {
  const base = { parties: ['PS'], items: {}, votes: [{ id: '1', r: 'old' }] };
  const next = { parties: ['PS', 'L'], items: {}, votes: [{ id: '1', r: 'new' }, { id: '2' }] };
  const merged = Parser.merge(base, null, next);
  assert.equal(merged.votes.length, 2);
  assert.equal(merged.votes[0].r, 'new');
  assert.deepEqual(merged.parties, ['PS', 'L']);
});

test('scores agreement, ignoring skipped votes and absent parties', () => {
  const votes = [
    { id: '1', s: { X: 'F', Y: 'C' } },
    { id: '2', s: { X: 'A', Y: 'F' } },
    { id: '3', s: { X: 'C' } },
  ];
  const [x, y] = Score.proximity(votes, { 1: { c: 'F' }, 2: { c: 'F' }, 3: { c: 'S' } }, ['Y', 'X']);
  assert.equal(x.party, 'X');
  assert.equal(x.percent, 75);
  assert.deepEqual([x.compared, x.same, x.partial, x.opposite], [2, 1, 1, 0]);
  assert.equal(y.percent, 50);
});

test('important votes weigh more, without changing the counts', () => {
  const votes = [{ id: '1', s: { X: 'F', Y: 'C' } }, { id: '2', s: { X: 'C', Y: 'F' } }];
  const [first, second] = Score.proximity(votes, { 1: { c: 'F' }, 2: { c: 'F', w: 3 } }, ['X', 'Y']);
  assert.deepEqual([first.party, first.percent, second.percent], ['Y', 75, 25]);
  assert.deepEqual([first.compared, first.same, first.opposite], [2, 1, 1]);
});

test('keeps only known importance values', () => {
  const clean = Store.cleanAnswers({
    1: { c: 'F', t: 1, w: 3 }, 2: { c: 'F', t: 1, w: 100 }, 3: { c: 'F', t: 1, w: '2' }, 4: { c: 'S', t: 1, w: 2 },
  });
  assert.deepEqual(Object.values(clean).map((a) => a.w), [3, undefined, undefined, undefined]);
});

test('groups phases', () => {
  assert.equal(Score.stage({ f: 'Votação final global' }), 'principal');
  assert.equal(Score.stage({ f: 'Votação Deliberação' }), 'deliberacao');
  assert.equal(Score.stage({ f: 'Votação na especialidade' }), 'especialidade');
  assert.equal(Score.stage({ f: 'Requerimento avocação plenário' }), 'processo');
  assert.equal(Score.stage({ f: 'Votação Deliberação', ds: 'Requerimento do PSD' }), 'processo');
});

test('finds the date one month back, also at month and year ends', () => {
  const cutoff = (y, m, d) => Score.recentCutoff(new Date(y, m - 1, d));
  assert.equal(cutoff(2026, 11, 29), '2026-10-29');
  assert.equal(cutoff(2026, 3, 31), '2026-02-28');
  assert.equal(cutoff(2028, 3, 30), '2028-02-29');
  assert.equal(cutoff(2027, 1, 15), '2026-12-15');
});

test('drops malformed stored answers', () => {
  const clean = Store.cleanAnswers({ 1: { c: 'F', t: 5 }, 2: { c: 'Z' }, abc: { c: 'F' }, 3: null });
  assert.deepEqual(clean, { 1: { c: 'F', t: 5 } });
});
