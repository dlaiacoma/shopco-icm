# Where we left off (2026-12-21)

**Goal:** keep testing whether the ICM approach holds up, by benchmarking it against RAG on an enterprise-style architecture that includes caching.

## Next steps

1. **Get a clean baseline.** Restart with `start-all.ps1`, run Benchmark with "Ask 3 times" (test set v2), and confirm the loop fix (CR-0009) live. If it holds, commit everything: CR-0008, CR-0009 and the Benchmark tab aren't in git yet.
2. **Make ICM leaner.** Move customer details to the end of the prompt so the rest can be cached, shrink the router prompt, and send the routing table only to the router. Rerun and compare.
3. **Design the enterprise version of both systems.** Prompt caching, a shared session store, several users at once, monitoring, and a hosted model. Give both systems the same treatment so the comparison stays fair.
4. **Upgrade the benchmark.** Add cached and uncached tokens, real cost, slowest-case times, and load with many users. Add more questions, plus human or AI-judge grading for wording.
5. **Test the hybrid and write it up.** A cheap router, RAG for policy questions, and ICM stages for account changes. Compare all three and update the case study.

## Results so far (first run, test set v1, one pass, before the loop fix)

| | ICM | RAG |
|---|---|---|
| Solved | 7 of 10 | 6 of 10 (5 with stricter refund grading) |
| Median time per question | 12.0 s | 8.7 s |
| Input tokens per question | 26,561 | 7,534 |
| Input tokens, without the two looping questions | 17,774 | 7,467 |

Don't compare these with later runs: the test set is now v2.

## Before running on Claude

- Check `rag/session.py`: it sends `temperature`, which newer Claude models may reject.
- Both agents default to an older Claude model (`claude-sonnet-5-5`). Set `ANTHROPIC_MODEL` to the one you want to test.
