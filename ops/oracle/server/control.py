#!/usr/bin/env python3
"""Small, root-installed control plane; stdin JSON, no arbitrary commands/paths.

Enforces two physically separate host channels:
- deploy role (qorbaa-deploy -> qorbaa-deploy-control): deploy, rollback, status, storage-status
- sre role (qorbaa-sre -> qorbaa-sre-control): bounded D-056 read-only and policy-gated SRE actions only
"""
import datetime, fcntl, hashlib, importlib.util, json, os, pathlib, re, shlex, stat, subprocess, sys, time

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
STATE_CHANGING_ACTIONS = frozenset({'deploy', 'rollback', 'backup-retry', 'service-restart'})
REMEDIATION_OPT_IN = {
    'backup-retry': 'sre-backup-retry.enabled',
    'service-restart': 'sre-service-restart.enabled',
}
ROLE_ACTIONS = {
    'deploy': frozenset({'deploy', 'rollback', 'status', 'storage-status'}),
    'sre': frozenset({
        'storage-status', 'service-status', 'backup-status', 'restore-test-status',
        'status', 'deploy-diagnose', 'job-result', 'backup-retry', 'service-restart',
    }),
}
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


def _enforce_role(action, role):
    if role is None:
        return
    allowed = ROLE_ACTIONS.get(role)
    if allowed is None:
        raise PermissionError('Unknown control plane role')
    if action not in allowed:
        if role == 'sre' and action in ('deploy', 'rollback'):
            raise PermissionError('Action requires owner deployment channel')
        raise PermissionError('Action is not permitted for role ' + role)


def parse_command(command, role=None):
    if not isinstance(command, str) or any(ch in command for ch in ('\n', '\r', '\0')):
        raise ValueError('Only the approved deployment and SRE commands are allowed')
    parts = shlex.split(command)
    req = None
    if len(parts) == 1 and parts[0] in READONLY_NOARG_ACTIONS:
        req = {'action': parts[0]}
    elif len(parts) == 2 and parts[0] == 'status' and valid(parts[1], HEX24):
        req = {'action': 'status', 'id': parts[1]}
    elif len(parts) == 2 and parts[0] in JOB_READ_ACTIONS and valid_job_ref(parts[1]):
        req = {'action': parts[0], 'id': parts[1]}
    elif len(parts) == 2 and parts[0] == 'backup-retry' and valid(parts[1], HEX24):
        req = {'action': 'backup-retry', 'id': parts[1]}
    elif len(parts) == 3 and parts[0] == 'service-restart' and parts[1] in RESTARTABLE_SERVICES and valid(parts[2], HEX24):
        req = {'action': 'service-restart', 'service': parts[1], 'id': parts[2]}
    elif len(parts) == 3 and parts[0] in ('deploy', 'rollback') and valid(parts[1], HEX40) and valid(parts[2], HEX24):
        req = {'action': parts[0], 'sha': parts[1], 'id': parts[2]}
    if req is None:
        raise ValueError('Only the approved deployment and SRE commands are allowed')
    _enforce_role(req['action'], role)
    return req


def validate_request(req, role=None):
    if not isinstance(req, dict):
        raise ValueError('Invalid request')
    action = req.get('action')
    ok = False
    if action in READONLY_NOARG_ACTIONS and set(req) == {'action'}:
        ok = True
    elif action == 'status' and set(req) == {'action', 'id'} and valid(req['id'], HEX24):
        ok = True
    elif action in JOB_READ_ACTIONS and set(req) == {'action', 'id'} and valid_job_ref(req['id']):
        ok = True
    elif action == 'backup-retry' and set(req) == {'action', 'id'} and valid(req['id'], HEX24):
        ok = True
    elif action == 'service-restart' and set(req) == {'action', 'service', 'id'} and req['service'] in RESTARTABLE_SERVICES and valid(req['id'], HEX24):
        ok = True
    elif action in ('deploy', 'rollback') and set(req) == {'action', 'id', 'sha'} and valid(req['id'], HEX24) and valid(req['sha'], HEX40):
        ok = True
    if not ok:
        raise ValueError('Invalid request')
    _enforce_role(action, role)
    return req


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
        state = result.stdout.strip()
        if state in ('active', 'activating', 'reloading', 'deactivating'):
            return True
        if state in ('inactive', 'failed') and result.returncode in (0, 3):
            return False
        if state == 'unknown' and result.returncode in (3, 4):
            return False
        # Fail closed when systemd returns an unexpected exit code or state.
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


