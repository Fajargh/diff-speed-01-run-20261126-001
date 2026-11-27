// A faster drop-in for makefun-diff 1.0.0: run(input) returns exactly make.fun's own patch of
// { old, new } as one JSON string, byte for byte, but at a fraction of the CPU time.
//
// The rule, from the baseline's index.js header: a text is cut after every "\n" (the only separator;
// a "\r" is part of its line), and a last line with no "\n" is a line too. Two lines are equal only
// when they are the same code units, newline or its absence included. The edit script keeps the common
// prefix of lines, then the common suffix of the lines left; between them Myers's greedy search from the
// first lines, which keeps on each diagonal the path reaching furthest into the old text and, when a
// deletion and an insertion reach the same point, the deletion's (jsdiff takes the insertion's), never
// moves past either text's end, prunes no edge diagonal, and follows every run of lines equal in both as
// far as it goes; the first path to reach both ends is the script. The patch is a line
// "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I", then each hunk's line "@ os ol ns nl" and
// one line per line it covers ("=" kept, "-" deleted, "+" inserted); each run of changes lists its
// deletions before its insertions and shows up to 3 kept lines before and after it, and two runs at most
// 6 kept lines apart share a hunk. A line that ends its text with no newline is written with one and
// followed by a line "%". Identical texts are the first line alone.
//
// Speed, against the reference's object-per-step search: lines are interned to small integers once per
// case (so the search compares ints, never strings), the search runs on Int32Array V-rows with no object
// allocation at all, the rows are kept for an exact backtrack that re-derives every choice from the
// stored furthest points (same tie-break, same gates), and the middle slices carry distinct sentinels so
// the snake walk needs no bounds checks. Nothing is cached from one case to the next: every run() call
// builds its interning tables fresh.

const KEEP = 0;
const DEL = 1;
const INS = 2;

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  const oldText = input.old;
  const newText = input.new;

  // Per-case interning state: a line's id is its index into lineText. A "\n"-terminated line and a bare
  // line with the same content are different lines, so they intern through separate maps.
  const lineText = []; // id -> the line, with its trailing "\n" when it has one
  const lineHasNL = []; // id -> whether the line ends with "\n"
  const termMap = new Map(); // line content (no "\n") -> id of the "\n"-terminated line
  const bareMap = new Map(); // line content -> id of the bare (no-"\n") line

  function tokenize(text) {
    const parts = text.split('\n');
    const ids = new Int32Array(parts.length);
    let count = 0;
    const last = parts.length - 1;
    for (let i = 0; i < last; i++) {
      const part = parts[i];
      let id = termMap.get(part);
      if (id === undefined) {
        id = lineText.length;
        lineText.push(part + '\n');
        lineHasNL.push(true);
        termMap.set(part, id);
      }
      ids[count++] = id;
    }
    if (parts[last] !== '') {
      const part = parts[last];
      let id = bareMap.get(part);
      if (id === undefined) {
        id = lineText.length;
        lineText.push(part);
        lineHasNL.push(false);
        bareMap.set(part, id);
      }
      ids[count++] = id;
    }
    return ids.subarray(0, count);
  }

  const A = tokenize(oldText);
  const B = tokenize(newText);
  const n = A.length;
  const m = B.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;
  const n2 = n - prefix - suffix;
  const m2 = m - prefix - suffix;

  const midRuns = (n2 === 0 && m2 === 0) ? [] : myers(A, prefix, n2, B, prefix, m2);

  // The runs of the whole edit script, adjacent runs of one kind merged.
  const runs = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const last = runs[runs.length - 1];
    if (last && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  };
  pushRun(KEEP, prefix);
  for (const r of midRuns) pushRun(r[0], r[1]);
  pushRun(KEEP, suffix);

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o
  // and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const [kind, count] of runs) {
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DEL) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * 3 kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }

  // The patch.
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const written = (op, id) => {
    const line = lineText[id];
    return lineHasNL[id] ? op + line : op + line + '\n%\n';
  };
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', A[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', A[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', B[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', A[at]));
  }
  return out.join('');
}

