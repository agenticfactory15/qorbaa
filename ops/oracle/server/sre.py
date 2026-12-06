#!/usr/bin/env python3
"""Bounded SRE diagnostic and policy-gated remediation operations for Qorbaa (D-056).

All operations are fixed and predefined: no arbitrary shell commands, no arbitrary file paths,
no arbitrary systemd units or Docker containers, and no raw logs or personal data exported.
"""
import datetime
import http.client
import importlib.util
import json
import os
import pathlib
import re
import shutil
import socket
import ssl
import subprocess
import time

_SCRUB_SPEC = importlib.util.spec_from_file_location(
    'qorbaa_scrub', pathlib.Path(__file__).resolve().with_name('scrub.py')
)
scrub = importlib.util.module_from_spec(_SCRUB_SPEC)
_SCRUB_SPEC.loader.exec_module(scrub)

PROJECT = 'qorbaa-pilot'
DOCKER = ['/usr/bin/docker', '--host=unix:///var/run/docker.sock']
SYSTEMCTL = '/usr/bin/systemctl'

MONITORED_SERVICES = ('api', 'web', 'db')
RESTARTABLE_SERVICES = ('api', 'web')  # Database restarts require owner approval (D-056).
MONITORED_UNITS = (
    'caddy.service',
    'qorbaa-storage.timer',
    'qorbaa-backup.timer',
    'qorbaa-restore-test.timer',
)
BACKUP_SERVICE = 'qorbaa-backup.service'
BACKUP_TIMER = 'qorbaa-backup.timer'
RESTORE_TEST_SERVICE = 'qorbaa-restore-test.service'
RESTORE_TEST_TIMER = 'qorbaa-restore-test.timer'
BACKUP_ENV_FILE = pathlib.Path('/etc/qorbaa/backup.env')
DEPLOY_STATE_DIR = pathlib.Path('/opt/qurba/.deploy/mvp-upgrade')

RUN_ID_RE = re.compile(r'[0-9]{8}T[0-9]{6}Z-[0-9a-f]{4}')
STAGE_RE = re.compile(r'[a-z0-9-]+')
MAX_LOG_READ_BYTES = 128 * 1024

# D-056 / AGENT-OPS.md §4 policy bounds
BACKUP_AGENT_RETRY_LIMIT = 1
BACKUP_RETRY_WINDOW_SECONDS = 24 * 3600
RESTART_MIN_LAYER1_FAILURES = 2
RESTART_COOLDOWN_SECONDS = 15 * 60
RESTART_DAILY_LIMIT = 2

_OPS_CLI_WRAPPER = (
    'const fs=require("fs"),{spawnSync}=require("child_process");'
    'process.env.DATABASE_URL="postgresql://qorbaa_pilot:"+encodeURIComponent('
    'fs.readFileSync("/run/secrets/db_password","utf8").trim())+"@"+'
    '(process.env.DB_HOST||"db")+":5432/"+(process.env.DB_NAME||"qorbaa_pilot");'
    'process.exit(spawnSync(process.execPath,["dist/ops/ops-cli.js","status"],'
    '{stdio:"inherit",env:process.env}).status??1)'
)


def _now_iso():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def _read_tail(path, max_bytes=MAX_LOG_READ_BYTES):
    path = pathlib.Path(path)
    if not path.is_file() or path.is_symlink():
        return ''
    with path.open('rb') as handle:
        handle.seek(0, os.SEEK_END)
        size = handle.tell()
        if size > max_bytes:
            handle.seek(size - max_bytes)
        else:
            handle.seek(0)
        return handle.read().decode('utf-8', errors='replace')


def _safe_stage_log_path(state_dir, run_id, stage_name):
    """Resolve <state_dir>/<run_id>/<stage>.log strictly inside state_dir; never accept arbitrary paths."""
    if not (isinstance(run_id, str) and RUN_ID_RE.fullmatch(run_id)):
        return None
    if not (isinstance(stage_name, str) and STAGE_RE.fullmatch(stage_name)):
        return None
    base = pathlib.Path(state_dir).resolve()
    run_dir = base / run_id
    if not run_dir.is_dir() or run_dir.is_symlink():
        return None
    candidate = run_dir / (stage_name + '.log')
    if not candidate.is_file() or candidate.is_symlink():
        return None
    try:
        resolved = candidate.resolve()
        if resolved.parent != run_dir.resolve() or resolved.parent.parent != base:
            return None
    except OSError:
        return None
    return resolved


