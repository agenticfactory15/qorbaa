#!/usr/bin/env python3
"""Small, root-installed control plane; stdin JSON, no arbitrary commands/paths."""
import datetime, fcntl, hashlib, importlib.util, json, os, pathlib, re, shlex, subprocess, sys, time

BASE = pathlib.Path('/var/lib/qorbaa-deploy')
JOBS = BASE / 'jobs'
LIB = pathlib.Path('/usr/local/lib/qorbaa-deploy')
RUNTIME = LIB / 'runtime'
SAFE_ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C.UTF-8', 'HOME': '/root'}
HEX40 = re.compile(r'[0-9a-f]{40}')
HEX24 = re.compile(r'[0-9a-f]{24}')
READONLY_NOARG_ACTIONS = ('storage-status', 'service-status', 'backup-status', 'restore-test-status')
JOB_READ_ACTIONS = ('deploy-diagnose', 'job-result')
RESTARTABLE_SERVICES = ('api', 'web')
PUBLIC_KEYS = (
    'id', 'action', 'sha', 'service', 'status', 'started_at', 'finished_at',
    'exit_code', 'deployed_commit', 'migrations', 'stage', 'error_class', 'summary',
)


def _load_sre():
    spec = importlib.util.spec_from_file_location(
        'qorbaa_sre', pathlib.Path(__file__).resolve().with_name('sre.py')
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


sre = _load_sre()


def valid(value, pattern):
    return isinstance(value, str) and pattern.fullmatch(value) is not None


def valid_job_ref(value):
    return value == 'latest' or valid(value, HEX24)


def parse_command(command):
    if not isinstance(command, str) or any(ch in command for ch in ('\n', '\r', '\0')):
        raise ValueError('Only the approved deployment and SRE commands are allowed')
    parts = shlex.split(command)
    if len(parts) == 1 and parts[0] in READONLY_NOARG_ACTIONS:
        return {'action': parts[0]}
    if len(parts) == 2 and parts[0] == 'status' and valid(parts[1], HEX24):
        return {'action': 'status', 'id': parts[1]}
    if len(parts) == 2 and parts[0] in JOB_READ_ACTIONS and valid_job_ref(parts[1]):
        return {'action': parts[0], 'id': parts[1]}
    if len(parts) == 2 and parts[0] == 'backup-retry' and valid(parts[1], HEX24):
        return {'action': 'backup-retry', 'id': parts[1]}
    if len(parts) == 3 and parts[0] == 'service-restart' and parts[1] in RESTARTABLE_SERVICES and valid(parts[2], HEX24):
        return {'action': 'service-restart', 'service': parts[1], 'id': parts[2]}
    if len(parts) == 3 and parts[0] in ('deploy', 'rollback') and valid(parts[1], HEX40) and valid(parts[2], HEX24):
        return {'action': parts[0], 'sha': parts[1], 'id': parts[2]}
    raise ValueError('Only the approved deployment and SRE commands are allowed')


def validate_request(req):
    if not isinstance(req, dict):
        raise ValueError('Invalid request')
    action = req.get('action')
    if action in READONLY_NOARG_ACTIONS and set(req) == {'action'}:
        return req
    if action == 'status' and set(req) == {'action', 'id'} and valid(req['id'], HEX24):
        return req
    if action in JOB_READ_ACTIONS and set(req) == {'action', 'id'} and valid_job_ref(req['id']):
        return req
    if action == 'backup-retry' and set(req) == {'action', 'id'} and valid(req['id'], HEX24):
        return req
    if action == 'service-restart' and set(req) == {'action', 'service', 'id'} and req['service'] in RESTARTABLE_SERVICES and valid(req['id'], HEX24):
        return req
    if action in ('deploy', 'rollback') and set(req) == {'action', 'id', 'sha'} and valid(req['id'], HEX24) and valid(req['sha'], HEX40):
        return req
    raise ValueError('Invalid request')


def save(path, data):
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(data))
    temporary.chmod(0o600)
    temporary.replace(path)


def read(job):
    return json.loads((JOBS / (job + '.json')).read_text())


def public(data):
    return {k: data[k] for k in PUBLIC_KEYS if k in data}


def _unit_name(job, action=None):
    prefix = 'qorbaa-sre-' if action in ('backup-retry', 'service-restart') else 'qorbaa-release-'
    return prefix + job + '.service'


