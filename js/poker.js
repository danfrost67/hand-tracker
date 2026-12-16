// Poker domain helpers: hand grid, positions, blinds.

export const RANKS = 'AKQJT98765432'.split('');

// 13x13 grid: pairs on the diagonal, suited above it, offsuit below.
export function gridHand(r, c) {
  if (r === c) return RANKS[r] + RANKS[c];
  const hi = RANKS[Math.min(r, c)], lo = RANKS[Math.max(r, c)];
  return hi + lo + (c > r ? 's' : 'o');
}

// Positions in preflop action order (which is also clockwise seat order).
const POSITIONS = {
  2: ['BTN', 'BB'],
  3: ['BTN', 'SB', 'BB'],
  4: ['UTG', 'BTN', 'SB', 'BB'],
  5: ['UTG', 'CO', 'BTN', 'SB', 'BB'],
  6: ['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
  7: ['UTG', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
  8: ['UTG', 'UTG1', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
  9: ['UTG', 'UTG1', 'UTG2', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
};

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 9;

export const positionsFor = n => POSITIONS[n];

// The button moves one seat clockwise each hand, so your position moves one
// step back in action order: UTG -> BB -> SB -> BTN -> CO -> ...
export function nextPosition(pos, n) {
  const list = POSITIONS[n];
  const i = Math.max(list.indexOf(pos), 0);
  return list[(i - 1 + n) % n];
}

// When the table size changes, keep the same distance from the big blind.
export function remapPosition(pos, from, to) {
  const a = POSITIONS[from], b = POSITIONS[to];
  if (['BTN', 'SB', 'BB'].includes(pos) && b.includes(pos)) return pos;
  const i = a.indexOf(pos);
  if (i < 0) return b[0];
  const fromEnd = from - 1 - i;
  return b[Math.max(to - 1 - fromEnd, 0)];
}

// Heads-up, the button posts the small blind.
export function blindPosted(pos, n, sb, bb) {
  if (pos === 'BB') return bb;
  if (pos === 'SB' || (n === 2 && pos === 'BTN')) return sb;
  return 0;
}

// What a preflop fold costs. Antes are treated as a big-blind ante.
export function foldCost(pos, n, sb, bb, ante) {
  return blindPosted(pos, n, sb, bb) + (pos === 'BB' ? ante : 0);
}

export const STREETS = { pre: 'Preflop', flop: 'Flop', turn: 'Turn', river: 'River', showdown: 'Showdown' };

// "Nice" round amounts between lo and hi: 1, 1.2, 1.5, 2, 2.5 ... 10, 12, 15, 20, 25 ...
const NICE = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 7.5, 8];
export function niceLadder(lo, hi) {
  lo = Math.max(lo, 0.01);
  const out = [];
  for (let e = Math.floor(Math.log10(lo)); ; e++) {
    for (const m of NICE) {
      const v = +(m * 10 ** e).toFixed(2);
      if (v > hi) return out;
      if (v >= lo) out.push(v);
    }
  }
}