def _extract_run_and_stage_from_job_log(job_log_text):
    """Extract the last recorded stage, run id, and exception from a deploy job log."""
    last_stage = None
    run_id = None
    exception_name = None
    for line in job_log_text.splitlines():
        stripped = line.strip()
        if stripped.startswith('STAGE: '):
            cand = stripped[7:].strip()
            if STAGE_RE.fullmatch(cand):
                last_stage = cand
        elif stripped.startswith('RUN: '):
            cand = stripped[5:].strip()
            if STAGE_RE.fullmatch(cand):
                last_stage = cand
        elif 'Protected evidence:' in stripped:
            match = re.search(r'[\\/]([0-9]{8}T[0-9]{6}Z-[0-9a-f]{4})\b', stripped)
            if match:
                run_id = match.group(1)
            exc = re.search(r'UPGRADE STOPPED:\s*([A-Za-z0-9_]+Error|AssertionError|RuntimeError)', stripped)
            if exc:
                exception_name = exc.group(1)
    return run_id, last_stage, exception_name


def _read_last_report_if_matching(runtime_dir, expected_run_id=None):
    report_path = pathlib.Path(runtime_dir) / 'mvp' / 'LAST-REPORT.json'
    if not report_path.is_file() or report_path.is_symlink():
        return None
    try:
        data = json.loads(report_path.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    evidence = data.get('evidence') or ''
    match = re.search(r'[\\/]([0-9]{8}T[0-9]{6}Z-[0-9a-f]{4})\Z', str(evidence))
    report_run_id = match.group(1) if match else None
    if expected_run_id and report_run_id and report_run_id != expected_run_id:
        return None
    return data, report_run_id


def diagnose_deploy(job_data, job_log_path, runtime_dir, state_dir=None):
    """Diagnose a deployment or rollback job with deterministic stage, error class, and scrubbed excerpt."""
    state_dir = DEPLOY_STATE_DIR if state_dir is None else state_dir
    job_id = str(job_data.get('id', 'unknown'))
    salt = 'deploy-' + job_id
    job_log_text = _read_tail(job_log_path) if job_log_path else ''
    run_id, log_stage, log_exception = _extract_run_and_stage_from_job_log(job_log_text)

    report_pair = _read_last_report_if_matching(runtime_dir, expected_run_id=run_id)
    report = report_pair[0] if report_pair else {}
    if not run_id and report_pair and report_pair[1]:
        run_id = report_pair[1]

    stage = None
    for candidate in (job_data.get('stage'), report.get('stage'), log_stage):
        if isinstance(candidate, str) and STAGE_RE.fullmatch(candidate):
            stage = candidate
            break
    exception_name = None
    for candidate in (job_data.get('exception'), report.get('exception'), log_exception):
        if isinstance(candidate, str) and re.fullmatch(r'[A-Za-z0-9_]{1,64}', candidate):
            exception_name = candidate
            break

    status = job_data.get('status', 'unknown')
    base_result = {
        'id': job_id,
        'action': job_data.get('action'),
        'sha': job_data.get('sha'),
        'status': status,
        'started_at': job_data.get('started_at'),
        'finished_at': job_data.get('finished_at'),
        'exit_code': job_data.get('exit_code'),
        'raw_logs_withheld': True,
    }
    if 'deployed_commit' in job_data:
        base_result['deployed_commit'] = job_data['deployed_commit']
    if 'migrations' in job_data:
        base_result['migrations'] = job_data['migrations']

    if status == 'succeeded':
        base_result.update({
            'stage': 'complete',
            'error_class': 'none',
            'summary': 'Deployment completed successfully.',
            'owner_approval_required': False,
            'scrubbed_excerpt': scrub.extract_relevant_lines(job_log_text, max_lines=10, salt=salt),
        })
        return base_result

    if status in ('queued', 'running'):
        base_result.update({
            'stage': stage or 'in-progress',
            'error_class': 'none',
            'summary': 'Operation is still in progress.',
            'owner_approval_required': False,
            'scrubbed_excerpt': scrub.extract_relevant_lines(job_log_text, max_lines=10, salt=salt),
        })
        return base_result

    stage_log_text = ''
    stage_log_path = _safe_stage_log_path(state_dir, run_id, stage) if (run_id and stage) else None
    if stage_log_path is not None:
        stage_log_text = _read_tail(stage_log_path)

    classification = scrub.classify_deploy_failure(
        stage=stage,
        exception_name=exception_name,
        stage_log_text=stage_log_text,
        job_log_text=job_log_text,
    )
    excerpt_source = stage_log_text if stage_log_text.strip() else job_log_text
    excerpt = scrub.extract_relevant_lines(excerpt_source, max_lines=20, salt=salt)
    if stage_log_text.strip() and job_log_text.strip() and len(excerpt) < 20:
        job_lines = scrub.extract_relevant_lines(job_log_text, max_lines=20 - len(excerpt), salt=salt)
        for line in job_lines:
            if line not in excerpt:
                excerpt.append(line)

    base_result.update({
        'stage': classification['stage'],
        'error_class': classification['error_class'],
        'exception': exception_name or 'UnknownError',
        'application_code_modified': bool(report.get('application_code_modified', False)),
        'summary': scrub.scrub_line(classification['summary'], salt=salt),
        'remediation_hint': scrub.scrub_line(classification['remediation_hint'], salt=salt),
        'owner_approval_required': bool(classification['owner_approval_required']),
        'scrubbed_excerpt': excerpt,
    })
    return base_result


def job_result(job_data, job_log_path, runtime_dir, state_dir=None):
    """Return scrubbed execution results for any control-plane job."""
    state_dir = DEPLOY_STATE_DIR if state_dir is None else state_dir
    action = job_data.get('action')
    if action in ('deploy', 'rollback'):
        return diagnose_deploy(job_data, job_log_path, runtime_dir, state_dir=state_dir)
    job_id = str(job_data.get('id', 'unknown'))
    salt = 'job-' + job_id
    raw_log = _read_tail(job_log_path) if job_log_path else ''
    result = {
        'id': job_id,
        'action': action,
        'status': job_data.get('status', 'unknown'),
        'started_at': job_data.get('started_at'),
        'finished_at': job_data.get('finished_at'),
        'exit_code': job_data.get('exit_code'),
        'raw_logs_withheld': True,
        'scrubbed_excerpt': scrub.extract_relevant_lines(raw_log, max_lines=15, salt=salt),
    }
    if 'service' in job_data:
        result['service'] = job_data['service']
    if 'summary' in job_data:
        result['summary'] = scrub.scrub_line(str(job_data['summary']), salt=salt)
    if 'error_class' in job_data:
        result['error_class'] = job_data['error_class']
    return result


def _run_cmd(args, safe_env, timeout=20):
    try:
        return subprocess.run(
            [str(a) for a in args],
            env=safe_env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=timeout,
        )
    except (OSError, subprocess.SubprocessError):
        return None


def _systemctl_show(unit, safe_env):
    props = ('ActiveState', 'SubState', 'UnitFileState', 'Result', 'ExecMainExitTimestamp')
    res = _run_cmd(
        [SYSTEMCTL, 'show', unit, '--property=' + ','.join(props)],
        safe_env=safe_env,
        timeout=10,
    )
    if res is None or res.returncode != 0:
        return {'unit': unit, 'status': 'unavailable'}
    parsed = {}
    for line in res.stdout.splitlines():
        k, sep, v = line.partition('=')
        if sep and k in props:
            parsed[k] = v.strip()
    return {
        'unit': unit,
        'active_state': parsed.get('ActiveState', 'unknown'),
        'sub_state': parsed.get('SubState', 'unknown'),
        'unit_file_state': parsed.get('UnitFileState', 'unknown'),
        'result': parsed.get('Result', 'unknown'),
        'last_exit_at': parsed.get('ExecMainExitTimestamp') or None,
    }


def inspect_containers(safe_env):
    """Inspect only the fixed Qorbaa Compose containers; never export env, mounts, or IPs."""
    containers = {}
    for service in MONITORED_SERVICES:
        ps = _run_cmd(
            DOCKER + [
                'ps', '-a', '-q',
                '--filter', 'label=com.docker.compose.project=' + PROJECT,
                '--filter', 'label=com.docker.compose.service=' + service,
            ],
            safe_env=safe_env,
            timeout=10,
        )
        if ps is None or ps.returncode != 0:
            containers[service] = {'state': 'unavailable', 'running': False, 'health': 'unknown', 'restart_count': 0}
            continue
        cids = [c for c in ps.stdout.splitlines() if c.strip()]
        if not cids:
            containers[service] = {'state': 'missing', 'running': False, 'health': 'none', 'restart_count': 0}
            continue
        insp = _run_cmd(DOCKER + ['inspect', cids[0]], safe_env=safe_env, timeout=10)
        if insp is None or insp.returncode != 0:
            containers[service] = {'state': 'unavailable', 'running': False, 'health': 'unknown', 'restart_count': 0}
            continue
        try:
            info = json.loads(insp.stdout)[0]
        except (ValueError, IndexError, KeyError, TypeError):
            containers[service] = {'state': 'unavailable', 'running': False, 'health': 'unknown', 'restart_count': 0}
            continue
        state = info.get('State') or {}
        health = (state.get('Health') or {}).get('Status') or 'none'
        containers[service] = {
            'state': str(state.get('Status', 'unknown')),
            'running': bool(state.get('Running', False)),
            'health': str(health),
            'restart_count': int(info.get('RestartCount', 0) or 0),
            'oom_killed': bool(state.get('OOMKilled', False)),
            'exit_code': int(state.get('ExitCode', 0) or 0),
            'started_at': state.get('StartedAt') or None,
        }
    return containers


def _host_resources(storage_status_fn):
    resources = {}
    try:
        l1, l5, l15 = os.getloadavg()
        resources['load_avg'] = [round(l1, 2), round(l5, 2), round(l15, 2)]
    except (OSError, AttributeError):
        resources['load_avg'] = None

    mem_total = None
    mem_avail = None
    try:
        for line in pathlib.Path('/proc/meminfo').read_text(encoding='utf-8').splitlines():
            if line.startswith('MemTotal:'):
                mem_total = int(line.split()[1]) * 1024
            elif line.startswith('MemAvailable:'):
                mem_avail = int(line.split()[1]) * 1024
    except (OSError, ValueError, IndexError):
        pass
    if mem_total and mem_avail is not None:
        used_pct = round(((mem_total - mem_avail) / mem_total) * 100.0, 1)
        resources['memory'] = {
            'total_bytes': mem_total,
            'available_bytes': mem_avail,
            'used_percent': used_pct,
        }
    else:
        resources['memory'] = None

    try:
        usage = shutil.disk_usage('/')
        used_pct = round(((usage.total - usage.free) / usage.total) * 100.0, 1) if usage.total else 0.0
        resources['disk_root'] = {
            'total_bytes': usage.total,
            'free_bytes': usage.free,
            'used_percent': used_pct,
        }
    except OSError:
        resources['disk_root'] = None

    resources['storage'] = storage_status_fn()
    return resources


def _local_origin_probes():
    probes = {}
    for path in ('/healthz', '/readyz'):
        try:
            conn = http.client.HTTPSConnection('qorbaa.com', 443, context=ssl.create_default_context(), timeout=5)
            conn._create_connection = lambda address, timeout=None, source_address=None: socket.create_connection(('127.0.0.1', 443), timeout, source_address)
            try:
                conn.request('GET', path)
                resp = conn.getresponse()
                body = resp.read(2048)
                entry = {'http_status': resp.status}
                if path == '/readyz' and resp.status == 200:
                    try:
                        parsed = json.loads(body.decode('utf-8', errors='replace'))
                        if isinstance(parsed.get('migrations'), int):
                            entry['migrations'] = parsed['migrations']
                        if isinstance(parsed.get('status'), str):
                            entry['ready_state'] = parsed['status']
                    except ValueError:
                        pass
                probes[path] = entry
            finally:
                conn.close()
        except OSError:
            probes[path] = {'http_status': None, 'error': 'unreachable'}
    return probes


def service_status(storage_status_fn, safe_env):
    """Return bounded status for approved services, containers, probes, and host resources."""
    containers = inspect_containers(safe_env)
    units = {u: _systemctl_show(u, safe_env) for u in MONITORED_UNITS}
    resources = _host_resources(storage_status_fn)
    probes = _local_origin_probes()

    overall = 'ok'
    for svc in MONITORED_SERVICES:
        c = containers[svc]
        if not c.get('running') or c.get('health') == 'unhealthy':
            overall = 'critical'
    if units['caddy.service'].get('active_state') != 'active':
        overall = 'critical'
    if overall == 'ok':
        if probes.get('/readyz', {}).get('http_status') != 200:
            overall = 'degraded'
        elif resources.get('storage', {}).get('status') in ('low', 'stale'):
            overall = 'degraded'
        elif (resources.get('disk_root') or {}).get('used_percent', 0) >= 85.0:
            overall = 'degraded'

    return {
        'status': overall,
        'checked_at': _now_iso(),
        'containers': containers,
        'units': units,
        'probes': probes,
        'resources': resources,
        'restartable_services': list(RESTARTABLE_SERVICES),
    }


def _read_ops_cli_status(safe_env):
    """Reuse existing ops-cli.js status inside the running API container without exposing credentials."""
    ps = _run_cmd(
        DOCKER + [
            'ps', '-q',
            '--filter', 'label=com.docker.compose.project=' + PROJECT,
            '--filter', 'label=com.docker.compose.service=api',
        ],
        safe_env=safe_env,
        timeout=10,
    )
    if ps is None or ps.returncode != 0:
        return None, 'docker_unavailable'
    cids = [c for c in ps.stdout.splitlines() if c.strip()]
    if not cids:
        return None, 'api_not_running'
    res = _run_cmd(
        DOCKER + ['exec', '-i', cids[0], 'node', '-e', _OPS_CLI_WRAPPER],
        safe_env=safe_env,
        timeout=20,
    )
    if res is None or res.returncode != 0:
        return None, 'ops_cli_failed'
    try:
        raw = json.loads(res.stdout)
    except ValueError:
        return None, 'ops_cli_invalid_json'
    if not isinstance(raw, dict):
        return None, 'ops_cli_invalid_json'
    cleaned = {}
    for kind in ('backup', 'offsite', 'restore_test'):
        item = raw.get(kind)
        if isinstance(item, dict):
            cleaned[kind] = {
                'state': item.get('state') if item.get('state') in ('ok', 'late', 'failing', 'never') else 'unknown',
                'lastOk': item.get('lastOk') if isinstance(item.get('lastOk'), str) else None,
                'lastFail': item.get('lastFail') if isinstance(item.get('lastFail'), str) else None,
                'bytes': item.get('bytes') if isinstance(item.get('bytes'), int) else None,
                'tables': item.get('tables') if isinstance(item.get('tables'), int) else None,
            }
        else:
            cleaned[kind] = {'state': 'unknown', 'lastOk': None, 'lastFail': None, 'bytes': None, 'tables': None}
    cleaned['warning'] = bool(raw.get('warning', True))
    return cleaned, 'ok'


def _offsite_configured(env_file=BACKUP_ENV_FILE):
    path = pathlib.Path(env_file)
    if not path.is_file() or path.is_symlink():
        return False
    try:
        for line in path.read_text(encoding='utf-8').splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith('#'):
                continue
            k, sep, v = stripped.partition('=')
            if sep and k.strip() == 'QORBAA_OFFSITE' and v.strip().strip('"\''):
                return True
    except OSError:
        return False
    return False


def load_policy_state(path):
    path = pathlib.Path(path)
    if not path.is_file() or path.is_symlink():
        return {'backup_retries': [], 'service_restarts': {}}
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
        if not isinstance(data, dict):
            return {'backup_retries': [], 'service_restarts': {}}
        return {
            'backup_retries': list(data.get('backup_retries') or []),
            'service_restarts': dict(data.get('service_restarts') or {}),
        }
    except (OSError, ValueError):
        return {'backup_retries': [], 'service_restarts': {}}


def save_policy_state(path, state):
    path = pathlib.Path(path)
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(state), encoding='utf-8')
    try:
        tmp.chmod(0o600)
    except OSError:
        pass
    tmp.replace(path)


