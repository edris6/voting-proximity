// Everything the app remembers lives in this browser's localStorage.
(function (root) {
  'use strict';

  const KEYS = { answers: 'vp.answers', filters: 'vp.filters', data: 'vp.data' };
  const CHOICES = ['F', 'A', 'C', 'S'];
  const WEIGHTS = [0.5, 2, 3]; // importance other than the normal 1, which is not stored

  /** Returns { value, error }. Unreadable content is set aside, never discarded. */
  function read(key, fallback) {
    let raw = null;
    try {
      raw = root.localStorage.getItem(key);
      return { value: raw === null ? fallback : JSON.parse(raw), error: null };
    } catch (error) {
      if (raw !== null) {
        try { root.localStorage.setItem(`${key}.corrupt`, raw); } catch { /* storage full */ }
      }
      return { value: fallback, error };
    }
  }

  /** Returns false when the browser refuses to save (quota, private mode...). */
  function write(key, value) {
    try {
      root.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }

  function remove(key) {
    try { root.localStorage.removeItem(key); return true; } catch { return false; }
  }

  /** Keeps only well-formed entries from a stored or imported answers object. */
  function cleanAnswers(value) {
    const out = {};
    if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
    for (const [id, answer] of Object.entries(value)) {
      if (/^\d+$/.test(id) && answer && CHOICES.includes(answer.c)) {
        out[id] = { c: answer.c, t: Number(answer.t) || 0 };
        if (answer.c !== 'S' && WEIGHTS.includes(answer.w)) out[id].w = answer.w;
      }
    }
    return out;
  }

  const api = { KEYS, read, write, remove, cleanAnswers };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VPStorage = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
