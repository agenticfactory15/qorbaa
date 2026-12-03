#!/usr/bin/env python3
"""Bound deployment image growth. No containers, volumes, backups or secrets are deleted."""
import argparse
import datetime
import fcntl
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys

D = ['docker', '--host=unix:///var/run/docker.sock']
STATE = pathlib.Path('/opt/qurba/.deploy/mvp-upgrade')
CONTROL = pathlib.Path('/var/lib/qorbaa-deploy')
OPT_IN = 'dangling-cleanup.enabled'
RUN_LABEL = 'io.qorbaa.deploy.run'
STAGE_LABEL = 'io.qorbaa.deploy.stage'
LEDGER = 'built-images.json'
LEGACY_REVIEW = 'reviewed-legacy-dangling.json'
WARN_FREE = 12 * 1024**3
TAG = re.compile(r'qorbaa-mvp-(?:rollback-)?(check|api|web|browser):[A-Za-z0-9_.-]+\Z')
GIB = 1024 ** 3

class Unsafe(RuntimeError):
    pass

def command(args):
    r = subprocess.run([str(a) for a in D + args], capture_output=True, text=True)
    if r.returncode:
        raise Unsafe('Docker storage inspection/maintenance failed; raw output withheld')
    return r.stdout

def image(ref):
    rows = json.loads(command(['image', 'inspect', ref]))
    if len(rows) != 1:
        raise Unsafe('Image identity is ambiguous')
    return rows[0]

def container_images():
    ids = command(['ps', '-aq']).split()
    result = {}
    for c in json.loads(command(['inspect'] + ids)) if ids else []:
        info = image(c['Image'])  # Missing live image stops cleanup; never use a mutable tag instead.
        result[c['Id']] = (c['Image'], info['Id'], c['State']['Running'])
    return result

def inventory(state_dir=STATE, keep=()):
    containers = container_images()
    protected = {v for row in containers.values() for v in row[:2]}
    refs = list(keep)
    # A corrupt/missing rollback record stops cleanup, including before cache pruning.
    current = pathlib.Path(state_dir) / 'current.json'
    if not current.is_file():
        raise Unsafe('Deployment rollback state missing; no cleanup performed')
    rec = json.loads(current.read_text())
    if not rec.get('images'):
        raise Unsafe('Deployment rollback images missing; no cleanup performed')
    for path in [current, pathlib.Path(state_dir) / 'reviewed-rollback.json']:
        if not path.exists():
            continue
        rec = json.loads(path.read_text())
        for key in ('images', 'rollback_pins', 'pins', 'candidate_images', 'candidate_tags'):
            refs.extend((rec.get(key) or {}).values())
        if path == current and rec.get('old_compose'):
            old = json.loads(pathlib.Path(rec['old_compose']).read_text())
            refs.extend(s['image'] for s in old['services'].values() if s.get('image'))
    for ref in refs:
        info = image(ref)
        protected.update((ref, info['Id']))
    ids = sorted(set(command(['image', 'ls', '-aq', '--no-trunc']).split()))
    rows = json.loads(command(['image', 'inspect'] + ids)) if ids else []
    # Current and operator-reviewed rollback records above protect their pins by identity.
    # Historical pins from older deployments expire with their images instead of growing forever.
    # Retain two newest tagged images of each build stage, including failed runs.
    for part in ('check', 'api', 'web', 'browser'):
        tagged = [r for r in rows if any(t.startswith('qorbaa-mvp-'+part+':') for t in r.get('RepoTags') or [])]
        tagged.sort(key=lambda r: (r.get('Created', ''), r['Id']), reverse=True)
        protected.update(r['Id'] for r in tagged[:2])
    return containers, protected, rows

def build_recorded(row, state_dir):
    labels = (row.get('Config') or {}).get('Labels') or {}
    run, stage = labels.get(RUN_LABEL, ''), labels.get(STAGE_LABEL)
    if not re.fullmatch(r'[0-9]{8}T[0-9]{6}Z-[a-f0-9]{4}', run) or stage not in ('check', 'api', 'web', 'browser'):
        return False
    if not re.fullmatch(r'sha256:[a-f0-9]{64}', row['Id']):
        return False
    path = state_dir / run / LEDGER
    if not path.is_file() or path.is_symlink() or path.parent.is_symlink():
        return False
    record = json.loads(path.read_text())
    return isinstance(record, dict) and record.get(stage) == row['Id']

def dangling_images():
    return set(command(['image', 'ls', '--filter', 'dangling=true', '--no-trunc', '-q']).split())