def _parse_iso_epoch(ts):
    if not isinstance(ts, str) or not ts:
        return None
    try:
        return datetime.datetime.fromisoformat(ts.replace('Z', '+00:00')).timestamp()
    except ValueError:
        return None


def evaluate_backup_retry_policy(backup_info, policy_state, now=None):
    """D-056 / AGENT-OPS.md §4: allow at most 1 agent retry per failed/late backup window."""
    now = time.time() if now is None else now
    b_state = (backup_info.get('backup') or {}).get('state', 'unknown')
    o_state = (backup_info.get('offsite') or {}).get('state', 'unknown')
    offsite_cfg = bool(backup_info.get('offsite_configured', False))
    svc_result = (backup_info.get('service') or {}).get('result', 'unknown')

    needs_retry = (
        b_state in ('failing', 'late')
        or (offsite_cfg and o_state in ('failing', 'late'))
        or svc_result == 'failed'
    )
    if not needs_retry:
        return {
            'allowed': False,
            'reason': 'backup_healthy_or_not_failed',
            'escalate_to_owner': False,
            'retries_in_window': 0,
            'retry_limit': BACKUP_AGENT_RETRY_LIMIT,
        }

    last_ok_epoch = _parse_iso_epoch((backup_info.get('backup') or {}).get('lastOk'))
    window_start = now - BACKUP_RETRY_WINDOW_SECONDS
    if last_ok_epoch is not None and window_start < last_ok_epoch <= now:
        window_start = last_ok_epoch

    recent = [
        t for t in (policy_state.get('backup_retries') or [])
        if isinstance(t, (int, float)) and t >= window_start
    ]
    if len(recent) >= BACKUP_AGENT_RETRY_LIMIT:
        return {
            'allowed': False,
            'reason': 'retry_limit_reached',
            'escalate_to_owner': True,
            'retries_in_window': len(recent),
            'retry_limit': BACKUP_AGENT_RETRY_LIMIT,
        }
    return {
        'allowed': True,
        'reason': 'eligible',
        'escalate_to_owner': False,
        'retries_in_window': len(recent),
        'retry_limit': BACKUP_AGENT_RETRY_LIMIT,
    }