def unit_active(job, action=None):
    units = [_unit_name(job, action)] if action else ['qorbaa-release-' + job + '.service', 'qorbaa-sre-' + job + '.service']
    for unit in units:
        result = subprocess.run(
            ['/usr/bin/systemctl', 'is-active', unit],
            env=SAFE_ENV,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
        )
        if result.stdout.strip() in ('active', 'activating', 'reloading'):
            return True
    return False


def storage_status():
    try:
        data = json.loads((BASE / 'storage-status.json').read_text())
        fields = ('timestamp', 'free_bytes_before', 'free_bytes_after', 'removed_images', 'removed_dangling_images')
        if any(type(data.get(k)) is not int or data[k] < 0 for k in fields):
            raise ValueError()
        age = time.time() - data['timestamp']
        if age < 0 or age > 14 * 3600:
            return {'status': 'stale'}
    except (OSError, ValueError, AttributeError):
        return {'status': 'unavailable'}
    return {**{k: data[k] for k in fields}, 'status': 'low' if data['free_bytes_after'] < 12 * 1024**3 else 'ok'}


def _audit(action, outcome, target=None, reason=None, error_class=None):
    try:
        sre.append_audit(BASE / 'audit.jsonl', action, outcome, target=target, reason=reason, error_class=error_class)
    except OSError:
        pass


def _resolve_job_id(job_ref, actions_filter=None):
    if job_ref != 'latest':
        return job_ref
    candidates = []
    if JOBS.is_dir():
        for entry in JOBS.iterdir():
            if entry.is_symlink() or not entry.is_file():
                continue
            name = entry.name
            if not name.endswith('.json'):
                continue
            job_id = name[:-5]
            if not valid(job_id, HEX24):
                continue
            try:
                data = json.loads(entry.read_text())
            except (OSError, ValueError):
                continue
            if actions_filter and data.get('action') not in actions_filter:
                continue
            epoch = data.get('started_epoch')
            sort_key = float(epoch) if isinstance(epoch, (int, float)) else entry.stat().st_mtime
            candidates.append((sort_key, job_id))
    if not candidates:
        return None
    candidates.sort(key=lambda item: item[0], reverse=True)
    return candidates[0][1]


def _reconcile_crashed_job(job, path, data):
    # A crashed worker cannot leave a false-success/stuck status indefinitely.
    if data.get('status') == 'running' and not unit_active(job, data.get('action')) and time.time() - data.get('started_epoch', time.time()) > 60:
        data.update(
            status='failed',
            exit_code=1,
            error_class=data.get('error_class') or 'worker_crashed',
            finished_at=datetime.datetime.now(datetime.timezone.utc).isoformat(),
        )
        save(path, data)
    return data


def _spawn_worker(job, action):
    unit = _unit_name(job, action).removesuffix('.service')
    subprocess.run(
        [
            '/usr/bin/systemd-run', '--quiet', '--collect', '--unit=' + unit,
            '--property=Type=exec', '--property=User=root', '--property=UMask=0077',
            '/usr/bin/python3', '-I', str(LIB / 'control.py'), 'worker', job,
        ],
        check=True,
        env=SAFE_ENV,
    )


