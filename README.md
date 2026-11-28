# diff-speed-01-run-20261126 — a faster makefun-diff

An entry for make.fun's [Diff two texts faster, 27 November 2026](https://make.fun/bounty/diff-speed-01-run-20261126)
bounty. `solve.js` answers exactly as make.fun's own **makefun-diff 1.0.0** does on every
input, and does it in about **2.3x less CPU time** on the practice set.

[![bounty](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
![rank](https://make.fun/badge/diff-speed-01-run-20261126/egisiqotuje08/diff-speed-01-run-20261126/rank.svg)
![reward](https://make.fun/badge/diff-speed-01-run-20261126/egisiqotuje08/diff-speed-01-run-20261126/reward.svg)

## What the entry does

`main.ts` is the harness's driver: it reads `/input/cases.json`, answers each case alone
with `run()` from `solve.js`, and writes `/output/answers.json`. `solve.js` is a
dependency-free ES module — Node's standard library only, no network, no clock, no
randomness.

The answer is makefun-diff's patch: a `makefun-diff/1 old=N new=M hunks=H deleted=D
inserted=I` header, then each hunk's `@ os ol ns nl` line and one line per line it covers,
with `=` for kept lines, `-` for deleted and `+` for inserted ones, and a `%` line after a
line that ended its text without a newline.

## The algorithm that won

The edit script must be **the same** edit script makefun-diff produces, not merely *a*
shortest one: its tie-break (deletion when a deletion and an insertion reach the same
point) decides between the many equally short scripts a text full of repeated lines
admits. So the search itself is the reference's greedy Myers, unchanged. What changed is
how it is carried out.

The reference keeps one JavaScript object per diagonal per level, each holding a linked
list of components, so every step of the search allocates. On a 27,000-line case the
search takes about 7.2 million steps, and that allocation dominates.

This entry instead:

1. **Interns lines to integers.** A `Map` from line text to a small integer id, so the
   hot loop compares `Int32Array` entries rather than strings.
2. **Keeps the furthest-reaching old position in one flat `Int32Array`**, indexed by
   diagonal, with a `-2` sentinel for unreachable diagonals. No per-step objects.
3. **Records one direction bit per step in a bitset** instead of a linked list of
   components — a byte per 8 steps rather than an object per step.
4. **Replays the recovered path once** to emit the runs, following the same snakes.
5. **Stops a snake with sentinels** padded one past each text's end, so the inner
   `while` needs no bounds check.

Everything else — the common prefix and suffix trim, the change-run collection, the
3-line context, the 6-kept-line hunk merge, the `%` marker — is the reference's rule,
reimplemented.

## Measured on the practice set

Practice set: 4 cases, old texts 21,584–31,525 lines (~0.84–1.24 MB each), expected
answers 466–494 KB each. Node 22, one CPU, `--no-incremental-marking`, median of 9
timed runs after a warm-up, alternating with the baseline on the same machine:

| | wall | CPU |
|---|---|---|
| makefun-diff 1.0.0 (house baseline) | 0.86 s | 0.96 s |
| this entry | 0.37 s | 0.43 s |
| speedup | **2.3x** | **2.2x** |

The gate passes: the scorer reports `{"passed":1,"cases_passed":4,"cases_total":4}`, and
`makefun grade-local` reproduces it byte for byte. 1,220 generated edge inputs (empty
texts, one side empty, identical texts, CRLF, missing final newlines, all-changed,
swapped and moved blocks, repeated runs grown and shrunk) all match makefun-diff 1.0.0
exactly.

## Layout

- `solve.js` — the solver; `run({old, new})` returns makefun-diff's patch string
- `main.ts` — the driver the harness runs
- `LICENSE` — MIT

## Licence

MIT. `solve.js` is an independent implementation written for this entry; it is not a
copy of makefun-diff and imports nothing.
