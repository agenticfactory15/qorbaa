# Oracle deployment disk retention

Scope: Oracle operations only (D-034 change safety, D-057 synthetic tests). The storage monitor adds a read-only
report to the existing restricted SSH command. This addresses repeated disk exhaustion on the
45 GB host while retaining the image identity protections from PRs #94 and #96.

## Policy

`upgrade()` runs storage maintenance after validating/pinning the rollback pair, before the database dump
and builds, and again after a successful switch and smoke checks. It holds the existing deployment lock
for both calls. The standalone command acquires both controller and deployment locks in the usual order;
when busy, it reports `deferred` and does nothing. Do not delete a lock file or run manual image deletion
alongside a deployment. Other build jobs must also respect this lock.

Maintenance retains:

- Images referenced by **every existing container**, including stopped and temporary containers.
- The images and pins named in `current.json`, including candidate images and the recorded old Compose images.
- The operator-reviewed rollback record and all images explicitly retained for the current run.
- The two newest tagged images of each stage (`api`, `web`, `check`, `browser`).
- Tagged images less than 24 hours old and images with a non-Qorbaa tag.
- Untagged images without a matching Qorbaa build record or explicit legacy review, or less than 72 hours old.

Every tag on an expiring tagged image must match the Qorbaa deployment/rollback naming convention.
Each new build records the exact image ID for each completed stage in its protected run directory.
An untagged image can expire after 72 hours only when Docker marks it dangling and the immutable
run and stage labels match that exact ID, or the operator explicitly reviewed its full immutable ID.
An operator enables this cleanup after a preview.
Historical rollback pins that are no longer in a retained record can expire; retaining every historical
pin forever would recreate the disk leak. The current and reviewed rollback records always win over age.
Missing/unresolvable live or rollback images, malformed state or changed containers stop maintenance.
Before each removal it re-reads the protected state and verifies the image's current tags or dangling status.
Removal uses `docker image rm --no-prune`, without forcing Docker to remove a referenced image.

Unused build cache is pruned with `docker builder prune --all --force --keep-storage 2GB`.
This is a cache retention target, **not a hard cap on images/shared layers or peak build space**.
No system/image/volume prune, Docker restart, container removal or backup deletion is performed.

The preflight requires at least **8 GiB available** on the Docker root and deployment state filesystems
after maintenance. Otherwise the release stops in `storage-preflight`, before dumping, building,
stopping the API or migrating. It measures actual available disk space rather than adding image sizes
with shared layers. Maintenance summaries contain counts and disk usage, never environment values.
A post-deploy maintenance error records a private warning and does **not** roll back a healthy deployment.

## Preview, activate and monitor

Merge the reviewed PR first. With the deployment lock free, update the clean source checkout to the
approved main commit. Install the kit with `sudo python3 /opt/qurba/source/ops/oracle/server/install.py`.
The installer fingerprints the new runtime and preserves the active Compose configuration.

Preview under both locks:

```sh
sudo python3 -IB /usr/local/lib/qorbaa-deploy/runtime/image-maintenance.py
```

Review `dangling_image_ids` and `protected_images`. The tracked candidate list can be empty until
the new runtime has recorded its first build and an eligible image has aged 72 hours. Activate the
reviewed policy and start the storage service:

```sh
sudo python3 -IB /usr/local/lib/qorbaa-deploy/runtime/image-maintenance.py --enable-dangling
sudo install -m 0644 /usr/local/lib/qorbaa-deploy/runtime/qorbaa-storage.service /etc/systemd/system/
sudo install -m 0644 /usr/local/lib/qorbaa-deploy/runtime/qorbaa-storage.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now qorbaa-storage.timer
sudo systemctl start qorbaa-storage.service
```

The timer runs every six hours and defers whenever a deployment is active or holds the deployment
lock. Deployments run the same maintenance before and after release. The private
`/var/lib/qorbaa-deploy/storage-status.json` records the lower of the two filesystem free-space
measurements before and after maintenance, plus the number of images removed.

After the first storage service run, run **Qorbaa storage health** manually in GitHub Actions.
Then set the repository Actions variable `ORACLE_STORAGE_MONITORING` to `enabled` and enable Actions
failure notifications for the operator account. The scheduled monitor uses only the exact read-only
`storage-status` command. A check fails below **12 GiB** after cleanup or when the report is
unavailable or older than 14 hours. The deployment stop remains at **8 GiB**.

## Legacy images created before build tracking

Preview now includes `unreviewed_dangling_image_ids`: unprotected dangling images without a matching
build record or a previous legacy review. This is an inspection list, **not proof of project ownership
or permission to delete**; young images may also appear. Inspect the exact IDs against deployment
history and local image metadata. Do not approve the whole list automatically.

After identifying obsolete images, approve only their full `sha256:` IDs (replace the placeholders):

```sh
sudo python3 -IB /usr/local/lib/qorbaa-deploy/runtime/image-maintenance.py --review-legacy-dangling sha256:FULL_64_HEX_ID
sudo python3 -IB /usr/local/lib/qorbaa-deploy/runtime/image-maintenance.py
sudo python3 -IB /usr/local/lib/qorbaa-deploy/runtime/image-maintenance.py --enable-dangling
sudo python3 -IB /usr/local/lib/qorbaa-deploy/runtime/image-maintenance.py --apply
df -h /
sudo docker ps --format 'table {{.Names}}\t{{.Status}}'
```

Review takes both deployment locks, refuses an active release and performs no deletion. It atomically
stores approved IDs in root-private `/var/lib/qorbaa-deploy/reviewed-legacy-dangling.json`. All requested
IDs must exist, be untagged, dangling, unprotected and at least 72 hours old, or the whole review fails.
Preview reports `reviewed_legacy_candidate_images`. Every removal rechecks the review, age, tags,
dangling status and protected identities. This does not fabricate build provenance or weaken rollback
protection. Future unknown images remain excluded. A malformed review stops cleanup before cache pruning.

This completes the image cleanup paths for tracked builds and individually reviewed legacy images;
it does not classify application files, backups or database data as expendable. The timer and release
hooks use the same policy after installation. Logs, uploads, backups and temporary restore directories
need their own documented retention policy rather than a blanket deletion rule in this image tool.

## Limits and validation

The first cleanup may still leave less than 8 GiB free: reviewed/live images, unrelated resources,
legacy untracked images and backups are retained. Stop and review capacity rather than weakening
the guards; growing the disk or moving builds off-host remains an option requiring separate setup.
This policy is a bounded deployment retention window, not a guarantee that a 45 GB disk fits all workloads.

Tests use a synthetic Docker host: missing live/rollback images, stopped containers, reviewed pins,
current-run candidates, age/retention, unrelated tags, preview, Docker refusal, changing containers,
lock contention and insufficient space. The full `upgrade()` fake-host test asserts maintenance ordering,
stopping before builds on low space, and preserving a healthy deployment on post-cleanup failure.
CI also runs existing installer/Compose and image identity regression tests. Real daemon deletion and
actual production free-space recovery must be verified by the operator after installation.

References: [Docker cache pruning](https://docs.docker.com/reference/cli/docker/builder/prune/),
[image removal](https://docs.docker.com/reference/cli/docker/image/rm/).