def reviewed_legacy(control_dir):
    path = pathlib.Path(control_dir) / LEGACY_REVIEW
    if path.is_symlink():
        raise Unsafe('Legacy image review must not be a symlink')
    if not path.exists():
        return set()
    record = json.loads(path.read_text())
    if not isinstance(record, list) or any(not isinstance(i, str) or not re.fullmatch(r'sha256:[a-f0-9]{64}', i) for i in record):
        raise Unsafe('Invalid legacy image review; cleanup stopped')
    return set(record)

def candidates(rows, protected, now, dangling=(), state_dir=STATE, reviewed=()):
    result = []
    for row in rows:
        tags = row.get('RepoTags') or []
        if row['Id'] in protected:
            continue
        if tags:
            if not all(TAG.fullmatch(t) for t in tags):
                continue
        elif row['Id'] not in dangling or not (row['Id'] in reviewed or build_recorded(row, state_dir)):
            continue
        try:
            # Docker timestamps can have nanoseconds; datetime accepts/truncates the fractional part.
            created = datetime.datetime.fromisoformat(row['Created'].replace('Z', '+00:00'))
        except (ValueError, KeyError):
            raise Unsafe('Invalid image age; cleanup stopped')
        if created.tzinfo is None:
            raise Unsafe('Image age has no timezone; cleanup stopped')
        if now - created >= datetime.timedelta(hours=24 if tags else 72):
            result.append(row)
    return sorted(result, key=lambda r: r['Created'], reverse=True)

def review_legacy(ids, state_dir, control_dir):
    """Explicit operator approval by full immutable ID, never a wildcard or a tag."""
    if not ids or any(not re.fullmatch(r'sha256:[a-f0-9]{64}', i) for i in ids):
        raise Unsafe('Review requires full sha256 image IDs')
    _, protected, rows = inventory(state_dir)
    now = datetime.datetime.now(datetime.timezone.utc)
    requested = set(ids)
    eligible = {r['Id'] for r in candidates(rows, protected, now, dangling_images(), state_dir, requested)
                if not r.get('RepoTags')}
    if not requested <= eligible:
        raise Unsafe('Review includes a missing, protected, tagged, non-dangling or younger-than-72h image')
    approved = reviewed_legacy(control_dir) | requested
    path = pathlib.Path(control_dir) / LEGACY_REVIEW
    temporary = path.with_suffix('.tmp')
    with temporary.open('w') as file:
        os.fchmod(file.fileno(), 0o600)
        json.dump(sorted(approved), file)
    temporary.replace(path)
    return {'mode': 'review', 'reviewed_legacy_images': len(requested), 'deletion_performed': False}

def save_report(control_dir, before, after, result):
    record = dict(timestamp=int(datetime.datetime.now(datetime.timezone.utc).timestamp()),
                  free_bytes_before=before, free_bytes_after=after, low_space=after < WARN_FREE,
                  removed_images=result['removed_images'], removed_dangling_images=result['removed_dangling_images'])
    path = control_dir / 'storage-status.json'
    temporary = path.with_suffix('.tmp')
    with temporary.open('w') as file:
        os.fchmod(file.fileno(), 0o600)
        json.dump(record, file)
    temporary.replace(path)