def remediation_enabled(action):
    """Fail-closed server-side opt-in gate (strict root-owned 0600): DISABLED by default."""
    filename = REMEDIATION_OPT_IN.get(action)
    if not filename:
        return False
    flag = BASE / filename
    if not flag.is_file() or flag.is_symlink():
        return False
    try:
        st = flag.stat()
        if os.name == 'posix' and (st.st_uid != 0 or stat.S_IMODE(st.st_mode) != 0o600):
            return False
    except OSError:
        return False
    return True


def _audit(action, outcome, target=None, reason=None, error_class=None, role=None, required=False):
    """Record control-plane audit entry; fail-closed (raises OSError) when required=True."""
    try:
        sre.append_audit(
            BASE / 'audit.jsonl',
            action,
            outcome,
            target=target,
            reason=reason,
            error_class=error_class,
            role=role,
        )
    except OSError:
        if required:
            raise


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


def control(req, role=None):
    if os.geteuid() != 0:
        raise PermissionError('Root control must be invoked via the exact sudo rule')
    req = validate_request(req, role=role)
    action = req['action']

    if action == 'storage-status':
        result = storage_status()
        _audit(action, result.get('status', 'unknown'), role=role)
        return result

    if action == 'service-status':
        result = sre.service_status(storage_status, SAFE_ENV)
        result['service_restart_enabled'] = remediation_enabled('service-restart')
        _audit(action, result.get('status', 'unknown'), role=role)
        return result

    if action == 'backup-status':
        result = sre.backup_status(SAFE_ENV, BASE / 'sre-policy.json')
        result['backup_retry_enabled'] = remediation_enabled('backup-retry')
        _audit(action, result.get('status', 'unknown'), role=role)
        return result

    if action == 'restore-test-status':
        result = sre.restore_test_status(SAFE_ENV)
        _audit(action, result.get('status', 'unknown'), role=role)
        return result

    if action in JOB_READ_ACTIONS:
        actions_filter = ('deploy', 'rollback') if action == 'deploy-diagnose' else None
        job = _resolve_job_id(req['id'], actions_filter=actions_filter)
        if not job:
            _audit(action, 'unknown', target=req['id'], role=role)
            return {'id': req['id'], 'status': 'unknown'}
        path = JOBS / (job + '.json')
        if not path.exists():
            _audit(action, 'unknown', target=job, role=role)
            return {'id': job, 'status': 'unknown'}
        data = _reconcile_crashed_job(job, path, read(job))
        if action == 'deploy-diagnose' and data.get('action') not in ('deploy', 'rollback'):
            _audit(action, 'rejected', target=job, reason='not_a_deploy_job', role=role)
            raise ValueError('Target job is not a deployment or rollback job')
        log_path = JOBS / (job + '.log')
        if action == 'deploy-diagnose':
            result = sre.diagnose_deploy(data, log_path, RUNTIME)
        else:
            result = sre.job_result(data, log_path, RUNTIME)
        _audit(action, result.get('status', 'unknown'), target=job, error_class=result.get('error_class'), role=role)
        return result

    job = req['id']
    path = JOBS / (job + '.json')
    if action == 'status':
        if not path.exists():
            _audit(action, 'unknown', target=job, role=role)
            return {'id': job, 'status': 'unknown'}
        data = _reconcile_crashed_job(job, path, read(job))
        _audit(action, data.get('status', 'unknown'), target=job, role=role)
        return public(data)

    # All state-changing actions require mandatory durable audit logging (fail-closed).
    with (BASE / 'control.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if path.exists():
            existing = read(job)
            if existing.get('action') != action or existing.get('sha') != req.get('sha') or existing.get('service') != req.get('service'):
                _audit(action, 'rejected', target=job, reason='request_id_collision', role=role, required=True)
                raise ValueError('Request id collision')
            _audit(action, existing.get('status', 'unknown'), target=job, reason='idempotent_replay', role=role)
            return public(existing)

        for marker_name, marker_action in (('active', 'deploy'), ('active-sre', 'backup-retry')):
            marker = BASE / marker_name
            if marker.exists():
                previous = marker.read_text().strip()
                if valid(previous, HEX24) and unit_active(previous, marker_action):
                    _audit(action, 'busy', target=job, reason='active_' + previous, role=role, required=True)
                    return {'status': 'busy', 'id': previous}

        policy_path = BASE / 'sre-policy.json'
        policy_state_to_save = None
        if action in REMEDIATION_OPT_IN and not remediation_enabled(action):
            audit_target = (req['service'] + ':' + job) if action == 'service-restart' else job
            _audit(action, 'disabled', target=audit_target, reason='remediation_disabled_by_default', role=role, required=True)
            disabled_resp = {
                'id': job,
                'action': action,
                'status': 'denied',
                'reason': 'remediation_disabled_by_default',
                'escalate_to_owner': True,
            }
            if action == 'service-restart':
                disabled_resp['service'] = req['service']
            return disabled_resp

        if action == 'backup-retry':
            policy_state = sre.load_policy_state(policy_path, strict=True)
            b_info = sre.backup_status(SAFE_ENV, policy_path)
            decision = sre.evaluate_backup_retry_policy(b_info, policy_state)
            if not decision['allowed']:
                _audit(action, 'denied', target=job, reason=decision['reason'], role=role, required=True)
                denied_resp = {
                    'id': job,
                    'action': action,
                    'status': 'denied',
                    'reason': decision['reason'],
                    'escalate_to_owner': decision['escalate_to_owner'],
                    'retries_in_window': decision['retries_in_window'],
                    'retry_limit': decision['retry_limit'],
                }
                if 'qualification_failures' in decision:
                    denied_resp['qualification_failures'] = decision['qualification_failures']
                return denied_resp
            policy_state['backup_retries'] = [
                t for t in policy_state.get('backup_retries', [])
                if isinstance(t, (int, float)) and t >= time.time() - sre.BACKUP_RETRY_WINDOW_SECONDS
            ] + [time.time()]
            policy_state_to_save = policy_state

        elif action == 'service-restart':
            service = req['service']
            policy_state = sre.load_policy_state(policy_path, strict=True)
            containers = sre.inspect_containers(SAFE_ENV, policy_state=policy_state)
            decision = sre.evaluate_service_restart_policy(service, containers.get(service, {}), policy_state)
            if not decision['allowed']:
                _audit(action, 'denied', target=service + ':' + job, reason=decision['reason'], role=role, required=True)
                return {
                    'id': job,
                    'action': action,
                    'service': service,
                    'status': 'denied',
                    'reason': decision['reason'],
                    'escalate_to_owner': decision['escalate_to_owner'],
                    'incident_layer1_restarts': decision['incident_layer1_restarts'],
                    'required_layer1_failures': decision['required_layer1_failures'],
                    'restarts_last_24h': decision['restarts_last_24h'],
                    'daily_limit': decision['daily_limit'],
                }
            restarts = policy_state.setdefault('service_restarts', {})
            restarts[service] = [
                t for t in restarts.get(service, [])
                if isinstance(t, (int, float)) and t >= time.time() - 24 * 3600
            ] + [time.time()]
            policy_state_to_save = policy_state

        # Mandatory fail-closed audit BEFORE persisting state or spawning any worker.
        audit_target = (req['service'] + ':' + job) if action == 'service-restart' else job
        _audit(action, 'queued', target=audit_target, role=role, required=True)

        if policy_state_to_save is not None:
            sre.save_policy_state(policy_path, policy_state_to_save)

        data = dict(
            req,
            status='queued',
            started_epoch=time.time(),
            started_at=datetime.datetime.now(datetime.timezone.utc).isoformat(),
        )
        save(path, data)
        # Keep BASE/active exclusively for deploy/rollback so installed image-maintenance.py stays compatible.
        marker = BASE / ('active-sre' if action in REMEDIATION_OPT_IN else 'active')
        marker.write_text(job)
        try:
            _spawn_worker(job, action)
        except Exception:
            data.update(status='failed', exit_code=1)
            save(path, data)
            _audit(action, 'failed', target=audit_target, reason='worker_spawn_failed', role=role)
            raise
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
            run_id = sre.extract_run_id_from_job_log(log_path)
            if run_id:
                data['run_id'] = run_id
            # Only read LAST-REPORT.json when strictly bound to this job's run_id (or on success commit/migrations).
            strict_report = sre._read_last_report_strict(approved, run_id) if run_id else None
            if strict_report:
                if code != 0 and isinstance(strict_report.get('stage'), str):
                    data['stage'] = strict_report['stage']
                if code != 0 and isinstance(strict_report.get('exception'), str):
                    data['exception'] = strict_report['exception']
            if code == 0:
                report_path = approved / 'mvp/LAST-REPORT.json'
                if report_path.is_file() and not report_path.is_symlink():
                    try:
                        started_epoch = float(data.get('started_epoch') or 0)
                        if report_path.stat().st_mtime >= started_epoch:
                            summary = json.loads(report_path.read_text())
                            commit = summary.get('commit')
                            if valid(commit, HEX40) and (action == 'rollback' or commit == data.get('sha')):
                                data['deployed_commit'] = commit
                                if isinstance(summary.get('migrations'), int):
                                    data['migrations'] = summary['migrations']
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
            _audit(action, data['status'], target=job, error_class=data.get('error_class'), role='deploy', required=True)
        # No raw deployment/test logs, environment values or credentials leave Oracle.
        return code

    if action == 'backup-retry':
        if not remediation_enabled('backup-retry'):
            data.update(
                status='failed',
                exit_code=1,
                summary='Scheduled backup retry revoked before execution.',
                error_class='backup_retry_failed',
                finished_at=datetime.datetime.now(datetime.timezone.utc).isoformat(),
            )
            save(JOBS / (job + '.json'), data)
            _audit(action, 'disabled', target=job, reason='remediation_revoked', role='sre', required=True)
            return 1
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
            _audit(action, data['status'], target=job, error_class=data.get('error_class'), role='sre', required=True)
        return code

    if action == 'service-restart':
        service = data['service']
        if not remediation_enabled('service-restart'):
            data.update(
                status='failed',
                exit_code=1,
                summary='Allow-listed service restart revoked before execution.',
                error_class='service_restart_failed',
                finished_at=datetime.datetime.now(datetime.timezone.utc).isoformat(),
            )
            save(JOBS / (job + '.json'), data)
            _audit(action, 'disabled', target=service + ':' + job, reason='remediation_revoked', role='sre', required=True)
            return 1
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
            _audit(action, data['status'], target=service + ':' + job, error_class=data.get('error_class'), role='sre', required=True)
        return code

    raise ValueError('Unsupported worker action')


def ssh(role='deploy'):
    try:
        req = parse_command(os.environ.get('SSH_ORIGINAL_COMMAND', ''), role=role)
    except (ValueError, TypeError, PermissionError):
        raise SystemExit('Only the approved control protocol for this channel is available.')
    target_bin = '/usr/local/sbin/qorbaa-sre-control' if role == 'sre' else '/usr/local/sbin/qorbaa-deploy-control'
    result = subprocess.run(
        ['/usr/bin/sudo', '-n', '--', target_bin],
        input=json.dumps(req).encode(),
        env={'PATH': SAFE_ENV['PATH'], 'LANG': 'C.UTF-8'},
    )
    raise SystemExit(result.returncode)


if __name__ == '__main__':
    try:
        if sys.argv[1:] == ['ssh']:
            ssh(role='deploy')
        elif sys.argv[1:] == ['ssh-sre']:
            ssh(role='sre')
        elif sys.argv[1:] == ['control']:
            if sys.stdin.isatty():
                raise ValueError('JSON request required')
            payload = sys.stdin.buffer.read(2049)
            if len(payload) > 2048:
                raise ValueError('Request too large')
            print(json.dumps(control(json.loads(payload), role='deploy')))
        elif sys.argv[1:] == ['control-sre']:
            if sys.stdin.isatty():
                raise ValueError('JSON request required')
            payload = sys.stdin.buffer.read(2049)
            if len(payload) > 2048:
                raise ValueError('Request too large')
            print(json.dumps(control(json.loads(payload), role='sre')))
        elif len(sys.argv) == 3 and sys.argv[1] == 'worker':
            raise SystemExit(worker(sys.argv[2]))
        else:
            raise ValueError('Unsupported invocation')
    except Exception as error:
        print(json.dumps({'status': 'rejected', 'reason': type(error).__name__}))
        raise SystemExit(1)
