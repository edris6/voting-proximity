// Converts the official open-data files of the Assembleia da República
// (Iniciativas*_json.txt and Atividades*_json.txt) into the app's compact format.
// Shared by the browser (file import) and by scripts/update-data.mjs.
(function (root) {
  'use strict';

  const CHOICE_BY_LABEL = { 'A Favor': 'F', 'Contra': 'C', 'Abstenção': 'A' };

  const list = (value) => (Array.isArray(value) ? value : value ? [value] : []);
  const text = (value) => String(value == null ? '' : value).replace(/\s+/g, ' ').trim();

  /** Only links to parlamento.pt are kept, always over https. */
  function officialUrl(value) {
    const match = /^https?:\/\/((?:[a-z0-9-]+\.)*parlamento\.pt)(\/\S*)$/i.exec(text(value));
    return match ? `https://${match[1]}${match[2]}` : '';
  }

  /**
   * Reads the "detalhe" field, e.g.
   *   "A Favor: <I>PSD</I>, <I> 1-PS</I><BR>Contra:<I> Maria Silva (PS)</I>"
   * A party named on its own gives the party position. Entries such as "77-PSD"
   * (deputy counts, used when a group is divided) only decide the position when
   * the party is never named on its own; the largest count wins and ties give
   * no position. Individually named deputies are ignored.
   */
  function parseDetail(detail) {
    const plain = new Map();
    const counted = new Map();
    for (const line of String(detail || '').split(/<BR\s*\/?>/i)) {
      const choice = CHOICE_BY_LABEL[line.split(':')[0].trim()];
      if (!choice) continue;
      for (const match of line.matchAll(/<I>(.*?)<\/I>/gi)) {
        const token = text(match[1]);
        if (!token || token.includes('(')) continue;
        const count = /^(\d+)\s*-\s*(.+)$/.exec(token);
        if (count) {
          const party = count[2].trim();
          if (!counted.has(party)) counted.set(party, {});
          counted.get(party)[choice] = (counted.get(party)[choice] || 0) + Number(count[1]);
        } else {
          if (!plain.has(token)) plain.set(token, new Set());
          plain.get(token).add(choice);
        }
      }
    }

    const stances = {};
    const divided = [];
    for (const [party, choices] of plain) {
      if (choices.size === 1) stances[party] = [...choices][0];
      else divided.push(party);
    }
    for (const [party, tally] of counted) {
      if (!divided.includes(party)) divided.push(party);
      if (plain.has(party)) continue;
      const ranked = Object.entries(tally).sort((a, b) => b[1] - a[1]);
      if (ranked.length === 1 || ranked[0][1] > ranked[1][1]) stances[party] = ranked[0][0];
    }
    return { stances, divided };
  }

  function parseVote(raw, itemKey, phase) {
    const { stances, divided } = parseDetail(raw.detalhe);
    const vote = {
      id: text(raw.id),
      i: itemKey,
      d: text(raw.data),
      f: text(phase),
      r: text(raw.resultado),
      s: stances,
    };
    if (raw.unanime) vote.u = 1;
    if (raw.descricao) vote.ds = text(raw.descricao);
    const absent = list(raw.ausencias).map(text).filter(Boolean);
    if (absent.length) vote.abs = absent;
    if (divided.length) vote.div = divided;
    const diary = list(raw.publicacao).map((p) => officialUrl(p && p.URLDiario)).find(Boolean);
    if (diary) vote.dar = diary;
    return vote;
  }

  function attachments(files) {
    return list(files)
      .map((f) => [text(f.anexoNome) || 'Anexo', officialUrl(f.anexoFich)])
      .filter((f) => f[1]);
  }

  /** Iniciativas file: bills, draft resolutions, etc. Only plenary votes are kept. */
  function parseInitiatives(raw, out) {
    for (const ini of raw) {
      const key = `I${ini.IniId}`;
      let hasVotes = false;
      for (const event of list(ini.IniEventos)) {
        for (const rawVote of list(event.Votacao)) {
          const vote = parseVote(rawVote, key, event.Fase);
          if (!vote.id || !vote.d) continue;
          const diary = list(event.PublicacaoFase).map((p) => officialUrl(p && p.URLDiario)).find(Boolean);
          if (!vote.dar && diary) vote.dar = diary;
          const files = attachments(event.AnexosFase);
          if (files.length) vote.att = files;
          out.votes.push(vote);
          hasVotes = true;
        }
      }
      if (!hasVotes) continue;

      const groups = list(ini.IniAutorGruposParlamentares).map((g) => text(g.GP)).filter(Boolean);
      const other = ini.IniAutorOutros ? text(ini.IniAutorOutros.nome) : '';
      out.items[key] = {
        t: text(ini.IniTitulo),
        k: text(ini.IniDescTipo),
        n: [ini.IniNr, ini.IniLeg, ini.IniSel ? `${ini.IniSel}.ª` : ''].filter(Boolean).join('/'),
        a: groups.length ? groups : other ? [other] : [],
        pdf: officialUrl(ini.IniLinkTexto),
        url: `https://www.parlamento.pt/ActividadeParlamentar/Paginas/DetalheIniciativa.aspx?BID=${encodeURIComponent(ini.IniId)}`,
      };
    }
  }

  /** Atividades file: motions, "votos" (condolences, condemnations...), reports. */
  function parseActivities(raw, out) {
    const general = raw.AtividadesGerais || {};
    const add = (key, entry, rawVotes, phase) => {
      const votes = list(rawVotes)
        .map((v) => parseVote(v, key, phase))
        .filter((v) => v.id && v.d);
      if (!votes.length) return;
      out.votes.push(...votes);
      const document = list(entry.Documentos).map((d) => officialUrl(d.URL)).find(Boolean);
      const publication = list(entry.Publicacao).map((p) => officialUrl(p && p.URLDiario)).find(Boolean);
      out.items[key] = {
        t: text(entry.Assunto),
        k: text(entry.DescTipo) || 'Atividade',
        n: [entry.Numero, entry.Legislatura, entry.Sessao ? `${entry.Sessao}.ª` : ''].filter(Boolean).join('/'),
        a: list(entry.AutoresGP).map(text).filter((a) => a && !a.includes('(')),
        pdf: document || publication || '',
        url: '',
      };
    };

    list(general.Atividades).forEach((entry, index) => {
      const key = `A${entry.Tipo}-${entry.Numero}-${entry.Sessao}-${index}`;
      add(key, entry, entry.VotacaoDebate, 'Votação de atividade');
    });
    list(general.Relatorios).forEach((entry, index) => {
      const votes = list(entry.VotacaoDebate).concat(list(entry.VotacaoRelatorio)
        .filter((v) => v.tipoReuniao === 'RP'));
      add(`R${index}-${entry.DataEntrada}`, entry, votes, 'Votação de relatório');
    });
  }

  /**
   * Unanimous votes usually come without a party list: every known party that
   * was not absent is given the position that matches the result.
   */
  function fillUnanimous(dataset) {
    const parties = new Set(dataset.parties);
    for (const vote of dataset.votes) Object.keys(vote.s).forEach((p) => parties.add(p));
    dataset.parties = [...parties];
    for (const vote of dataset.votes) {
      if (!vote.u || Object.keys(vote.s).length) continue;
      const choice = vote.r === 'Aprovado' ? 'F' : vote.r === 'Rejeitado' ? 'C' : '';
      if (!choice) continue;
      const absent = new Set(vote.abs || []);
      for (const party of dataset.parties) if (!absent.has(party)) vote.s[party] = choice;
    }
    return dataset;
  }

  function emptyDataset() {
    return { version: 1, parties: [], items: {}, votes: [] };
  }

  /** Combines datasets; for the same vote or item, the later dataset wins. */
  function merge(...datasets) {
    const out = emptyDataset();
    const votes = new Map();
    const parties = new Set();
    for (const data of datasets) {
      if (!data) continue;
      Object.assign(out.items, data.items);
      for (const vote of data.votes) votes.set(vote.id, vote);
      for (const party of data.parties) parties.add(party);
    }
    out.votes = [...votes.values()];
    out.parties = [...parties];
    return out;
  }

  /**
   * Converts one file without completing unanimous votes. Use it to combine
   * several files and then call fillUnanimous once, with every party known.
   * @param {unknown} raw parsed JSON of one official file
   */
  function convert(raw) {
    const out = emptyDataset();
    if (Array.isArray(raw) && raw.some((x) => x && x.IniId)) parseInitiatives(raw, out);
    else if (raw && raw.AtividadesGerais) parseActivities(raw, out);
    else throw new Error('Formato não reconhecido. Use o ficheiro Iniciativas…_json.txt ou Atividades…_json.txt.');
    if (!out.votes.length) throw new Error('O ficheiro não contém votações.');
    return out;
  }

  /** @param {unknown} raw parsed JSON of one official file */
  function parse(raw, knownParties = []) {
    const out = convert(raw);
    out.parties = [...knownParties];
    return fillUnanimous(out);
  }

  const api = { parse, convert, fillUnanimous, parseDetail, merge, officialUrl };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VPParser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
