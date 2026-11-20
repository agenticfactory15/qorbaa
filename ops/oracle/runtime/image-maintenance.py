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

D = ['docker', '--host=unix:///var/run/docker.sock']
STATE = pathlib.Path('/opt/qurba/.deploy/mvp-upgrade')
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

def candidates(rows, protected, now):
    result = []
    for row in rows:
        tags = row.get('RepoTags') or []
        # Untagged layers and images belonging to other projects are intentionally left alone.
        if not tags or not all(TAG.fullmatch(t) for t in tags) or row['Id'] in protected:
            continue
        try:
            # Docker timestamps can have nanoseconds; datetime accepts/truncates the fractional part.
            created = datetime.datetime.fromisoformat(row['Created'].replace('Z', '+00:00'))
        except (ValueError, KeyError):
            raise Unsafe('Invalid image age; cleanup stopped')
        if created.tzinfo is None:
            raise Unsafe('Image age has no timezone; cleanup stopped')
        if now - created >= datetime.timedelta(hours=24):
            result.append(row)
    return sorted(result, key=lambda r: r['Created'], reverse=True)

def cleanup(*, apply=False, state_dir=STATE, keep=(), minimum_free=0):
    """Caller must hold the deployment lock throughout. upgrade() already owns it; CLI takes it below."""
    root = command(['info', '--format', '{{.DockerRootDir}}']).strip()
    if not pathlib.Path(root).is_absolute():
        raise Unsafe('Docker storage location unavailable')
    baseline, protected, rows = inventory(state_dir, keep)
    now = datetime.datetime.now(datetime.timezone.utc)
    selected = candidates(rows, protected, now)
    result = {'mode': 'apply' if apply else 'preview', 'candidate_images': len(selected),
              'protected_images': sum(r['Id'] in protected for r in rows),
              'free_gib_before': round(shutil.disk_usage(root).free/GIB, 2), 'removed_images': 0,
              'refused_images': 0, 'containers_volumes_backups_secrets_untouched': True}
    if not apply:
        return result
    for row in selected:
        live, protected, fresh = inventory(state_dir, keep)
        if live != baseline:
            raise Unsafe('Container state changed; cleanup stopped')
        current = next((r for r in fresh if r['Id'] == row['Id']), None)
        if current is None:
            continue
        if not candidates([current], protected, now):
            continue
        tags = current['RepoTags']
        if any(image(t)['Id'] != current['Id'] for t in tags):
            raise Unsafe('Image tag moved; cleanup stopped')
        # Never force removal; never prune untagged parents. Docker refuses referenced images.
        r = subprocess.run(D + ['image', 'rm', '--no-prune'] + tags, capture_output=True, text=True)
        result['removed_images' if r.returncode == 0 else 'refused_images'] += 1
    # Only unused build cache; never system/image/volume prune. No Docker restart or daemon config change.
    command(['builder', 'prune', '--all', '--force', '--keep-storage', '2GB'])
    live, _, _ = inventory(state_dir, keep)
    if live != baseline:
        raise Unsafe('Container state changed during maintenance')
    free = shutil.disk_usage(root).free
    result['free_gib_after'] = round(free/GIB, 2)
    result['cache_keep_storage'] = '2GB'
    print('STORAGE: ' + json.dumps(result), flush=True)
    # Measure both paths: containerd/Docker roots may be separate from source/backups.
    if minimum_free and min(free, shutil.disk_usage(state_dir).free) < minimum_free:
        raise Unsafe('Insufficient space for deployment: need '+str(minimum_free//GIB)+' GiB free on Docker and deployment filesystems; expand storage or review retained images')
    return result

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    if os.geteuid() != 0:
        raise Unsafe('Run with sudo')
    os.umask(0o077)
    # Same order as installer/controller, then the lock held by upgrade(). Never unlink locks.
    with pathlib.Path('/var/lib/qorbaa-deploy/control.lock').open('a') as control, (STATE/'lock').open('a') as lock:
        fcntl.flock(control, fcntl.LOCK_EX | fcntl.LOCK_NB)
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        result = cleanup(apply=args.apply)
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
