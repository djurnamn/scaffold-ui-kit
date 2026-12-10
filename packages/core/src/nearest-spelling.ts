/**
 * The number of single-character edits, an insertion, a deletion, a
 * substitution or a swap of two neighbors, that turn one word into another,
 * ignoring case.
 *
 * @param from - The word as written.
 * @param to - The word it is compared with.
 * @returns The edit distance.
 */
function editDistance(from: string, to: string): number {
  const a = from.toLowerCase();
  const b = to.toLowerCase();
  const distances: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) =>
      i === 0 ? j : j === 0 ? i : 0,
    ),
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let distance = Math.min(
        distances[i - 1]![j]! + 1,
        distances[i]![j - 1]! + 1,
        distances[i - 1]![j - 1]! + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        distance = Math.min(distance, distances[i - 2]![j - 2]! + 1);
      }
      distances[i]![j] = distance;
    }
  }
  return distances[a.length]![b.length]!;
}

/**
 * The valid spelling a written word most likely meant: the closest of the
 * candidates, when it is within a third of its length in edits (at least
 * one), ignoring case. A tie goes to the candidate listed first.
 *
 * @param written - The word as written, such as an unknown key.
 * @param candidates - The valid spellings.
 * @returns The nearest candidate, or `undefined` when none is close enough.
 * @example
 * ```ts
 * nearestSpelling("nmae", ["name", "targets"]); // "name"
 * nearestSpelling("stylesheet", ["name", "targets"]); // undefined
 * ```
 */
export function nearestSpelling(
  written: string,
  candidates: readonly string[],
): string | undefined {
  let nearest: string | undefined;
  let nearestDistance = Infinity;
  for (const candidate of candidates) {
    const distance = editDistance(written, candidate);
    const limit = Math.max(1, Math.floor(candidate.length / 3));
    if (distance <= limit && distance < nearestDistance) {
      nearest = candidate;
      nearestDistance = distance;
    }
  }
  return nearest;
}
