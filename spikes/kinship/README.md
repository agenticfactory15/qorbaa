# Spike A: kinship computation

Experiment code for `docs/architecture/VALIDATION-PLAN.md` Spike A. Results: `docs/architecture/spikes/SPIKE-A-RESULTS.md`.
Synthetic data only (`tools/synth-tree`). Never import this folder from `apps/`, `services/` or `packages/`.

```bash
pnpm install
bash spikes/kinship/db.sh start            # throwaway PostgreSQL 16 on port 54329 (data in spikes/kinship/pgdata, git-ignored)
cd spikes/kinship
node bench.mjs 10000 1000                  # A4–A9 at 10k (writes results/bench-10000.json)
node bench.mjs 100000 1000                 # same at 100k
node invalidation.mjs 10000 10000          # A3: no stale permissions
bash db.sh stop
```
