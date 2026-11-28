// makefun-diff, faster: an independent implementation of make.fun's makefun-diff 1.0.0
// line-diff rule. run({old, new}) returns the same patch string makefun-diff returns.
//
// The rule, as makefun-diff 1.0.0's header states it: a text is cut after every "\n"
// (the only separator; a "\r" stays part of its line) and a last line without "\n" is a
// line too. The longest common prefix of lines is kept, then the longest common suffix
// of what is left; between them Myers's greedy search runs from the first lines, keeping
// on each diagonal the path that reaches furthest into the old text and taking the
// deletion when a deletion and an insertion reach the same point, never moving past
// either text's end, pruning nothing, and following every run of equal lines as far as
// it goes. The first path to reach both ends is the script.
//
// Why this is faster than the reference: the reference keeps one object per diagonal per
// level, each holding a linked list of components, so every one of the ~7 million steps
// of a 27k-line case allocates two objects. This keeps the furthest-reaching old
// position in one flat Int32Array, compares interned line numbers instead of strings,
// records one direction bit per step in a bitset, and replays the path once at the end
// to emit the runs. The search itself is the same greedy Myers with the same tie-break.

const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const lines = new Array(last + (parts[last] === '' ? 0 : 1));
  for (let i = 0; i < last; i++) lines[i] = `${parts[i]}\n`;
  if (parts[last] !== '') lines[last] = parts[last];
  return lines;
}

/** One line as the patch writes it: its op, the line, and "%" on a line of its own when it had no "\n". */
function written(op, line) {
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length, m = b.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  const na = n - prefix - suffix, nb = m - prefix - suffix;
  if (na === 0 || nb === 0) {
    if (na > 0) runs.push({ kind: DELETE, count: na });
    if (nb > 0) runs.push({ kind: INSERT, count: nb });
    if (suffix > 0) runs.push({ kind: KEEP, count: suffix });
    return render(a, b, runs);
  }

  // Line numbers: equal lines get equal ids, so the search compares integers.
  const ids = new Map();
  const aid = new Int32Array(na + 1), bid = new Int32Array(nb + 1);
  for (let i = 0; i < na; i++) {
    const s = a[prefix + i];
    let v = ids.get(s);
    if (v === undefined) { v = ids.size; ids.set(s, v); }
    aid[i] = v;
  }
  for (let i = 0; i < nb; i++) {
    const s = b[prefix + i];
    let v = ids.get(s);
    if (v === undefined) { v = ids.size; ids.set(s, v); }
    bid[i] = v;
  }
  // Sentinels: a real id is >= 0, so these never match a line and stop a snake.
  aid[na] = -1;
  bid[nb] = -2;

  const a1 = na - 1, b1 = nb - 1, total = na + nb, off = total + 1;
  // V[k + off]: the furthest old line the best path of the current level reaches on
  // diagonal k; -2 marks a diagonal no path reaches.
  const V = new Int32Array(2 * total + 6).fill(-2);
  // One bit per (d, k) step: 1 when the step into that diagonal was a deletion.
  // Only levels up to the answer's distance are visited, so size for a generous bound
  // and grow if a pathological input needs more.
  let bits = new Uint8Array(Math.min(1 << 22, Math.ceil((total * (total + 1)) / 16) + 8));
  const needBits = (d) => Math.ceil(((d + 1) * (d + 2)) / 16) + 8;

  let x = -1, y = -1;
  while (aid[x + 1] === bid[y + 1]) { x++; y++; }
  let foundD = 0, foundK = 0, w = 0;
  if (!(x >= a1 && y >= b1)) {
    V[off] = x;
    search:
    for (let d = 1; d <= total; d++) {
      const need = needBits(d);
      if (need > bits.length) {
        const grown = new Uint8Array(Math.max(need, bits.length * 2));
        grown.set(bits);
        bits = grown;
      }
      const lo = off - d, hi = off + d;
      for (let i = lo; i <= hi; i += 2) {
        const k = i - off;
        const xd = V[i - 1], xi = V[i + 1];
        let nx, del;
        if (xd !== -2 && xd < a1) {
          // A deletion: one old line past the (d-1) point on k-1.
          nx = xd + 1; del = 1;
          // An insertion: the (d-1) point on k+1, which wins only when it is further in.
          if (xi !== -2 && xi - k < nb && xi > xd + 1) { nx = xi; del = 0; }
        } else if (xi !== -2 && xi - k < nb) {
          nx = xi; del = 0;
        } else {
          V[i] = -2; w++;
          continue;
        }
        // Follow every run of equal lines as far as it goes (the sentinels stop it).
        let ny = nx - k;
        while (aid[nx + 1] === bid[ny + 1]) { nx++; ny++; }
        V[i] = nx;
        if (del === 1) bits[w >> 3] |= 1 << (w & 7);
        w++;
        if (nx >= a1 && ny >= b1) { foundD = d; foundK = k; break search; }
      }
    }
    if (foundD === 0) throw new Error('makefun-diff: the search ended without reaching both ends');
  }

  // Read the direction bit of each step back along the winning diagonal.
  const kinds = new Uint8Array(foundD);
  let k = foundK;
  for (let d = foundD; d >= 1; d--) {
    const idx = ((d * (d - 1)) >> 1) + (d - 1) + ((k + d) >> 1);
    const del = (bits[idx >> 3] >> (idx & 7)) & 1;
    kinds[d - 1] = del;
    k = del === 1 ? k - 1 : k + 1;
  }

  // Replay the path once to emit the runs, following the same snakes.
  let px = -1, py = -1;
  let keep = 0;
  while (aid[px + 1] === bid[py + 1]) { px++; py++; keep++; }
  if (keep > 0) runs.push({ kind: KEEP, count: keep });
  for (let d = 0; d < foundD; d++) {
    if (kinds[d] === 1) { px++; runs.push({ kind: DELETE, count: 1 }); }
    else { py++; runs.push({ kind: INSERT, count: 1 }); }
    let c = 0;
    while (aid[px + 1] === bid[py + 1]) { px++; py++; c++; }
    if (c > 0) runs.push({ kind: KEEP, count: c });
  }
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });
  return render(a, b, runs);
}

/** The patch: the header line, then each hunk's line and the lines it covers. */
function render(a, b, runs) {
  const n = a.length, m = b.length;
  // The change runs: each a stretch of deletions and insertions between kept lines.
  const changes = [];
  let o = 0, p = 0, deleted = 0, inserted = 0;
  for (let r = 0; r < runs.length; r++) {
    const run = runs[r];
    if (run.kind === KEEP) { o += run.count; p += run.count; continue; }
    let c = changes.length > 0 ? changes[changes.length - 1] : undefined;
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (run.kind === DELETE) { c.dels += run.count; o += run.count; deleted += run.count; }
    else { c.ins += run.count; p += run.count; inserted += run.count; }
  }
  // The hunks: change runs at most 2 * 3 kept lines apart share one.
  const hunks = [];
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const h = hunks.length > 0 ? hunks[hunks.length - 1] : undefined;
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0], last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) out.push(written(KEEP, a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, a[at]));
  }
  return out.join('');
}