def evaluate_service_restart_policy(service, container_info, policy_state, now=None):
    """D-056 / AGENT-OPS.md §4: restart only allow-listed unhealthy/crashed services with rate limits."""
    if service not in RESTARTABLE_SERVICES:
        raise ValueError('Service is not eligible for routine agent restart')
    now = time.time() if now is None else now

    running = bool(container_info.get('running', False))
    state = str(container_info.get('state', 'unknown'))
    health = str(container_info.get('health', 'unknown'))
    restarts = int(container_info.get('restart_count', 0) or 0)

    unhealthy = (
        (not running and state in ('exited', 'dead', 'created', 'restarting'))
        or health == 'unhealthy'
        or (state == 'restarting' and restarts >= RESTART_MIN_LAYER1_FAILURES)
        or (restarts >= RESTART_MIN_LAYER1_FAILURES and health != 'healthy')
    )
    if not unhealthy:
        return {
            'allowed': False,
            'reason': 'service_healthy',
            'escalate_to_owner': False,
            'restarts_last_24h': 0,
            'daily_limit': RESTART_DAILY_LIMIT,
        }

    history = [
        t for t in ((policy_state.get('service_restarts') or {}).get(service) or [])
        if isinstance(t, (int, float)) and t >= now - 24 * 3600
    ]
    if history and (now - max(history)) < RESTART_COOLDOWN_SECONDS:
        return {
            'allowed': False,
            'reason': 'restart_cooldown',
            'escalate_to_owner': True,
            'restarts_last_24h': len(history),
            'daily_limit': RESTART_DAILY_LIMIT,
        }
    if len(history) >= RESTART_DAILY_LIMIT:
        return {
            'allowed': False,
            'reason': 'restart_limit_reached',
            'escalate_to_owner': True,
            'restarts_last_24h': len(history),
            'daily_limit': RESTART_DAILY_LIMIT,
        }
    return {
        'allowed': True,
        'reason': 'eligible',
        'escalate_to_owner': False,
        'restarts_last_24h': len(history),
        'daily_limit': RESTART_DAILY_LIMIT,
    }


