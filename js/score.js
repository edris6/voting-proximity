// Proximity between the user's answers and each party. Pure functions.
(function (root) {
  'use strict';

  /** 1 = same choice, 0.5 = one side abstained, 0 = opposite (yes against no). */
  function points(mine, theirs) {
    if (mine === theirs) return 1;
    return mine === 'A' || theirs === 'A' ? 0.5 : 0;
  }

  /**
   * @param votes   dataset votes
   * @param answers { [voteId]: { c: 'F' | 'A' | 'C' | 'S', w?: number } }
   *                'S' = skipped; w = importance of the vote (1 when absent)
   * @returns parties ordered from closest to furthest. `percent` is weighted by
   *          importance; `compared`, `same`, `partial` and `opposite` are counts.
   */
  function proximity(votes, answers, parties) {
    const totals = new Map(parties.map((party) => [party, {
      party, points: 0, weight: 0, compared: 0, same: 0, partial: 0, opposite: 0, matches: [],
    }]));

    for (const vote of votes) {
      const answer = answers[vote.id];
      if (!answer || answer.c === 'S') continue;
      for (const [party, stance] of Object.entries(vote.s)) {
        const total = totals.get(party);
        if (!total) continue;
        const value = points(answer.c, stance);
        const weight = answer.w || 1;
        total.points += weight * value;
        total.weight += weight;
        total.compared += 1;
        if (value === 1) total.same += 1;
        else if (value === 0.5) total.partial += 1;
        else total.opposite += 1;
        total.matches.push({ vote, mine: answer.c, theirs: stance, value, weight });
      }
    }

    return [...totals.values()]
      .map((t) => ({ ...t, percent: t.weight ? (100 * t.points) / t.weight : null }))
      .sort((a, b) => (b.percent ?? -1) - (a.percent ?? -1)
        || b.compared - a.compared
        || a.party.localeCompare(b.party));
  }

  /** Groups the official phase names into the four filters shown to the user. */
  function stage(vote) {
    if (/^requerimento/i.test(vote.ds || '')
      || /requerimento|baixa|redação final|apreciação|recurso/i.test(vote.f)) return 'processo';
    if (/especialidade/i.test(vote.f)) return 'especialidade';
    if (/delibera|atividade|relatório/i.test(vote.f)) return 'deliberacao';
    return 'principal';
  }

  /**
   * The date one calendar month before `today` (local time) as YYYY-MM-DD.
   * Votes dated after it are less than a month old. 31 March gives 28/29 February.
   */
  function recentCutoff(today) {
    const year = today.getFullYear();
    const month = today.getMonth() - 1;
    const day = Math.min(today.getDate(), new Date(year, month + 1, 0).getDate());
    const date = new Date(year, month, day);
    const two = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  }

  const api = { points, proximity, stage, recentCutoff };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VPScore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