/**
 * Myers's greedy search on the middle slices A[a0 .. a0+n) into B[b0 .. b0+m), returning the runs
 * [{ kind, count }] of the edit script, in order. The forward pass keeps, for every edit distance d
 * and diagonal k, the furthest old-line count x reached, in one Int32Array per d (padded with -1
 * sentinels at both ends), and the backtrack re-derives each step's choice from those stored points,
 * so the script is the reference's exactly: deletion wins a tie, no move past either text's end, no
 * edge diagonal pruned, every equal run followed as far as it goes, the first path to both ends.
 */
function myers(A, a0, n, B, b0, m) {
  // The middle slices with distinct sentinels appended (-1 and -2, never a real line id): the snake
  // walk then needs no bounds checks, since a sentinel never equals a line id or the other sentinel.
  const AA = new Int32Array(n + 1);
  AA.set(A.subarray(a0, a0 + n));
  AA[n] = -1;
  const BB = new Int32Array(m + 1);
  BB.set(B.subarray(b0, b0 + m));
  BB[m] = -2;

  // rows[d] is the V-row for edit distance d: rows[d][j + 1] is the furthest x on diagonal
  // k = -d + 2j, after following the snake, or -1 when no path reaches that diagonal.
  const rows = [];
  let D = -1;
  {
    const row = new Int32Array(3);
    row[0] = -1;
    row[2] = -1;
    let x = 0;
    let y = 0;
    while (AA[x] === BB[y]) {
      x++;
      y++;
    }
    row[1] = x;
    rows.push(row);
    if (x >= n && y >= m) D = 0;
  }
  for (let d = 1; D < 0 && d <= n + m; d++) {
    const prev = rows[d - 1];
    const cur = new Int32Array(d + 3);
    cur[0] = -1;
    cur[d + 2] = -1;
    rows.push(cur);
    // x1 rolls: the insertion candidate of this diagonal is the deletion candidate of the next.
    let x1 = prev[0];
    for (let j = 0, k = -d; j <= d; j++, k += 2) {
      const x2 = prev[j + 1];
      const xa = x1;
      x1 = x2;
      // Optimistic step: both candidates valid, the deletion's x when both reach one point
      // (Math.max returns its first argument on a tie).
      let x = Math.max(xa + 1, x2);
      let y = x - k;
      if (xa < 0 || x2 < 0 || x > n || y > m) {
        // Slow path: a candidate is missing, or the step would move past a text's end.
        const canRemove = xa >= 0 && xa < n;
        const canAdd = x2 >= 0 && (x2 - (k + 1)) < m;
        if (!canRemove && !canAdd) {
          cur[j + 1] = -1;
          continue;
        }
        if (canRemove && (!canAdd || xa >= x2 - 1)) x = xa + 1;
        else x = x2;
        y = x - k;
      }
      while (AA[x] === BB[y]) {
        x++;
        y++;
      }
      cur[j + 1] = x;
      if (x >= n && y >= m) {
        D = d;
        break;
      }
    }
  }
  if (D < 0) throw new Error('myers: the search ended without reaching both ends');

  // Backtrack from (n, m) at distance D, re-deriving each step from the stored rows.
  const ops = [];
  let x = n;
  let y = m;
  let d = D;
  while (d > 0) {
    const k = x - y;
    const j = (k + d) >> 1;
    const prev = rows[d - 1];
    const x1 = prev[j];
    const x2 = prev[j + 1];
    const canRemove = x1 >= 0 && x1 < n;
    const canAdd = x2 >= 0 && (x2 - (k + 1)) < m;
    let xPrime;
    let kind;
    if (canRemove && (!canAdd || x1 >= x2 - 1)) {
      kind = DEL;
      xPrime = x1 + 1;
    } else {
      kind = INS;
      xPrime = x2;
    }
    const yPrime = xPrime - k;
    const snake = x - xPrime;
    if (snake > 0) ops.push([KEEP, snake]);
    ops.push([kind, 1]);
    if (kind === DEL) {
      x = x1;
      y = yPrime;
    } else {
      x = x2;
      y = yPrime - 1;
    }
    d--;
  }
  if (x > 0) ops.push([KEEP, x]);
  ops.reverse();
  const runs = [];
  for (const [kind, count] of ops) {
    const last = runs[runs.length - 1];
    if (last && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  }
  return runs;
}
