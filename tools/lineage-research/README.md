# Saudi lineage research CLI (internal)

Implements the historical research layer of `data/lineage-research/CODEX_SPEC.md`.
No HTTP endpoint, production connection, person import or catalog synchronization.
**Status: research infrastructure with initial transcriptions; corpus exhaustion is not complete.**

Run from the repository root (Node >=22, pnpm install):

```sh
pnpm lineage:source-audit --state /private/state.json --input /private/source-decisions.json --write
pnpm lineage:ingest --state /private/state.json --source S01 --input /private/entries.jsonl --resume
# Preview above; checkpoint actual writes explicitly:
pnpm lineage:ingest --state /private/state.json --source S01 --input /private/entries.jsonl --resume --write
pnpm lineage:validate --state /private/state.json
pnpm lineage:report --state /private/state.json
pnpm lineage:export --state /private/state.json --output /private/export --write
LINEAGE_TEST_DATABASE_URL=postgres://qurba:qurba@127.0.0.1:54329/qurba_test \
  node tools/lineage-research/cli.mjs import --state /private/state.json
# Add --commit only for the local test import; default executes/validates/rolls back.
```

`extract` accepts the same JSONL as `ingest`. The prose parser deliberately handles
only explicit `أسرة NAME في LOCALITY من TRIBE` lines; everything else goes to
manual review. It is **not** a general book/OCR parser. The useful production path
at this stage is structured, checked transcription. No automatic family typing
from آل, a nisba, or a branch name.

One JSON object per source entry, e.g. **synthetic only**:

```json
{"edition":"synthetic-1","volume":"1","printed_page":"1","entry_heading":"أسرة تركيبية","locator":"synthetic:p1","entry":{"name_ar":"أسرة تركيبية","qualifier":"بلدة وهمية","kind":"family","scope_country":"SA","tribe":"بني تميم","classification_basis":"explicit synthetic family entry","summary_ar":"مثال تركيبي لا يصف أسرة حقيقية.","lineage_chain":[{"name_ar":"فرع وهمي","kind":"branch"}]}}
```

Optional: aliases, historical_origin/place_qualifier, disputed, stance,
predicate (alliance stays alliance). A source unit may cite a digital page instead
of a printed page. Unknown edition/volume must be stated as unknown, never inferred
from a mirror's URL or transferred from another edition. S06 is context-only.

Source decisions are a JSON array with `source_id`, `rights`, `reason`, optionally
`permission_locator` and `processing_basis`. `rights=permitted` needs documented
permission. `processing_basis=factual_research` accepts only original structured
facts, **does not establish a copyright licence**, forbids source prose/excerpts,
and still requires a recorded review before any factual claim is approved. This reflects the
owner's later instruction to proceed with factual research. Raw copyrighted
books and real research inputs stay outside Git; only synthetic fixtures here.

Each written unit is atomic: input hash + edition + volume + locator + engine
version identifies a checkpoint. Repeated data skips; changed input makes a new
source-unit version and preserves old assertions. Same-name entities are match
candidates only; source/locality keys do not merge. Competing reported objects
create explicit conflict candidates. All machine extractions remain internal and
unapproved. Profile paragraphs cite evidence and carry no unsourced additions.

State writes use an exclusive directory lock and atomic rename (one process per
state). An interrupted process can leave `state.json.lock`: confirm no process is
running before removing this empty lock directory, then rerun `--resume`. Never
remove the state file. An input error does not discard earlier committed units.
This implementation reads input JSONL into memory; very large batches should be
split at source-entry boundaries. JSONL and CSV BOM exports include SHA-256 hashes,
engine version, counts and coverage in manifest.json.

Database: apply migrations 001–018 to an **empty local test** database, then use
`import`. It is one transaction, dry-run by default, idempotent for identical rows,
and refuses silently overwriting changed rows. Source/key edits require an
explicit revision rather than upsert. Local loopback and `_test` database name
are mandatory even with `--commit`; ambient DATABASE_URL is never used.
`rollback --run UUID --actor NAME --reason TEXT [--commit]` withdraws that run's
assertions, preserving evidence, revisions and audit. A reviewed dependent profile
or catalog link blocks rollback until its dependent decision is handled. Draft
profiles stay as historical, internal revisions; they must not be published after
withdrawal. No command grants memberships or links the catalog automatically.

