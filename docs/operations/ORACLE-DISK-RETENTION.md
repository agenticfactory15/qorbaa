# Oracle deployment disk retention

Scope: Oracle operations only (D-034 change safety, D-057 synthetic tests). No application, database, SSH,
firewall, Caddy or Docker daemon configuration changes. This addresses repeated disk exhaustion on the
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
- Any image less than 24 hours old, any untagged image and any image with a non-Qorbaa tag.

Only images whose **every** tag matches the Qorbaa deployment/rollback naming convention can expire.
Historical rollback pins that are no longer in a retained record can expire; retaining every historical
pin forever would recreate the disk leak. The current and reviewed rollback records always win over age.
Missing/unresolvable live or rollback images, malformed state or changed containers stop maintenance.
Before each removal it re-reads the protected state and verifies that the tags still name the selected ID.
Removal uses `docker image rm --no-prune`, without forcing Docker to remove a referenced image.

Unused build cache is pruned with `docker builder prune --all --force --keep-storage 2GB`.
This is a cache retention target, **not a hard cap on images/shared layers or peak build space**.
No system/image/volume prune, Docker restart, container removal or backup deletion is performed.

The preflight requires at least **8 GiB available** on the Docker root and deployment state filesystems
after maintenance. Otherwise the release stops in `storage-preflight`, before dumping, building,
stopping the API or migrating. It measures actual available disk space rather than adding image sizes
with shared layers. Maintenance summaries contain counts and disk usage, never environment values.
A post-deploy maintenance error records a private warning and does **not** roll back a healthy deployment.

## Install and initial cleanup

Merge the reviewed PR first. With no release running, update the clean source checkout to the approved
main commit and install the kit using `sudo python3 /opt/qurba/source/ops/oracle/server/install.py`.
The installer includes and fingerprints `image-maintenance.py` with the rest of the root-owned runtime;
it preserves the current Compose configuration and starts/restarts no application service.

Preview (read-only; short JSON output):

```sh
sudo python3 -I /usr/local/lib/qorbaa-deploy/runtime/image-maintenance.py
```

Apply the reviewed retention policy when the deployment lock is free:

```sh
sudo python3 -I /usr/local/lib/qorbaa-deploy/runtime/image-maintenance.py --apply
```

Subsequent deployments run this automatically. This does not require a cron job or a Docker daemon restart.
Do not use the legacy `deploy-kit/posthog-setup/cleanup-images.py` alongside this managed tool.
No production maintenance has been performed merely by merging/installing this code.

## Limits and validation

The first cleanup may still leave less than 8 GiB free: reviewed/live images, unrelated resources,
untagged images and backups are deliberately retained. Stop and review capacity rather than weakening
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