def cleanup(*, apply=False, state_dir=STATE, keep=(), minimum_free=0, control_dir=None):
    """Caller must hold the deployment lock throughout. upgrade() already owns it; CLI takes it below."""
    root = command(['info', '--format', '{{.DockerRootDir}}']).strip()
    if not pathlib.Path(root).is_absolute():
        raise Unsafe('Docker storage location unavailable')
    state_dir = pathlib.Path(state_dir)
    control_dir = pathlib.Path(control_dir or CONTROL)
    enabled = (control_dir / OPT_IN).is_file()
    reviewed = reviewed_legacy(control_dir)
    baseline, protected, rows = inventory(state_dir, keep)
    now = datetime.datetime.now(datetime.timezone.utc)
    dangling = dangling_images()
    selected = candidates(rows, protected, now, dangling, state_dir, reviewed)
    pending = [row['Id'] for row in selected if not row.get('RepoTags')]
    eligible = [row for row in selected if enabled or row.get('RepoTags')]
    before = min(shutil.disk_usage(root).free, shutil.disk_usage(state_dir).free)
    result = {'mode': 'apply' if apply else 'preview', 'candidate_images': len(eligible),
              'protected_images': sum(r['Id'] in protected for r in rows),
              'free_gib_before': round(before/GIB, 2), 'removed_images': 0, 'removed_dangling_images': 0,
              'dangling_cleanup_enabled': enabled, 'candidate_dangling_images': len(pending),
              'refused_images': 0, 'containers_volumes_backups_secrets_untouched': True}
    if not apply:
        result['dangling_image_ids'] = pending
        result['unreviewed_dangling_image_ids'] = sorted(
            r['Id'] for r in rows if not r.get('RepoTags') and r['Id'] in dangling
            and r['Id'] not in protected and r['Id'] not in reviewed and not build_recorded(r, state_dir))
        result['reviewed_legacy_candidate_images'] = sum(i in reviewed for i in pending)
        result['low_space'] = before < WARN_FREE
        return result
    for row in eligible:
        live, protected, fresh = inventory(state_dir, keep)
        if live != baseline:
            raise Unsafe('Container state changed; cleanup stopped')
        current = next((r for r in fresh if r['Id'] == row['Id']), None)
        if current is None:
            continue
        tags = current.get('RepoTags') or []
        if tags != (row.get('RepoTags') or []):
            continue
        if not candidates([current], protected, now, dangling_images() if not tags else (), state_dir,
                          reviewed_legacy(control_dir)):
            continue
        if not tags and (image(current['Id']).get('RepoTags') or []):
            continue
        if any(image(t)['Id'] != current['Id'] for t in tags):
            raise Unsafe('Image tag moved; cleanup stopped')
        # Never force removal; never prune untagged parents. Docker refuses referenced images.
        r = subprocess.run(D + ['image', 'rm', '--no-prune'] + (tags or [current['Id']]), capture_output=True, text=True)
        result['removed_images' if r.returncode == 0 else 'refused_images'] += 1
        if r.returncode == 0 and not tags:
            result['removed_dangling_images'] += 1
    # Only unused build cache; never system/image/volume prune. No Docker restart or daemon config change.
    command(['builder', 'prune', '--all', '--force', '--keep-storage', '2GB'])
    live, _, _ = inventory(state_dir, keep)
    if live != baseline:
        raise Unsafe('Container state changed during maintenance')
    free = min(shutil.disk_usage(root).free, shutil.disk_usage(state_dir).free)
    result['free_gib_after'] = round(free/GIB, 2)
    result['low_space'] = free < WARN_FREE
    result['cache_keep_storage'] = '2GB'
    print('STORAGE: ' + json.dumps(result), flush=True)
    save_report(control_dir, before, free, result)
    if result['low_space']:
        print('WARNING: Qorbaa storage is below 12 GiB after maintenance', file=sys.stderr, flush=True)
    # Measure both paths: containerd/Docker roots may be separate from source/backups.
    if minimum_free and free < minimum_free:
        raise Unsafe('Insufficient space for deployment: need '+str(minimum_free//GIB)+' GiB free on Docker and deployment filesystems; expand storage or review retained images')
    return result

def deploy_active(control_dir):
    path = control_dir / 'active'
    if not path.is_file():
        return False
    request = path.read_text().strip()
    if not re.fullmatch(r'[a-f0-9]{24}', request):
        raise Unsafe('Invalid active deployment record; no cleanup performed')
    result = subprocess.run(['/usr/bin/systemctl', 'is-active', f'qorbaa-release-{request}.service'],
                            capture_output=True, text=True)
    state = result.stdout.strip()
    if state in ('active', 'activating', 'reloading', 'deactivating'):
        return True
    if state not in ('inactive', 'failed', 'unknown'):
        raise Unsafe('Deployment state could not be checked; no cleanup performed')
    return False

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--apply', action='store_true')
    mode.add_argument('--enable-dangling', action='store_true', help='Enable tracked dangling image cleanup after reviewing a preview')
    mode.add_argument('--review-legacy-dangling', nargs='+', metavar='SHA256_ID',
                      help='Approve specific legacy dangling IDs after operator review; does not delete images')
    args = parser.parse_args()
    if os.geteuid() != 0:
        raise Unsafe('Run with sudo')
    os.umask(0o077)
    # Same order as installer/controller, then the lock held by upgrade(). Never unlink locks.
    with (CONTROL/'control.lock').open('a') as control, (STATE/'lock').open('a') as lock:
        fcntl.flock(control, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if deploy_active(CONTROL):
            raise BlockingIOError()
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if args.review_legacy_dangling:
            print(json.dumps(review_legacy(args.review_legacy_dangling, STATE, CONTROL), indent=2))
            return
        result = cleanup(apply=args.apply, state_dir=STATE)
        if args.enable_dangling:
            (CONTROL / OPT_IN).touch(mode=0o600)
            result['dangling_cleanup_enabled'] = True
        if not args.apply:
            print(json.dumps(result, indent=2))

if __name__ == '__main__':
    try:
        main()
    except BlockingIOError:
        print(json.dumps({'status': 'deferred', 'reason': 'deployment_or_maintenance_active', 'deletion_performed': False}))
    except Exception as error:
        print(json.dumps({'status': 'stopped', 'reason': str(error) if isinstance(error, Unsafe) else type(error).__name__}))
        raise SystemExit(1)