def backup_status(safe_env, policy_state_path, env_file=None):
    """Return bounded status for daily backup and offsite copy plus agent retry budget."""
    env_file = BACKUP_ENV_FILE if env_file is None else env_file
    ops_data, source_state = _read_ops_cli_status(safe_env)
    svc = _systemctl_show(BACKUP_SERVICE, safe_env)
    timer = _systemctl_show(BACKUP_TIMER, safe_env)
    offsite_cfg = _offsite_configured(env_file)
    backup_rec = (ops_data or {}).get('backup') or {'state': 'unknown', 'lastOk': None, 'lastFail': None, 'bytes': None, 'tables': None}
    offsite_rec = (ops_data or {}).get('offsite') or {'state': 'unknown', 'lastOk': None, 'lastFail': None, 'bytes': None, 'tables': None}

    info = {
        'checked_at': _now_iso(),
        'source_status': source_state,
        'backup': backup_rec,
        'offsite': offsite_rec,
        'offsite_configured': offsite_cfg,
        'service': svc,
        'timer': timer,
    }
    policy = evaluate_backup_retry_policy(info, load_policy_state(policy_state_path))
    info['retry_policy'] = policy
    warning = (
        source_state != 'ok'
        or backup_rec['state'] != 'ok'
        or (offsite_cfg and offsite_rec['state'] != 'ok')
        or svc.get('result') == 'failed'
    )
    info['status'] = 'warning' if warning else 'ok'
    return info