```sh
TEST_DATABASE_URL=postgres://qurba:qurba@127.0.0.1:54329/qurba_test \
  pnpm --filter @qurba/lineage-research test
```

Without TEST_DATABASE_URL the PostgreSQL test is explicitly skipped, not passed.
It creates/drops only schema `lineage_engine_test` in a loopback `_test` database.
DB tests require PostgreSQL **16**, and apply every existing migration. They cover
source requirements, evidence invalidation, cycles, immutable audit, duplicate
import, trial/commit rollback, invalid input atomicity and person-data isolation.

Page inventory / additional specialized source:

```sh
python3 tools/lineage-research/fetch-pages.py \
  --template 'https://thahabi.org/book/8479/read/{page}' --first 1 --last 176 \
  --output /private/S07-pages --write
python3 tools/lineage-research/thahabi-adapter.py \
  --cache /private/S07-pages --output /private/S07-derived
pnpm lineage:inventory --source S07 --state /private/state.json \
  --input /private/S07-derived/inventory.jsonl --write
pnpm lineage:ingest --source S07 --state /private/state.json \
  --input /private/S07-derived/facts.jsonl --resume --write
```

The fetch command defaults to dry-run, checkpoints successes and HTTP failures,
and never retries a blocked page implicitly. Two requests run concurrently with
0.5 s spacing per worker. The adapter examines the actual `section[data-page]`
body, not the repeated navigation. It emits suggestions only for standalone
headings with explicit locality in the family-entry chapter. It leaves all pages
in manual review because continuation text and nonmatching headings can still
contain missed families. It does not claim recall, OCR accuracy or completion.
The full page-cache hash is attached to each suggested unit, separately from the
transcription/input hash. Entry identity includes the data-o offset.

Generate the **synthetic** import demonstration (clearly marked in its manifest):

```sh
node tools/lineage-research/demo.mjs /tmp/qorbaa-lineage-synthetic
# Empty, dedicated loopback *_test DB only; no ambient DATABASE_URL:
LINEAGE_TEST_DATABASE_URL=postgres://qurba:qurba@127.0.0.1:54329/lineage_demo_test \
  node tools/lineage-research/bootstrap.mjs --commit
```

Python 3 (stdlib only) is required for fetch/adapter and its test.

For large batches, `--batch-size 100` checkpoints groups atomically; the default
is one extracted entry (inventory: 250 units). An interruption repeats only the
uncommitted batch. `--retry-transient` on fetch-pages retries only recorded 502/504
errors, at most twice, preserving prior attempts; it never retries access denial.
Human-check timestamps are optional and never filled by an agent. A recorded
review plus supporting evidence is mandatory for approval. Factual processing
basis is independent of a publisher's licence; it does not authorize redistributing
source prose. None of the current real-data assertions is approved.

Additional primary-source adapters (all outputs are review candidates):

```sh
# S01 input is the public TXT linked from the book's reader, kept outside Git.
python3 tools/lineage-research/jamhara-adapter.py \
  --input /private/S01-full.txt --output /private/S01-derived
python3 tools/lineage-research/library-adapters.py --source S02 \
  --cache /private/S02-pages --output /private/S02-derived
python3 tools/lineage-research/library-adapters.py --source S04 \
  --cache /private/S04-pages --output /private/S04-derived
```

S01 preserves its 924 PAGE_SEPARATOR units and flags all OCR pages for review.
S02 deduplicates the reader's actual printed-page labels (902 requested labels
resolve to 845 distinct pages). S04 reads each article's digital sequence,
volume and printed page; its reader returns 15 pages per fetch, so use
`--step 15` for the observed 1–11097 range and verify coverage afterward. Do not
assume these book ranges apply to another source/version. Failure metadata is
kept beside snapshots. Source-edition counters remain separate across mirrors.
No adapter is a claim that every entry has been identified or classified correctly.

