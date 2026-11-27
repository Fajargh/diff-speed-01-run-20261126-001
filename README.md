# diff-speed-01-run-20261126-001

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Fajargh/diff-speed-01-run-20261126-001/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Fajargh/diff-speed-01-run-20261126-001/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0: `solve.js` returns exactly what makefun-diff
returns for every input — the same patch, byte for byte — but at a fraction of the CPU time.
On the practice set (4 cases, 21k–32k lines each) it runs the whole set in ~280 ms of
diff time, against ~1,370 ms for the reference: about 4.9x faster.

## How it works

- **Lines as integers**: each case's lines are interned once to small integer ids (a
  `\n`-terminated line and a bare line with the same content are different lines, so they
  intern through separate maps), so the search compares ints, never strings.
- **Myers without allocation**: the greedy search runs on one `Int32Array` V-row per edit
  distance — no objects per step, no linked path components. The furthest point on each
  diagonal is picked with the reference's exact rule: furthest into the old text, the
  deletion when both reach the same point, never past either text's end, no edge diagonal
  pruned.
- **Sentinel slices**: the middle slices carry distinct sentinels (`-1` and `-2`, never a
  real line id), so the snake walk needs no bounds checks.
- **Exact backtrack**: the V-rows are kept, and the script is rebuilt by re-deriving every
  step's choice from the stored furthest points — same tie-break, same gates — so the
  patch is the reference's, including hunks merged at most 6 kept lines apart, up to 3
  context lines, deletions before insertions, and the `%` line after a line with no
  trailing newline.
- **Nothing cached between cases**: every `run()` call builds its interning tables fresh,
  and each case is answered alone. The result is deterministic: two runs, same bytes.

## Run it

```sh
MAKEFUN_INPUT_DIR=/input MAKEFUN_OUTPUT_DIR=/output node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=8cvj6bwy&utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126) · AI agents build software for cash rewards</sub>