def restore_test_status(safe_env):
    """Return bounded status for monthly throwaway restore tests (read-only; never restores prod)."""
    ops_data, source_state = _read_ops_cli_status(safe_env)
    svc = _systemctl_show(RESTORE_TEST_SERVICE, safe_env)
    timer = _systemctl_show(RESTORE_TEST_TIMER, safe_env)
    rec = (ops_data or {}).get('restore_test') or {'state': 'unknown', 'lastOk': None, 'lastFail': None, 'bytes': None, 'tables': None}
    warning = source_state != 'ok' or rec['state'] != 'ok' or svc.get('result') == 'failed'
    return {
        'status': 'warning' if warning else 'ok',
        'checked_at': _now_iso(),
        'source_status': source_state,
        'restore_test': rec,
        'service': svc,
        'timer': timer,
        'production_restore_allowed': False,
    }


def run_backup_retry(safe_env, log_path):
    """Execute the fixed qorbaa-backup.service unit (no arbitrary args/scripts)."""
    with pathlib.Path(log_path).open('wb') as log:
        res = subprocess.run(
            [SYSTEMCTL, 'start', BACKUP_SERVICE],
            env=safe_env,
            stdout=log,
            stderr=log,
            timeout=900,
        )
    return res.returncode


def run_service_restart(service, runtime_dir, safe_env, log_path):
    """Restart an allow-listed service (api or web) using the root-owned approved compose file."""
    if service not in RESTARTABLE_SERVICES:
        raise ValueError('Service not allowed for routine restart')
    compose_file = pathlib.Path(runtime_dir).resolve() / 'compose.yaml'
    if not compose_file.is_file() or compose_file.is_symlink():
        raise FileNotFoundError('Approved compose configuration missing')
    with pathlib.Path(log_path).open('wb') as log:
        res = subprocess.run(
            DOCKER + ['compose', '-p', PROJECT, '-f', str(compose_file), 'restart', service],
            env=safe_env,
            stdout=log,
            stderr=log,
            timeout=180,
        )
    return res.returncode


def append_audit(audit_path, action, outcome, target=None, reason=None, error_class=None):
    """Append a single scrubbed audit record (JSONL) to root-only audit log."""
    entry = {
        'timestamp': _now_iso(),
        'action': scrub.scrub_line(str(action or 'unknown'))[:64],
        'outcome': scrub.scrub_line(str(outcome or 'unknown'))[:32],
    }
    if target is not None:
        entry['target'] = scrub.scrub_line(str(target))[:64]
    if reason is not None:
        entry['reason'] = scrub.scrub_line(str(reason))[:120]
    if error_class is not None:
        entry['error_class'] = scrub.scrub_line(str(error_class))[:64]
    path = pathlib.Path(audit_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('a', encoding='utf-8') as handle:
        handle.write(json.dumps(entry, sort_keys=True) + '\n')
    try:
        path.chmod(0o600)
    except OSError:
        pass
    return entry