Optional structured entry `places` records `{name_ar, kind, qualifier?, region?}`.
Each location becomes its own `located_in` assertion and evidence, linked through
lineage_entity_place. Place evidence cannot silently stand in for ancestry evidence.
`historical_origin` is accepted as shorthand for one sourced place claim.

`edge_evidence` assigns a zero-based chain edge to an inventoried page of the same
source and edition (including the final tribe edge). A family may parent a documented
family branch. `catalog.mjs STATE OUTPUT` exports family claim paths and citations
for internal staging; its manifest explicitly forbids treating this as publication approval.

An explicitly identified family parent may use `existing_entity_id`; its name and
kind must match. This is an input decision, never automatic name matching.
A comparison household outside the four tribes needs
`research_role: "homonym_disambiguation"` and a nonempty
`disambiguation_reason`, retained in the run detail. It is not counted toward the
four tribe totals. A name associated historically or by alliance is exported
with that predicate, not silently converted into descent.

`scan-khalid.py --source S01|S04 --input CACHE --output PRIVATE_DIR` indexes all
cached pages, including zero matches, with page hashes. It recognizes vocalized
tribe names and ignores S04 navigation. Its heading matches are leads, never family
classification or evidence of complete source coverage.

Deployment candidate packaging (offline; never connects to a database):

```sh
node tools/lineage-research/release.mjs prepare --state /private/state.json --output /private/new-release
node tools/lineage-research/release.mjs verify --release /private/new-release --sha256 EXPECTED_RELEASE_HASH
```

Historical packages require a clean Git checkout. The release pins the commit,
critical runtime code hashes, migration names/hashes, table counts and every data
file. Verification requires the independently recorded manifest SHA-256. Internal
visibility is mandatory; publication readiness remains false. The package excludes
books, member data and full-database dumps. Verify and rehearse before an approved
rollout; package creation is not permission to merge, migrate or publish.

The approved Oracle harness runs tests on `db/qorbaa_ci_test`, user `qorbaa_pilot`,
in a Docker-internal network. Tests may explicitly opt into that exact endpoint
only with `NODE_ENV=test`; other remote targets and production names stay rejected.
CLI subprocesses in that harness use `LINEAGE_TEST_CONTAINER=1`. This is not a
production connection override. Existing-state operations need no source CSV or
Git metadata in the runtime image. New source discovery still requires the registry.

D-108 adds a separate `production.mjs` command for the single owner-approved
manifest, with `--production`, its exact SHA, a fresh verified-backup receipt and
an explicit `--commit`. The normal CLI/connect test guard is unchanged. Existing
row insertion is shared inside the caller's single transaction; arbitrary SQL or
application-table inserts are not accepted. Read
`docs/operations/D108-PRODUCTION-IMPORT.md` for artifact-origin verification,
status/unit projection, server kit invocation and the required sanitized report.

### Independent Anazah research (D-161)

`--scope anazah` requires an explicit separate `--state` and is opt-in. Existing
states default to `four-tribes`; a scope mismatch fails before writing. The existing
engine version, identity derivation, tables, test-database guard and digest-pinned
production loaders are unchanged. New run metadata and coverage name Anazah only.

`scan-tribe.py` indexes every cached TXT page (PAGE_SEPARATOR format) including
zero matches, hashes and related-branch mentions; it never manufactures families.
`anazah-dictionary.py` reads the explicit dictionary section, digitally paginated
250–573 in S08's fifth edition. It requires a family/household definition before
any tribal classification and an explicit Anazah endpoint. Ambiguous OCR and
missing roots stay in a review queue. Ancestors use the remaining reported path
as context; classification is taken only from a matching source definition and
its locator. The book's title alone never proves a family's Anazah affiliation.
All output is unapproved; the author's errata remain a separate required review.
See `data/lineage-research/anazah/` for scope, coverage, access and remaining work.
