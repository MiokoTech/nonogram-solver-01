// Nonogram solver: line DP + propagation + probing + depth-first search.
//
// Approach (written from scratch for this bounty): each line is solved exactly
// with a forward/backward dynamic program over its block clues, which fixes
// every cell all valid placements agree on. Lines are propagated to a fixed
// point with dirty-line tracking. When propagation stalls, probing tries each
// unknown cell of the most constrained lines both ways and keeps whatever both
// trials agree on (or rules a value out when its trial contradicts). If that
// still stalls, depth-first search branches on the first unknown cell of the
// line with the fewest unknowns, probing at every node. All budgets are
// counted in line solves, never wall-clock time, so two runs write the same
// bytes. Every puzzle always gets an answer file in the stated format, even
// when the search budget runs out (unknowns written as '.').
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// Reusable scratch for the line solver, sized for the largest line (70) and
// the most blocks a line can hold (70). Reused across calls to avoid churn.
const S = {
  emptyBefore: new Int32Array(72),
  filledBefore: new Int32Array(72),
  fwd: new Uint8Array(71 * 71),
  bwd: new Uint8Array(71 * 72),
  canEmpty: new Uint8Array(70),
  fillMark: new Int32Array(71),
};

/**
 * Solve one line exactly. `line` holds UNKNOWN/FILLED/EMPTY cells, `clue` its
 * block lengths. Writes every cell all valid placements agree on into `out`
 * and returns true, or false when no placement fits the known cells.
 */
function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  const W1 = L + 1;
  const W2 = L + 2;
  const eb = S.emptyBefore;
  const fb = S.filledBefore;
  const fwd = S.fwd;
  const bwd = S.bwd;
  for (let i = 0; i < L; i++) {
    eb[i + 1] = eb[i] + (line[i] === EMPTY ? 1 : 0);
    fb[i + 1] = fb[i] + (line[i] === FILLED ? 1 : 0);
  }
  // fwd[j * W1 + i]: the first j blocks fit inside [0, i).
  for (let i = 0; i <= L; i++) fwd[i] = fb[i] === 0 ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    fwd[base] = 0; // no block fits in an empty prefix
    for (let i = 1; i <= L; i++) {
      let ok = 0;
      if (fwd[base + i - 1] === 1 && line[i - 1] !== FILLED) ok = 1;
      else {
        const s = i - len;
        if (s >= 0 && eb[i] - eb[s] === 0) {
          if (j === 1) ok = fwd[s] === 1 ? 1 : 0;
          else if (s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1) ok = 1;
        }
      }
      fwd[base + i] = ok;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;
  // bwd[j * W2 + i]: blocks j..k-1 fit inside [i, L).
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = fb[L] - fb[i] === 0 ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    bwd[base + L] = 0; // no block fits in an empty suffix
    for (let i = L - 1; i >= 0; i--) {
      let ok = 0;
      if (line[i] !== FILLED && bwd[base + i + 1] === 1) ok = 1;
      else {
        const e = i + len;
        if (e <= L && eb[e] - eb[i] === 0) {
          if (j === k - 1) ok = bwd[k * W2 + e] === 1 ? 1 : 0;
          else if (e < L && line[e] !== FILLED && bwd[next + e + 1] === 1) ok = 1;
        }
      }
      bwd[base + i] = ok;
    }
  }
  // A cell can be empty when some split puts j blocks before it and the rest
  // after it; it can be filled when some block placement covers it.
  const canEmpty = S.canEmpty;
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) {
      canEmpty[c] = 0;
      continue;
    }
    let ce = 0;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
        ce = 1;
        break;
      }
    }
    canEmpty[c] = ce;
  }
  const fillMark = S.fillMark;
  for (let i = 0; i <= L; i++) fillMark[i] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (eb[s + len] - eb[s] !== 0) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right =
        j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const f = run > 0;
    const e = canEmpty[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

/** Whether a fully set grid satisfies every clue. */
function verify(p, grid) {
  const { width: W, height: H, rows, cols } = p;
  const lineClue = (cells) => {
    const out = [];
    let n = 0;
    for (const c of cells) {
      if (c === FILLED) n++;
      else if (n > 0) {
        out.push(n);
        n = 0;
      }
    }
    if (n > 0) out.push(n);
    return out;
  };
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < H; y++) if (!same(lineClue(grid.subarray(y * W, (y + 1) * W)), rows[y])) return false;
  for (let x = 0; x < W; x++) {
    const col = [];
    for (let y = 0; y < H; y++) col.push(grid[y * W + x]);
    if (!same(lineClue(col), cols[x])) return false;
  }
  return true;
}

// A work context: the line-solve budget (counted, never timed) and reusable
// line buffers. One context per puzzle.
function makeCtx(budget) {
  return { budget, work: 0, rowBuf: null, rowOut: null, colBuf: null, colOut: null, rowAll: null, colAll: null, dr: null, dc: null };
}

/**
 * Line solving to a fixed point on `grid` (changed in place). Dirty rows and
 * columns are the only ones re-solved; pass null for both to solve all lines.
 * Returns 'solved' | 'stuck' | 'contradiction' | 'over' (budget spent).
 */
