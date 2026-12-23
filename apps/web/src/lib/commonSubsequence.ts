/** Longest common subsequence of two lists, for the merges and alignments
 * that compare one copy of a draft with another. */

/** Beyond this many edits the diff stops and treats the middle as one change. */
const MAX_EDIT_DISTANCE = 1500;

/**
 * Matched index pairs of a longest common subsequence (Myers O(ND)), after
 * trimming the shared prefix and suffix. Falls back to "everything between
 * the prefix and suffix changed" past MAX_EDIT_DISTANCE.
 */
export function commonSubsequence<T>(
  a: T[],
  b: T[],
  equal: (x: T, y: T) => boolean,
  maxEdits = MAX_EDIT_DISTANCE,
): Array<[number, number]> {
  let start = 0;
  while (start < a.length && start < b.length && equal(a[start], b[start])) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && equal(a[endA - 1], b[endB - 1])) {
    endA -= 1;
    endB -= 1;
  }
  const pairs: Array<[number, number]> = [];
  for (let index = 0; index < start; index += 1) pairs.push([index, index]);
  pairs.push(...myersMiddle({ a, b, a0: start, b0: start, n: endA - start, m: endB - start, equal, maxEdits }));
  for (let offset = 0; endA + offset < a.length; offset += 1) pairs.push([endA + offset, endB + offset]);
  return pairs;
}

type MyersRun<T> = {
  a: T[];
  b: T[];
  a0: number;
  b0: number;
  n: number;
  m: number;
  equal: (x: T, y: T) => boolean;
  maxEdits: number;
};

/** Whether the path onto diagonal k comes down from k+1 (else right from k-1). */
function comesDown(furthest: (k: number) => number, k: number, d: number): boolean {
  return k === -d || (k !== d && furthest(k - 1) < furthest(k + 1));
}

/** Follows matching items diagonally from (x, x-k). */
function slide<T>(run: MyersRun<T>, x: number, k: number): number {
  let end = x;
  while (end < run.n && end - k < run.m && run.equal(run.a[run.a0 + end], run.b[run.b0 + end - k])) end += 1;
  return end;
}

/** Forward pass: per edit count d, the furthest x reached on each diagonal
 * before step d. Null when the edit distance passes the cap. */
function myersTrace<T>(run: MyersRun<T>): Int32Array[] | null {
  const max = Math.min(run.n + run.m, run.maxEdits);
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  const furthest = (k: number) => v[offset + k];
  for (let d = 0; d <= max; d += 1) {
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      const x = slide(run, comesDown(furthest, k, d) ? furthest(k + 1) : furthest(k - 1) + 1, k);
      v[offset + k] = x;
      if (x >= run.n && x - k >= run.m) return trace;
    }
  }
  return null;
}

/** Walks the trace back from (n, m); each step's diagonal run is a match. */
function myersMatches<T>(run: MyersRun<T>, trace: Int32Array[]): Array<[number, number]> {
  const pairs: Array<[number, number]> = [];
  let x = run.n;
  let y = run.m;
  for (let d = trace.length - 1; d >= 0; d -= 1) {
    const step = trace[d];
    const furthest = (k: number) => step[k + d + 1];
    const k = x - y;
    const prevK = comesDown(furthest, k, d) ? k + 1 : k - 1;
    const prevX = d === 0 ? 0 : furthest(prevK);
    const prevY = d === 0 ? 0 : prevX - prevK;
    for (; x > prevX && y > prevY; x -= 1, y -= 1) pairs.push([run.a0 + x - 1, run.b0 + y - 1]);
    x = prevX;
    y = prevY;
  }
  return pairs.reverse();
}

function myersMiddle<T>(run: MyersRun<T>): Array<[number, number]> {
  const trace = myersTrace(run);
  return trace ? myersMatches(run, trace) : [];
}

/** Matched index pairs of a longest common subsequence by Myers' O(ND)
 * algorithm alone, without the prefix and suffix trim (for tests). */
export function myersCommonSubsequence<T>(
  a: T[],
  b: T[],
  equal: (x: T, y: T) => boolean,
  maxEdits = MAX_EDIT_DISTANCE,
): Array<[number, number]> {
  return myersMiddle({ a, b, a0: 0, b0: 0, n: a.length, m: b.length, equal, maxEdits });
}