def control(req):
    if os.geteuid() != 0:
        raise PermissionError('Root control must be invoked via the exact sudo rule')
    req = validate_request(req)
    action = req['action']

    if action == 'storage-status':
        result = storage_status()
        _audit(action, result.get('status', 'unknown'))
        return result

    if action == 'service-status':
        result = sre.service_status(storage_status, SAFE_ENV)
        _audit(action, result.get('status', 'unknown'))
        return result

    if action == 'backup-status':
        result = sre.backup_status(SAFE_ENV, BASE / 'sre-policy.json')
        _audit(action, result.get('status', 'unknown'))
        return result

    if action == 'restore-test-status':
        result = sre.restore_test_status(SAFE_ENV)
        _audit(action, result.get('status', 'unknown'))
        return result

    if action in JOB_READ_ACTIONS:
        actions_filter = ('deploy', 'rollback') if action == 'deploy-diagnose' else None
        job = _resolve_job_id(req['id'], actions_filter=actions_filter)
        if not job:
            _audit(action, 'unknown', target=req['id'])
            return {'id': req['id'], 'status': 'unknown'}
        path = JOBS / (job + '.json')
        if not path.exists():
            _audit(action, 'unknown', target=job)
            return {'id': job, 'status': 'unknown'}
        data = _reconcile_crashed_job(job, path, read(job))
        if action == 'deploy-diagnose' and data.get('action') not in ('deploy', 'rollback'):
            _audit(action, 'rejected', target=job, reason='not_a_deploy_job')
            raise ValueError('Target job is not a deployment or rollback job')
        log_path = JOBS / (job + '.log')
        if action == 'deploy-diagnose':
            result = sre.diagnose_deploy(data, log_path, RUNTIME)
        else:
            result = sre.job_result(data, log_path, RUNTIME)
        _audit(action, result.get('status', 'unknown'), target=job, error_class=result.get('error_class'))
        return result

    job = req['id']
    path = JOBS / (job + '.json')
    if action == 'status':
        if not path.exists():
            _audit(action, 'unknown', target=job)
            return {'id': job, 'status': 'unknown'}
        data = _reconcile_crashed_job(job, path, read(job))
        _audit(action, data.get('status', 'unknown'), target=job)
        return public(data)

    with (BASE / 'control.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if path.exists():
            existing = read(job)
            if existing.get('action') != action or existing.get('sha') != req.get('sha') or existing.get('service') != req.get('service'):
                _audit(action, 'rejected', target=job, reason='request_id_collision')
                raise ValueError('Request id collision')
            _audit(action, existing.get('status', 'unknown'), target=job, reason='idempotent_replay')
            return public(existing)

        active = BASE / 'active'
        if active.exists():
            previous = active.read_text().strip()
            if valid(previous, HEX24) and unit_active(previous):
                _audit(action, 'busy', target=job, reason='active_' + previous)
                return {'status': 'busy', 'id': previous}

        policy_path = BASE / 'sre-policy.json'
        if action == 'backup-retry':
            policy_state = sre.load_policy_state(policy_path)
            b_info = sre.backup_status(SAFE_ENV, policy_path)
            decision = sre.evaluate_backup_retry_policy(b_info, policy_state)
            if not decision['allowed']:
                _audit(action, 'denied', target=job, reason=decision['reason'])
                return {
                    'id': job,
                    'action': action,
                    'status': 'denied',
                    'reason': decision['reason'],
                    'escalate_to_owner': decision['escalate_to_owner'],
                    'retries_in_window': decision['retries_in_window'],
                    'retry_limit': decision['retry_limit'],
                }
            policy_state['backup_retries'] = [
                t for t in policy_state.get('backup_retries', [])
                if isinstance(t, (int, float)) and t >= time.time() - sre.BACKUP_RETRY_WINDOW_SECONDS
            ] + [time.time()]
            sre.save_policy_state(policy_path, policy_state)

        elif action == 'service-restart':
            service = req['service']
            policy_state = sre.load_policy_state(policy_path)
            containers = sre.inspect_containers(SAFE_ENV)
            decision = sre.evaluate_service_restart_policy(service, containers.get(service, {}), policy_state)
            if not decision['allowed']:
                _audit(action, 'denied', target=service + ':' + job, reason=decision['reason'])
                return {
                    'id': job,
                    'action': action,
                    'service': service,
                    'status': 'denied',
                    'reason': decision['reason'],
                    'escalate_to_owner': decision['escalate_to_owner'],
                    'restarts_last_24h': decision['restarts_last_24h'],
                    'daily_limit': decision['daily_limit'],
                }
            restarts = policy_state.setdefault('service_restarts', {})
            restarts[service] = [
                t for t in restarts.get(service, [])
                if isinstance(t, (int, float)) and t >= time.time() - 24 * 3600
            ] + [time.time()]
            sre.save_policy_state(policy_path, policy_state)

        data = dict(
            req,
            status='queued',
            started_epoch=time.time(),
            started_at=datetime.datetime.now(datetime.timezone.utc).isoformat(),
        )
        save(path, data)
        active.write_text(job)
        try:
            _spawn_worker(job, action)
        except Exception:
            data.update(status='failed', exit_code=1)
            save(path, data)
            _audit(action, 'failed', target=job, reason='worker_spawn_failed')
            raise
        _audit(action, 'queued', target=job)
        return public(data)


def _verify_root_owned(paths):
    for path in paths:
        stat = path.stat()
        if stat.st_uid != 0 or stat.st_mode & 0o022:
            raise PermissionError('Approved runtime must be root-owned and non-writable by deploy user')


def worker(job):
    if os.geteuid() != 0 or not valid(job, HEX24):
        raise PermissionError('Invalid worker')
    data = read(job)
    action = data['action']
    data.update(status='running')
    save(JOBS / (job + '.json'), data)
    log_path = JOBS / (job + '.log')
    code = 1

    if action in ('deploy', 'rollback'):
        approved = RUNTIME.resolve()
        _verify_root_owned([approved, approved / 'public-release.py', approved / 'mvp-upgrade.py'])
        environment = dict(SAFE_ENV, QORBAA_DEPLOY_KIT=str(approved), QORBAA_EXPECTED_SHA=data['sha'], PYTHONUNBUFFERED='1')
        command = 'deploy' if action == 'deploy' else 'rollback'
        try:
            with log_path.open('wb') as log:
                code = subprocess.run(
                    ['/usr/bin/python3', '-I', str(approved / 'public-release.py'), command],
                    env=environment,
                    stdout=log,
                    stderr=log,
                ).returncode
        finally:
            report = approved / 'mvp/LAST-REPORT.json'
            if report.exists():
                try:
                    summary = json.loads(report.read_text())
                    commit = summary.get('commit')
                    if valid(commit, HEX40):
                        data['deployed_commit'] = commit
                    if isinstance(summary.get('migrations'), int):
                        data['migrations'] = summary['migrations']
                    if code != 0 and isinstance(summary.get('stage'), str):
                        data['stage'] = summary['stage']
                    if code != 0 and isinstance(summary.get('exception'), str):
                        data['exception'] = summary['exception']
                except (ValueError, OSError):
                    pass
            data.update(
                status='succeeded' if code == 0 else 'failed',
                exit_code=code,
                finished_at=datetime.datetime.now(datetime.timezone.utc).isoformat(),
            )
            if code != 0:
                try:
                    diag = sre.diagnose_deploy(data, log_path, approved)
                    data['stage'] = diag.get('stage', data.get('stage', 'unknown'))
                    data['error_class'] = diag.get('error_class', 'unknown_failure')
                except Exception:
                    pass
            save(JOBS / (job + '.json'), data)
            _audit(action, data['status'], target=job, error_class=data.get('error_class'))
        # No raw deployment/test logs, environment values or credentials leave Oracle.
        return code

    if action == 'backup-retry':
        try:
            code = sre.run_backup_retry(SAFE_ENV, log_path)
        finally:
            data.update(
                status='succeeded' if code == 0 else 'failed',
                exit_code=code,
                summary='Scheduled backup service retry completed.' if code == 0 else 'Scheduled backup service retry failed; escalate to owner.',
                error_class='none' if code == 0 else 'backup_retry_failed',
                finished_at=datetime.datetime.now(datetime.timezone.utc).isoformat(),
            )
            save(JOBS / (job + '.json'), data)
            _audit(action, data['status'], target=job, error_class=data.get('error_class'))
        return code

    if action == 'service-restart':
        service = data['service']
        approved = RUNTIME.resolve()
        _verify_root_owned([approved, approved / 'compose.yaml'])
        try:
            code = sre.run_service_restart(service, approved, SAFE_ENV, log_path)
        finally:
            data.update(
                status='succeeded' if code == 0 else 'failed',
                exit_code=code,
                summary=f'Service {service} restarted.' if code == 0 else f'Service {service} restart failed; escalate to owner.',
                error_class='none' if code == 0 else 'service_restart_failed',
                finished_at=datetime.datetime.now(datetime.timezone.utc).isoformat(),
            )
            save(JOBS / (job + '.json'), data)
            _audit(action, data['status'], target=service + ':' + job, error_class=data.get('error_class'))
        return code

    raise ValueError('Unsupported worker action')


def ssh():
    try:
        req = parse_command(os.environ.get('SSH_ORIGINAL_COMMAND', ''))
    except (ValueError, TypeError):
        raise SystemExit('Only the approved deployment protocol is available.')
    result = subprocess.run(
        ['/usr/bin/sudo', '-n', '--', '/usr/local/sbin/qorbaa-deploy-control'],
        input=json.dumps(req).encode(),
        env={'PATH': SAFE_ENV['PATH'], 'LANG': 'C.UTF-8'},
    )
    raise SystemExit(result.returncode)


if __name__ == '__main__':
    try:
        if sys.argv[1:] == ['ssh']:
            ssh()
        elif sys.argv[1:] == ['control']:
            if sys.stdin.isatty():
                raise ValueError('JSON request required')
            payload = sys.stdin.buffer.read(2049)
            if len(payload) > 2048:
                raise ValueError('Request too large')
            print(json.dumps(control(json.loads(payload))))
        elif len(sys.argv) == 3 and sys.argv[1] == 'worker':
            raise SystemExit(worker(sys.argv[2]))
        else:
            raise ValueError('Unsupported invocation')
    except Exception as error:
        print(json.dumps({'status': 'rejected', 'reason': type(error).__name__}))
        raise SystemExit(1)