function propagate(p, grid, ctx, dirtyRows, dirtyCols) {
  const { width: W, height: H, rows, cols } = p;
  if (!ctx.rowBuf) {
    ctx.rowBuf = new Int8Array(W);
    ctx.rowOut = new Int8Array(W);
    ctx.colBuf = new Int8Array(H);
    ctx.colOut = new Int8Array(H);
    ctx.rowAll = new Uint8Array(H).fill(1);
    ctx.colAll = new Uint8Array(W).fill(1);
    ctx.dr = new Uint8Array(H);
    ctx.dc = new Uint8Array(W);
  }
  const rowDirty = dirtyRows ?? ctx.rowAll;
  const colDirty = dirtyCols ?? ctx.colAll;
  // The shared all-ones arrays are only used when this call owns the dirty
  // state; a caller passing its own arrays keeps them untouched.
  if (!dirtyRows) ctx.rowAll.fill(1);
  if (!dirtyCols) ctx.colAll.fill(1);
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        ctx.rowBuf[x] = grid[y * W + x];
        if (ctx.rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++ctx.work > ctx.budget) return 'over';
      if (!solveLine(ctx.rowBuf, rows[y], ctx.rowOut)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (ctx.rowOut[x] !== ctx.rowBuf[x]) {
          grid[y * W + x] = ctx.rowOut[x];
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        ctx.colBuf[y] = grid[y * W + x];
        if (ctx.colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++ctx.work > ctx.budget) return 'over';
      if (!solveLine(ctx.colBuf, cols[x], ctx.colOut)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (ctx.colOut[y] !== ctx.colBuf[y]) {
          grid[y * W + x] = ctx.colOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verify(p, grid) ? 'solved' : 'contradiction';
}

/** Propagation on a copy with one cell set: the copy and its status. */
function trial(p, grid, cell, value, ctx) {
  const g = grid.slice();
  g[cell] = value;
  const { width: W } = p;
  const dr = ctx.dr;
  const dc = ctx.dc;
  dr.fill(0);
  dc.fill(0);
  dr[(cell / W) | 0] = 1;
  dc[cell % W] = 1;
  const status = propagate(p, g, ctx, dr, dc);
  return { grid: g, status };
}

/**
 * Probing on `grid` (changed in place): propagate, then try every unknown
 * cell both ways; a value whose trial contradicts is ruled out, and cells
 * both trials agree on are set. Repeats until a full pass moves nothing.
 * The agree scan only visits cells that were unknown when the pass began.
 */
function probe(p, grid, ctx) {
  let st = propagate(p, grid, ctx);
  if (st !== 'stuck') return st;
  for (;;) {
    const unknowns = [];
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) unknowns.push(i);
    if (unknowns.length === 0) return 'stuck';
    let moved = false;
    for (const cell of unknowns) {
      if (grid[cell] !== UNKNOWN) continue;
      if (ctx.work >= ctx.budget) return 'over';
      const a = trial(p, grid, cell, FILLED, ctx);
      if (a.status === 'solved') {
        grid.set(a.grid);
        return 'solved';
      }
      if (a.status === 'over') return 'over';
      const b = trial(p, grid, cell, EMPTY, ctx);
      if (b.status === 'over') return 'over';
      if (b.status === 'solved' && a.status === 'contradiction') {
        grid.set(b.grid);
        return 'solved';
      }
      if (a.status === 'contradiction' && b.status === 'contradiction') return 'contradiction';
      let changed = false;
      if (a.status === 'contradiction') {
        grid.set(b.grid);
        changed = true;
      } else if (b.status === 'contradiction') {
        grid.set(a.grid);
        changed = true;
      } else {
        for (const i of unknowns) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i];
            changed = true;
          }
        }
        if (changed) {
          const r = propagate(p, grid, ctx);
          if (r !== 'stuck') return r;
        }
      }
      if (changed) moved = true;
    }
    if (!moved) return 'stuck';
  }
}

/** The first unknown cell of the line with the fewest unknown cells. */
function branchCell(p, grid) {
  const { width: W, height: H } = p;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

/**
 * Depth-first search: settle the grid (probing when asked), then branch on
 * one cell. `grid` holds the solution on 'solved'. Depth is capped so a
 * pathological puzzle cannot grow the call stack without bound.
 */
function search(p, grid, ctx, useProbe, depth) {
  const st = useProbe ? probe(p, grid, ctx) : propagate(p, grid, ctx);
  if (st !== 'stuck') return st;
  if (depth > 400) return 'over';
  const cell = branchCell(p, grid);
  if (cell < 0) return verify(p, grid) ? 'solved' : 'contradiction';
  for (const v of [FILLED, EMPTY]) {
    const g = grid.slice();
    g[cell] = v;
    const r = search(p, g, ctx, useProbe, depth + 1);
    if (r === 'solved') {
      grid.set(g);
      return 'solved';
    }
    if (r === 'over') return 'over';
  }
  return 'contradiction';
}

/** Read a puzzle.txt: "W H", then H row clues, then W column clues; "0" is empty. */
function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

/** A puzzle's line-solve budget, by size: small ones are cheap, large ones get more. */
function budgetFor(p) {
  const cells = p.width * p.height;
  if (cells < 1000) return 30000;
  if (cells < 2500) return 150000;
  return 40000;
}

function gridText(p, grid) {
  const { width: W, height: H } = p;
  const rows = [];
  for (let y = 0; y < H; y++) {
    let s = '';
    for (let x = 0; x < W; x++) s += grid[y * W + x] === FILLED ? '#' : '.';
    rows.push(s);
  }
  return rows.join('\n') + '\n';
}


// --- Driver: solve every puzzle in the input directory, in id order, and
// write each answer file. A puzzle that runs out of budget still gets its
// (format-valid) partial grid, so every instance is always answered.
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const p = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const grid = new Int8Array(p.width * p.height);
  const ctx = makeCtx(budgetFor(p));
  search(p, grid, ctx, true, 0);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(p, grid));
}
