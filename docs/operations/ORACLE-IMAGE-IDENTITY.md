# Oracle deployer: image identity and rollback images

## What went wrong

Candidate images were tagged `qorbaa-mvp-<stage>:<first 12 of the commit>`. Building the same commit again (a redeploy, or the same commit with PostHog turned on) moved that tag to the new image. The image the site was running lost its name, a cleanup could then remove it, and the deployer's rollback image IDs pointed at nothing. The previous-image compatibility check ran inside the «founding-100000» stage, so its failures were reported under the wrong name.

## What the deployer does now (`ops/oracle/runtime/mvp-upgrade.py`)

| Step | Rule |
|---|---|
| Stage `rollback-images`, **before any build** | The images the live `api` and `web` containers run are checked: present on the server, exactly those image IDs, ARM64, both from one commit. They are pinned as `qorbaa-mvp-rollback-{api,web}:<run id>`, and each tag is proven to resolve to the recorded ID. If a live image is missing, the deploy stops ("Nothing was built") unless an operator has reviewed a replacement pair for exactly those live images (below). |
| Build | Candidate tags are unique per run: `qorbaa-mvp-<stage>:<commit12>-<run id>`. A rebuild of the same commit never moves a tag the site or a rollback relies on. |
| After the build | Each candidate must exist under its run's tag and carry the target revision. A candidate that is the same image as the rollback pair is refused. |
| Stage `old-image-compatibility` | The **pinned** previous API image (never a candidate) starts against the upgraded schema. The check confirms the container runs the recorded image ID. Its failures are reported under this stage. |
| Stage `switch` | `compose up --pull never`. The running `api` and `web` must be the candidate image IDs. |
| Rollback | Uses the pinned tags. Each must still resolve to the recorded image ID, otherwise nothing is switched and an operator review is required. After `up`, the running images must be the recorded IDs. Older state files (without pins) keep their image IDs. |

## Recovery: the live images are missing now

The site runs images whose IDs are no longer present on the server, so the next deploy would stop at `rollback-images`. The `ca051…` api/web pair is still on the server and can stand in. The owner runs the following on the server.

1. Install the updated deploy kit (the approved runtime is root-owned). Update `/opt/qurba/source` to `main`, then run:
   `sudo python3 /opt/qurba/source/ops/oracle/server/install.py`

   The installer carries **the configuration the site actually runs**: the Compose files named on the running containers' `com.docker.compose.project.config_files` label, or the installed runtime's file. It never uses `/opt/qurba/deploy-kit/compose.yaml`, which holds an old `fdeac3d` API image, `PUSH_WORKER=off` and only the backend network.
   - The configuration is copied as written: `env_file` references kept, never their values, and paths made absolute.
   - It is then proven equivalent: the copy must resolve to exactly the active configuration.
   - Only then does the `runtime` link move, in one step.
   - If the copy differs, or the file uses `${…}` interpolation, the installer stops and nothing is switched.
   - It also notes, read-only, any service whose running image differs from what its configuration names.
   - Historical database labels may name the original Compose file after API/web-only updates. The installer accepts the shared API/web source only when both database service configurations and referenced resources agree, and the live database image reference, environment, mount identities/access and networks match. The database must have no published ports. Any ambiguity or mismatch stops installation; no database restart or label change is performed.
2. List what is there. This is read-only:
   ```sh
   sudo QORBAA_DEPLOY_KIT=/usr/local/lib/qorbaa-deploy/runtime python3 -I /usr/local/lib/qorbaa-deploy/runtime/public-release.py review-rollback
   ```
   It shows the live image IDs (marked `MISSING`) and every complete api/web pair still on the server, by commit, newest first, each with the exact command to record it.
3. Check that the `ca051…` pair is listed, then record it:
   ```sh
   sudo QORBAA_DEPLOY_KIT=/usr/local/lib/qorbaa-deploy/runtime python3 -I /usr/local/lib/qorbaa-deploy/runtime/public-release.py review-rollback ca05157 <api image ID> <web image ID>
   ```
   This checks that the pair is present with exactly those IDs, ARM64, from one commit starting `ca05157`, with an api image as api and a web image as web. It pins them as `qorbaa-mvp-rollback-{api,web}:reviewed-<commit12>` and writes `/opt/qurba/.deploy/mvp-upgrade/reviewed-rollback.json` (mode 600). The record applies only while the site runs the current missing images. It builds, switches and deletes nothing, and leaves the deployment reports alone.
4. Deploy from GitHub Actions as usual. The log shows `Rollback pair: reviewed images of ca05157… pinned as …`. After that deploy, the live images are the new candidates, which are pinned and protected from then on.

Nothing here deletes images. The rollback tags keep the previous pairs. Removing old ones is a separate, manual decision.
