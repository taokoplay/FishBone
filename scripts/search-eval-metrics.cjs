'use strict'

const PROVENANCES = ['user', 'document-question', 'scenario']
const discount = (rank) => 1 / Math.log2(rank + 1)

/** Binary document relevance. Duplicate hits still occupy their original ranks. */
function scoreRanking(paths, expected) {
  const relevant = new Set(expected.map((entry) => entry.path))
  const credited = new Set()
  let firstRelevantRank = null
  let hitsAt5 = 0
  let dcg = 0
  let ideal = 0
  for (let rank = 1; rank <= Math.min(10, relevant.size); rank++) ideal += discount(rank)
  for (const [index, path] of paths.entries()) {
    if (!relevant.has(path) || credited.has(path)) continue
    credited.add(path)
    const rank = index + 1
    if (firstRelevantRank === null) firstRelevantRank = rank
    if (rank <= 5) hitsAt5++
    if (rank <= 10) dcg += discount(rank)
  }
  const reciprocal = firstRelevantRank !== null && firstRelevantRank <= 10 ? 1 / firstRelevantRank : 0
  return {
    expectedDocumentCount: relevant.size, firstRelevantRank,
    recallAt5: relevant.size ? hitsAt5 / relevant.size : null,
    reciprocalRankAt10: relevant.size ? reciprocal : null,
    ndcgAt10: ideal ? dcg / ideal : null,
  }
}

/** Macro-average one score per question. Pool only timed calls for nearest-rank latency percentiles. */
function summarize(rows) {
  const samples = rows.flatMap((row) => row.latencyMs).sort((a, b) => a - b)
  const percentile = (p) => samples.length ? samples[Math.ceil(p * samples.length) - 1] : null
  function mean(key) {
    const scores = rows.map((row) => row[key]).filter((value) => value !== null)
    return scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null
  }
  return {
    questionCount: rows.length, latencySamples: samples.length,
    recallAt5: mean('recallAt5'), mrrAt10: mean('reciprocalRankAt10'), ndcgAt10: mean('ndcgAt10'),
    p50Ms: percentile(0.5), p95Ms: percentile(0.95),
  }
}

function summarizeSet(rows) {
  return {
    metrics: summarize(rows),
    byProvenance: Object.fromEntries(PROVENANCES.map((name) => [name, summarize(rows.filter((q) => q.provenance === name))])),
  }
}

function selfTest() {
  const assert = require('node:assert/strict')
  const expected = [{ path: 'a', section: 'A1' }, { path: 'a', section: 'A2' }, { path: 'b', section: 'B' }]
  const multi = scoreRanking(['x', 'a', 'a', 'x', 'x', 'x', 'b'], expected)
  assert.equal(multi.expectedDocumentCount, 2)
  assert.equal(multi.firstRelevantRank, 2)
  assert.equal(multi.recallAt5, 1 / 2)
  assert.equal(multi.reciprocalRankAt10, 1 / 2)
  // Relevant ranks 2 and 7. Ideal ranks 1 and 2. The second 'a' earns no gain.
  const ideal = 1 + 1 / Math.log2(3)
  assert.ok(Math.abs(multi.ndcgAt10 - (1 / Math.log2(3) + 1 / 3) / ideal) < 1e-12)
  const miss = scoreRanking([], expected)
  assert.deepEqual([miss.firstRelevantRank, miss.recallAt5, miss.reciprocalRankAt10, miss.ndcgAt10], [null, 0, 0, 0])
  const late = scoreRanking([...Array(10).fill('x'), 'b'], expected)
  assert.deepEqual([late.firstRelevantRank, late.recallAt5, late.reciprocalRankAt10, late.ndcgAt10], [11, 0, 0, 0])
  const { metrics, byProvenance } = summarizeSet([
    { ...multi, provenance: 'document-question', latencyMs: [4, 1] },
    { ...miss, provenance: 'scenario', latencyMs: [3, 2] },
  ])
  assert.deepEqual(metrics, { questionCount: 2, latencySamples: 4, recallAt5: 0.25, mrrAt10: 0.25, ndcgAt10: multi.ndcgAt10 / 2, p50Ms: 2, p95Ms: 4 })
  assert.deepEqual(byProvenance.user, { questionCount: 0, latencySamples: 0, recallAt5: null, mrrAt10: null, ndcgAt10: null, p50Ms: null, p95Ms: null })
  assert.equal(scoreRanking([], []).recallAt5, null)
}

module.exports = { PROVENANCES, scoreRanking, summarize, summarizeSet, selfTest }
