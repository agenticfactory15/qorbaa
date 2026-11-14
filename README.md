# D-108 original Bani Khalid round-2 package

Owner-authorized GitHub handoff of the unchanged original research package. This
orphan transfer branch contains data only; it is not application code or a test
fixture, is not merged into main, and does not trigger a production import.

- Approved `candidate/release.json` SHA-256: `882c28ed048f6d23eeafe52ae5987f0bab0aa6e0c69dd410d6ca046b5e29987b`
- Original transport archive SHA-256: `9807d740c87a41aaf5aff6a8690f03363d4a25d38eda5c961db0f6e097da05c1`
- Original package code commit: `2efecf65b4412595d3125aee17c1261c1d6c232a`.

`candidate/` contains the exact original release.json, state.json and export/ (31
files). None was regenerated or normalized. The tar.gz contains those same exact
files. No SSH key, credential, original book or production database dump is included.
All historical claims remain unapproved research.

## Server download using existing repository access

From the existing authenticated repository checkout:

```sh
git fetch origin handoff/d108-original-package
# Inspect the manifest without changing the current application checkout:
git show FETCH_HEAD:candidate/release.json
# Export the original candidate folder into an empty private staging directory:
git archive FETCH_HEAD candidate | tar -x -C /path/to/private-empty-staging
```

Verify the staged manifest hash above and all files. Move the exact staged
candidate folder to `/opt/qurba/lineage/d108/candidate`; do not overwrite a differing
existing candidate. Use the original verifier from a worktree pinned at
`2efecf65b4412595d3125aee17c1261c1d6c232a`:

```sh
node /path/to/pinned-worktree/tools/lineage-research/release.mjs verify \
  --release /opt/qurba/lineage/d108/candidate \
  --sha256 882c28ed048f6d23eeafe52ae5987f0bab0aa6e0c69dd410d6ca046b5e29987b
```

Do not bypass the original verifier's code/commit checks or regenerate a package.
Only after successful server verification follow D-108/D-110 and the reviewed
production-import runbook on main. Uploading these files does not approve any
claim or execute a database import. No entity may become publishable through load.
