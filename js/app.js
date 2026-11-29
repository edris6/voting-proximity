(function () {
  'use strict';

  const { VPParser: Parser, VPScore: Score, VPStorage: Store } = window;

  const CHOICES = {
    F: { label: 'A favor', css: 'favor', key: '1' },
    A: { label: 'Abstenção', css: 'abstain', key: '2' },
    C: { label: 'Contra', css: 'against', key: '3' },
    S: { label: 'Saltar', css: 'skip', key: '4' },
  };
  const STAGES = {
    principal: 'Generalidade e votações finais',
    deliberacao: 'Deliberações e outras atividades',
    especialidade: 'Especialidade (artigo a artigo)',
    processo: 'Requerimentos e processo',
  };
  const COLORS = {
    PSD: '#f28c00', CH: '#25306b', PS: '#e8559a', IL: '#00a6d6', L: '#7ab51d',
    PCP: '#d0021b', 'CDS-PP': '#0a74c9', BE: '#8b1538', PAN: '#0f8a8a', JPP: '#2fae8f',
  };
  const IMPORTANCE = [
    { weight: 0.5, label: 'Pouca', factor: '×0,5' },
    { weight: 1, label: 'Normal', factor: '×1' },
    { weight: 2, label: 'Muita', factor: '×2' },
    { weight: 3, label: 'Essencial', factor: '×3' },
  ];
  const PAGE_SIZE = 40;
  const MIN_SAMPLE = 20;

  const defaultFilters = () => ({
    stages: { principal: true, deliberacao: true, especialidade: false, processo: false },
    unanimous: false,
    type: '',
    search: '',
    order: 'new',
  });

  const state = {
    data: null,
    imported: null,
    answers: {},
    filters: defaultFilters(),
    period: 'recent',     // never saved: the app always opens on the last month
    revealed: null,       // id of the vote just answered, kept on screen
    draftWeights: {},     // importance picked before answering
    historyFilter: 'voted',
    historyLimit: PAGE_SIZE,
    openParty: null,
    notice: null,
  };

  // ---------- helpers ----------

  /** Builds DOM nodes. Data is only ever inserted as text, never as HTML. */
  function h(tag, props, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props || {})) {
      if (value === false || value === null || value === undefined) continue;
      if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
      else if (name === 'class') node.className = value;
      else if (name === 'color') node.style.setProperty('--party', value);
      else if (name === 'width') node.style.width = value;
      else node.setAttribute(name, value === true ? '' : value);
    }
    node.append(...children.flat(Infinity).filter((c) => c !== false && c !== null && c !== undefined));
    return node;
  }

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const formatDate = (iso) => {
    const [year, month, day] = iso.split('-').map(Number);
    return new Date(year, month - 1, day).toLocaleDateString('pt-PT', { day: 'numeric', month: 'long', year: 'numeric' });
  };
  const normalise = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const itemOf = (vote) => state.data.items[vote.i] || { t: '(sem título)', k: '', n: '', a: [] };
  const color = (party) => COLORS[party] || '#777';
  const partyTag = (party) => h('span', { class: 'party', color: color(party) }, party);

  function save(key, value) {
    if (!Store.write(key, value)) {
      state.notice = { kind: 'error', text: 'O navegador não conseguiu guardar os dados (armazenamento cheio ou bloqueado). Exporte uma cópia no separador «Dados».' };
      return false;
    }
    return true;
  }

  function loadState() {
    const answers = Store.read(Store.KEYS.answers, {});
    const filters = Store.read(Store.KEYS.filters, {});
    const imported = Store.read(Store.KEYS.data, null);
    state.answers = Store.cleanAnswers(answers.value);
    const base = defaultFilters();
    state.filters = { ...base, ...filters.value, stages: { ...base.stages, ...(filters.value || {}).stages } };
    state.imported = imported.value && Array.isArray(imported.value.votes) ? imported.value : null;
    state.data = Parser.merge(window.VP_DATA, state.imported);
    state.data.votes.sort((a, b) => b.d.localeCompare(a.d) || Number(b.id) - Number(a.id));
    if (answers.error) {
      state.notice = { kind: 'error', text: 'Não foi possível ler as respostas guardadas neste navegador.' };
    }
  }

  function answer(vote, choice) {
    const weight = state.answers[vote.id]?.w ?? state.draftWeights[vote.id];
    delete state.draftWeights[vote.id];
    if (!choice) delete state.answers[vote.id];
    else {
      state.answers[vote.id] = { c: choice, t: Date.now() };
      if (choice !== 'S' && weight && weight !== 1) state.answers[vote.id].w = weight;
    }
    save(Store.KEYS.answers, state.answers);
  }

  /** Applies to the saved answer, or waits for one if there is none yet. */
  function setImportance(vote, weight) {
    const saved = state.answers[vote.id];
    if (!saved || saved.c === 'S') {
      state.draftWeights[vote.id] = weight;
      return;
    }
    const { w, ...rest } = saved;
    state.answers[vote.id] = { ...rest, t: Date.now(), ...(weight === 1 ? {} : { w: weight }) };
    save(Store.KEYS.answers, state.answers);
  }

  function matchesFilters(vote) {
    const f = state.filters;
    if (!f.stages[Score.stage(vote)]) return false;
    if (vote.u && !f.unanimous) return false;
    const item = itemOf(vote);
    if (f.type && item.k !== f.type) return false;
    if (f.search) {
      const haystack = normalise(`${item.t} ${item.k} ${item.n} ${vote.ds || ''}`);
      if (!normalise(f.search).split(/\s+/).every((word) => haystack.includes(word))) return false;
    }
    return true;
  }

  /** Undecided votes matching the filters, split into the last month and before. */
  function queues() {
    const cutoff = Score.recentCutoff(new Date());
    const pending = state.data.votes.filter((v) => !state.answers[v.id] && matchesFilters(v));
    if (state.filters.order === 'old') pending.reverse();
    return {
      cutoff,
      recent: pending.filter((v) => v.d > cutoff),
      older: pending.filter((v) => v.d <= cutoff),
    };
  }

  // ---------- shared pieces ----------

  function voteHeading(vote, level = 'h2') {
    const item = itemOf(vote);
    return [
      h('p', { class: 'meta' },
        h('time', { datetime: vote.d }, formatDate(vote.d)),
        h('span', { class: 'chip' }, vote.f),
        vote.u ? h('span', { class: 'chip' }, 'Unânime') : null),
      h('p', { class: 'kind' }, [item.k, item.n].filter(Boolean).join(' ')),
      h(level, {}, item.t),
      vote.ds ? h('div', { class: 'subject' }, h('strong', {}, 'O que está em votação'), h('p', {}, vote.ds)) : null,
    ];
  }

  function link(url, label) {
    return url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, label, ' ↗') : null;
  }

  function documentLinks(vote, includeDiary) {
    const item = itemOf(vote);
    const links = [
      link(item.pdf, 'Ler o texto'),
      link(item.url, 'Página oficial'),
      ...(vote.att || []).map(([name, url]) => link(url, name)),
      includeDiary ? link(vote.dar, 'Diário da Assembleia') : null,
    ].filter(Boolean);
    return links.length ? h('p', { class: 'links' }, links) : null;
  }

  function choiceButtons(vote, onPick) {
    const current = state.answers[vote.id]?.c;
    return h('div', { class: 'choices', role: 'group', 'aria-label': 'O meu voto' },
      Object.entries(CHOICES).map(([code, c]) => h('button', {
        type: 'button',
        class: `choice ${c.css}`,
        'aria-pressed': String(current === code),
        onclick: () => onPick(code),
      }, c.label, h('kbd', { 'aria-hidden': 'true' }, c.key))));
  }

  function importancePicker(vote) {
    const saved = state.answers[vote.id];
    const current = (saved && saved.c !== 'S' ? saved.w : state.draftWeights[vote.id]) || 1;
    return h('div', { class: 'importance', role: 'group', 'aria-label': 'Importância desta votação para mim (opcional)' },
      h('span', { class: 'small' }, 'Importância para mim (opcional)'),
      IMPORTANCE.map(({ weight, label, factor }) => h('button', {
        type: 'button', 'data-weight': weight, 'aria-pressed': String(current === weight),
        onclick: (e) => {
          setImportance(vote, weight);
          // Updated in place so that focus and open sections are kept.
          for (const button of e.currentTarget.parentElement.querySelectorAll('button')) {
            button.setAttribute('aria-pressed', String(button === e.currentTarget));
          }
        },
      }, label, ' ', h('span', { class: 'factor' }, factor))));
  }

  function partyPositions(vote) {
    const mine = state.answers[vote.id]?.c;
    const groups = ['F', 'A', 'C'].map((code) => ({
      code, parties: Object.keys(vote.s).filter((p) => vote.s[p] === code),
    }));
    return h('div', { class: 'reveal' },
      h('p', {}, 'Resultado: ', h('strong', {}, vote.r || 'não indicado')),
      h('dl', {}, groups.map((g) => [
        h('dt', { class: g.code === mine ? 'mine' : '' }, CHOICES[g.code].label, g.code === mine ? ' (como eu)' : ''),
        h('dd', {}, g.parties.length ? g.parties.map(partyTag) : '—'),
      ])),
      vote.abs ? h('p', { class: 'small' }, `Ausentes: ${vote.abs.join(', ')}`) : null,
      vote.div ? h('p', { class: 'small' }, `Houve divisão de votos em: ${vote.div.join(', ')}.`) : null,
      itemOf(vote).a.length ? h('p', { class: 'small' }, `Autoria: ${itemOf(vote).a.join(', ')}`) : null);
  }

  // ---------- view: vote ----------

  function filterPanel() {
    const f = state.filters;
    const types = [...new Set(Object.values(state.data.items).map((i) => i.k))].sort((a, b) => a.localeCompare(b, 'pt'));
    const update = (change) => {
      change();
      state.revealed = null;
      save(Store.KEYS.filters, f);
      render();
    };
    const checkbox = (label, checked, onchange) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked, onchange: (e) => update(() => onchange(e.target.checked)) }), label);
    const active = JSON.stringify(f) !== JSON.stringify(defaultFilters());

    return h('details', { class: 'filters', id: 'filters', open: filterPanel.open, ontoggle: (e) => { filterPanel.open = e.target.open; } },
      h('summary', {}, 'Filtros', active ? ' (alterados)' : ''),
      h('fieldset', {}, h('legend', {}, 'Que votações mostrar'),
        Object.entries(STAGES).map(([key, label]) => checkbox(label, f.stages[key], (on) => { f.stages[key] = on; })),
        checkbox('Incluir votações unânimes', f.unanimous, (on) => { f.unanimous = on; })),
      h('label', {}, 'Tipo',
        h('select', { onchange: (e) => update(() => { f.type = e.target.value; }) },
          h('option', { value: '' }, 'Todos'),
          types.map((t) => h('option', { value: t, selected: f.type === t }, t)))),
      h('label', {}, 'Pesquisar (prima Enter)',
        h('input', { type: 'search', value: f.search, placeholder: 'ex.: habitação', onchange: (e) => update(() => { f.search = e.target.value.trim(); }) })),
      h('label', {}, 'Ordem',
        h('select', { onchange: (e) => update(() => { f.order = e.target.value; }) },
          h('option', { value: 'new', selected: f.order === 'new' }, 'Mais recentes primeiro'),
          h('option', { value: 'old', selected: f.order === 'old' }, 'Mais antigas primeiro'))),
      h('button', { type: 'button', class: 'plain', onclick: () => update(() => { state.filters = Object.assign(f, defaultFilters()); }) }, 'Repor filtros'));
  }

  function showPeriod(period) {
    state.period = period;
    state.revealed = null;
    render();
    window.scrollTo({ top: 0 });
  }

  function periodTabs(lists) {
    const tab = (key, label) => h('button', {
      type: 'button', class: 'plain', 'data-period': key, 'aria-pressed': String(state.period === key),
      onclick: () => showPeriod(key),
    }, `${label} (${lists[key].length})`);
    return h('div', { class: 'tabs', role: 'group', 'aria-label': 'Período' },
      tab('recent', 'Último mês'), tab('older', 'Anteriores'));
  }

  function emptyQueue(lists) {
    if (state.period === 'older') {
      return h('article', { class: 'card empty' },
        h('h2', {}, 'Não há votações anteriores por decidir'),
        h('p', {}, 'Altere os filtros ou reveja as votações saltadas no separador «Histórico».'));
    }
    const recent = state.data.votes.filter((v) => v.d > lists.cutoff);
    const hidden = recent.filter((v) => !state.answers[v.id] && !matchesFilters(v)).length;
    const latest = state.data.votes[0]?.d;
    return h('article', { class: 'card empty' },
      h('h2', {}, recent.length ? 'Está em dia' : 'Não há votações com menos de um mês'),
      recent.length
        ? h('p', {}, 'Não tem votações do último mês por decidir com estes filtros.',
          hidden ? ` Os filtros escondem ${hidden}.` : '')
        : h('p', {}, latest ? `Os dados vão até ${formatDate(latest)}. ` : '',
          h('a', { href: '#dados' }, 'Atualizar votações')),
      lists.older.length ? h('button', {
        type: 'button', class: 'primary', id: 'go-older', onclick: () => showPeriod('older'),
      }, `Ver votações anteriores (${lists.older.length})`) : null);
  }

  function viewVote() {
    const lists = queues();
    const pending = lists[state.period];
    const revealed = state.revealed && state.data.votes.find((v) => v.id === state.revealed);
    const vote = revealed || pending[0];
    const answered = Object.values(state.answers).filter((a) => a.c !== 'S').length;

    const header = h('p', { class: 'progress', 'aria-live': 'polite' },
      `${plural(answered, 'voto dado', 'votos dados')} · ${plural(pending.length, 'votação por decidir', 'votações por decidir')}`);

    if (!vote) {
      return [periodTabs(lists), filterPanel(), header, emptyQueue(lists)];
    }

    const pick = (code) => {
      answer(vote, code);
      state.revealed = code === 'S' ? null : vote.id;
      render();
      if (code === 'S') window.scrollTo({ top: 0 });
      else document.getElementById('next')?.focus({ preventScroll: true });
    };

    const next = () => {
      state.revealed = null;
      render();
      window.scrollTo({ top: 0 });
    };

    return [
      periodTabs(lists),
      filterPanel(),
      header,
      h('article', { class: 'card' },
        voteHeading(vote),
        documentLinks(vote, Boolean(revealed)),
        importancePicker(vote),
        choiceButtons(vote, pick),
        revealed ? [
          partyPositions(vote),
          h('button', { type: 'button', class: 'primary', id: 'next', onclick: next }, 'Votação seguinte →'),
        ] : h('p', { class: 'small' }, 'As posições dos partidos aparecem depois de votar.')),
    ];
  }

  // ---------- view: results ----------

  function viewResults() {
    const results = Score.proximity(state.data.votes, state.answers, state.data.parties)
      .filter((r) => r.compared > 0);
    const answered = state.data.votes.filter((v) => state.answers[v.id] && state.answers[v.id].c !== 'S').length;

    if (!results.length) {
      return h('article', { class: 'card empty' },
        h('h2', {}, 'Ainda não há resultados'),
        h('p', {}, 'Vote em algumas propostas e volte aqui para ver de que partido está mais perto.'),
        h('a', { href: '#votar', class: 'primary' }, 'Começar a votar'));
    }

    const best = results[0].percent;
    const leaders = results.filter((r) => Math.abs(r.percent - best) < 1e-9).map((r) => r.party);

    return [
      h('article', { class: 'card' },
        h('h2', {}, answered < MIN_SAMPLE
          ? 'Resultado provisório'
          : leaders.length === 1 ? `Está mais perto de: ${leaders[0]}` : `Empate no topo: ${leaders.join(', ')}`),
        h('p', {}, `Com base em ${plural(answered, 'voto', 'votos')}.`,
          answered < MIN_SAMPLE ? ` Com menos de ${MIN_SAMPLE}, a ordem pode mudar muito.` : ''),
        h('ol', { class: 'ranking' }, results.map((r) => {
          const open = state.openParty === r.party;
          return h('li', { color: color(r.party) },
            h('button', {
              type: 'button', class: 'row', 'aria-expanded': String(open),
              onclick: () => { state.openParty = open ? null : r.party; render(); },
            },
            h('span', { class: 'name' }, r.party),
            h('span', { class: 'bar', 'aria-hidden': 'true' }, h('span', { width: `${r.percent}%` })),
            h('span', { class: 'percent' }, `${Math.round(r.percent)}%`),
            h('span', { class: 'detail' },
              `${r.same} iguais · ${r.partial} parciais · ${r.opposite} opostos · ${plural(r.compared, 'votação', 'votações')}`,
              r.compared < MIN_SAMPLE ? ' · poucos dados' : '')),
            open ? partyBreakdown(r) : null);
        })),
        h('p', { class: 'small' }, 'Voto igual vale 1 ponto, abstenção de um dos lados vale 0,5, e «a favor» contra «contra» vale 0. A percentagem é a média das votações comparadas, em que cada uma pesa conforme a importância que lhe deu (pouca ×0,5, normal ×1, muita ×2, essencial ×3). Votações saltadas e ausências do partido não contam. Toque num partido para ver os detalhes.')),
    ];
  }

  function partyBreakdown(result) {
    const section = (title, value) => {
      const matches = result.matches.filter((m) => m.value === value)
        .sort((a, b) => b.weight - a.weight); // most important first, then newest
      if (!matches.length) return null;
      return h('details', {}, h('summary', {}, `${title} (${matches.length})`),
        h('ul', {}, matches.slice(0, 100).map((m) => h('li', {},
          h('span', { class: 'small' }, `${formatDate(m.vote.d)} · eu: ${CHOICES[m.mine].label} · ${result.party}: ${CHOICES[m.theirs].label}`,
            m.weight === 1 ? '' : ` · importância: ${IMPORTANCE.find((i) => i.weight === m.weight).label}`),
          h('span', {}, itemOf(m.vote).t),
          m.vote.ds ? h('span', { class: 'small' }, m.vote.ds) : null,
          link(itemOf(m.vote).pdf, 'Ler o texto')))),
        matches.length > 100 ? h('p', { class: 'small' }, 'São mostradas 100: as mais importantes e recentes.') : null);
    };
    return h('div', { class: 'breakdown' },
      section('Onde discordamos', 0), section('Acordo parcial', 0.5), section('Onde concordamos', 1));
  }

  // ---------- view: history ----------

  function viewHistory() {
    const skipped = state.historyFilter === 'skipped';
    const rows = state.data.votes
      .filter((v) => state.answers[v.id] && (state.answers[v.id].c === 'S') === skipped)
      .sort((a, b) => state.answers[b.id].t - state.answers[a.id].t);
    const tab = (key, label) => h('button', {
      type: 'button', class: 'plain', 'aria-pressed': String(state.historyFilter === key),
      onclick: () => { state.historyFilter = key; state.historyLimit = PAGE_SIZE; render(); },
    }, label);

    return [
      h('div', { class: 'tabs' }, tab('voted', 'Votadas'), tab('skipped', 'Saltadas')),
      skipped && rows.length ? h('button', {
        type: 'button', class: 'plain',
        onclick: () => {
          rows.forEach((v) => answer(v, null));
          render();
        },
      }, 'Voltar a pôr todas as saltadas na fila') : null,
      rows.length ? null : h('p', { class: 'card empty' }, skipped ? 'Não saltou nenhuma votação.' : 'Ainda não votou em nada.'),
      rows.slice(0, state.historyLimit).map((vote) => h('article', { class: 'card compact' },
        voteHeading(vote, 'h3'),
        documentLinks(vote, true),
        importancePicker(vote),
        choiceButtons(vote, (code) => { answer(vote, code); render(); }),
        skipped ? null : h('details', {}, h('summary', {}, 'Como votaram os partidos'), partyPositions(vote)),
        h('button', { type: 'button', class: 'plain', onclick: () => { answer(vote, null); render(); } }, 'Apagar resposta'))),
      rows.length > state.historyLimit ? h('button', {
        type: 'button', class: 'primary',
        onclick: () => { state.historyLimit += PAGE_SIZE; render(); },
      }, 'Mostrar mais') : null,
    ];
  }

  // ---------- view: data ----------

  async function importOfficial(files) {
    state.notice = { kind: 'info', text: 'A processar… ficheiros grandes demoram alguns segundos.' };
    render();
    await new Promise((resolve) => setTimeout(resolve, 50));
    try {
      let incoming = null;
      for (const file of files) {
        const raw = JSON.parse((await file.text()).replace(/^﻿/, ''));
        incoming = Parser.merge(incoming, Parser.parse(raw, state.data.parties));
      }
      // Store only what differs from the bundled snapshot, to save space.
      const bundled = new Map(window.VP_DATA.votes.map((v) => [v.id, JSON.stringify(v)]));
      const changed = incoming.votes.filter((v) => bundled.get(v.id) !== JSON.stringify(v));
      const known = new Set(state.data.votes.map((v) => v.id));
      const added = incoming.votes.filter((v) => !known.has(v.id)).length;
      const delta = Parser.merge(state.imported, {
        parties: incoming.parties,
        votes: changed,
        items: Object.fromEntries(changed.map((v) => [v.i, incoming.items[v.i]])),
      });
      if (save(Store.KEYS.data, delta)) {
        loadState();
        state.notice = { kind: 'info', text: `Importação concluída: ${plural(added, 'votação nova', 'votações novas')}.` };
      }
    } catch (error) {
      state.notice = {
        kind: 'error',
        text: error instanceof SyntaxError ? 'O ficheiro não é JSON válido (o download pode estar incompleto).' : error.message,
      };
    }
    render();
  }

  async function importBackup(file) {
    try {
      const backup = JSON.parse(await file.text());
      const incoming = Store.cleanAnswers(backup.answers);
      const count = Object.keys(incoming).length;
      if (!count) throw new Error('empty');
      // The most recent answer to each vote wins.
      const merged = { ...state.answers };
      for (const [id, value] of Object.entries(incoming)) {
        if (!merged[id] || value.t >= merged[id].t) merged[id] = value;
      }
      state.answers = merged;
      if (save(Store.KEYS.answers, merged)) {
        state.notice = { kind: 'info', text: `Cópia importada: ${plural(count, 'resposta', 'respostas')}.` };
      }
    } catch {
      state.notice = { kind: 'error', text: 'Este ficheiro não é uma cópia de segurança válida.' };
    }
    render();
  }

  function exportBackup() {
    const blob = new Blob([JSON.stringify({ app: 'voting-proximity', exported: new Date().toISOString(), answers: state.answers }, null, 2)], { type: 'application/json' });
    const anchor = h('a', { href: URL.createObjectURL(blob), download: `os-meus-votos-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
  }

  function viewData() {
    const dates = state.data.votes.map((v) => v.d);
    const filePicker = (label, multiple, onFiles) => h('label', { class: 'file' }, label,
      h('input', {
        type: 'file', accept: '.json,.txt', multiple,
        onchange: (e) => { const files = [...e.target.files]; e.target.value = ''; if (files.length) onFiles(files); },
      }));

    return [
      h('article', { class: 'card' },
        h('h2', {}, 'Atualizar votações'),
        h('p', {}, `${plural(state.data.votes.length, 'votação', 'votações')} em plenário, de ${formatDate(dates[dates.length - 1])} a ${formatDate(dates[0])}.`),
        h('ol', {},
          h('li', {}, 'Abra os dados abertos: ',
            link('https://www.parlamento.pt/Cidadania/Paginas/DAIniciativas.aspx', 'Iniciativas'), ' e ',
            link('https://www.parlamento.pt/Cidadania/Paginas/DAatividades.aspx', 'Atividades'), '.'),
          h('li', {}, 'Escolha a legislatura e descarregue o ficheiro «…_json.txt».'),
          h('li', {}, 'Selecione-o aqui. É lido apenas no seu computador.')),
        filePicker('Importar ficheiro oficial', true, importOfficial),
        state.imported ? h('button', {
          type: 'button', class: 'plain',
          onclick: () => {
            if (!window.confirm('Remover os dados importados e voltar aos incluídos na aplicação? As suas respostas são mantidas.')) return;
            Store.remove(Store.KEYS.data);
            loadState();
            render();
          },
        }, 'Remover dados importados') : null),
      h('article', { class: 'card' },
        h('h2', {}, 'As minhas respostas'),
        h('p', {}, `${plural(Object.keys(state.answers).length, 'resposta guardada', 'respostas guardadas')} apenas neste navegador. Se limpar os dados do navegador, perdem-se: guarde uma cópia.`),
        h('button', { type: 'button', class: 'primary', onclick: exportBackup }, 'Exportar cópia de segurança'),
        filePicker('Importar cópia de segurança', false, (files) => importBackup(files[0])),
        h('button', {
          type: 'button', class: 'danger',
          onclick: () => {
            if (!window.confirm('Apagar todas as respostas? Não é possível anular.')) return;
            state.answers = {};
            state.revealed = null;
            Store.remove(Store.KEYS.answers);
            render();
          },
        }, 'Apagar todas as respostas')),
      h('article', { class: 'card' },
        h('h2', {}, 'Privacidade e método'),
        h('p', {}, 'Não há contas, cookies nem estatísticas. A aplicação só carrega os seus próprios ficheiros: as suas respostas ficam neste navegador e nunca são enviadas. Só os links com ↗ abrem o site do Parlamento.'),
        h('p', {}, 'As posições são as registadas pela Assembleia da República, por grupo parlamentar ou partido. Quando um grupo se divide e só há contagens, vale a opção com mais deputados. Votos individuais nomeados e votações em comissão não contam. Esta aplicação não é oficial.')),
    ];
  }

  // ---------- routing ----------

  const VIEWS = { votar: viewVote, resultados: viewResults, historico: viewHistory, dados: viewData };
  const currentView = () => (Object.hasOwn(VIEWS, location.hash.slice(1)) ? location.hash.slice(1) : 'votar');

  function render() {
    const name = currentView();
    const main = document.getElementById('main');
    const notice = state.notice
      ? h('p', { class: `notice ${state.notice.kind}`, role: state.notice.kind === 'error' ? 'alert' : 'status' }, state.notice.text)
      : null;
    main.replaceChildren(...[notice, VIEWS[name]()].flat(Infinity).filter(Boolean));
    document.querySelectorAll('nav a').forEach((a) => {
      if (a.hash === `#${name}`) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
  }

  if (!window.VP_DATA) {
    document.getElementById('main').textContent = 'Falta o ficheiro data/votes.js. Execute: node scripts/update-data.mjs';
    return;
  }

  window.addEventListener('hashchange', () => {
    state.notice = null;
    state.revealed = null;
    render();
    window.scrollTo({ top: 0 });
  });
  window.addEventListener('storage', () => { loadState(); render(); });
  document.addEventListener('keydown', (e) => {
    if (currentView() !== 'votar' || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (e.target.closest('input, select, textarea')) return;
    const entry = Object.values(CHOICES).find((c) => c.key === e.key);
    if (entry) document.querySelector(`.choice.${entry.css}`)?.click();
  });

  loadState();
  render();
})();
