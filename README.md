# Nonogram Solver — make.fun entry

Solves the `nonogram-solver-01-run-20261202` bounty: given 10 nonogram
puzzles (row + column block clues), write a filled/empty grid for each that
satisfies every clue.

## How it works

`main.ts` is a single self-contained program (Node 22, built-ins only, no
dependencies). It reads each puzzle from `$MAKEFUN_INPUT_DIR/<id>/puzzle.txt`
and writes `$MAKEFUN_OUTPUT_DIR/<id>/solution.txt` (`#` filled, `.` empty,
one line per row).

The solver, per puzzle:

1. **Exact line solving.** Each row and column is solved with a
   forward/backward dynamic program over its block clues, fixing every cell
   all valid placements agree on. Lines are propagated to a fixed point with
   dirty-line tracking, so only lines a change touches are re-solved.
2. **Probing.** When propagation stalls, every unknown cell is tried both
   ways (filled and empty) on a copy. A value whose trial contradicts is
   ruled out; cells both trials agree on are set. Passes repeat until one
   moves nothing.
3. **Depth-first search.** If probing stalls, it branches on the first
   unknown cell of the line with the fewest unknowns, probing at every node.

All budgets are counted in line solves, never wall-clock time, so two runs
write byte-identical outputs. Every puzzle always gets a format-valid answer
file, even when its search budget runs out (unknowns written as `.`).

## Results

On the kit's practice set (10 puzzles, 22×17 up to 65×69):

| | score | solved |
| --- | --- | --- |
| House baseline (line-guess 1.0.0) | 200,000 | 2/10 |
| This solver | **600,000** | **6/10** |

The six solved are the two 15–25, two 20–30 and two 40–50 puzzles
(i001–i006). The four 60–70 puzzles (i007–i010) are planted random grids
where exact line solving fixes almost nothing (2 of 4,026 cells on i007),
so probing and search cannot finish them inside any reasonable budget —
the kit's own reference probe-and-search also fails them (3,000,000 line
solves, unsolved). They are answered with a valid-format grid and score 0
rather than risking the 60-second wall on a lost cause.

Runtime on the practice set: ~6 s on this machine (limit is 60 s for the
whole set), so there is ample margin for a slower grading sandbox.

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Score it with the kit's scorer:

```sh
MAKEFUN_OUTPUT_DIR=out MAKEFUN_REFERENCE_DIR=practice/reference \
  MAKEFUN_SCORES_DIR=scores node program/scorer/score.ts
```

## Files

- `main.ts` — the whole solver (single file, no imports beyond `node:fs` /
  `node:path`).
- `package.json` — metadata only; there are no dependencies to install.
- `LICENSE` — MIT.
