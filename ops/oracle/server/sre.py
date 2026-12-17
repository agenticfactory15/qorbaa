#!/usr/bin/env python3
"""Bounded SRE diagnostic and policy-gated remediation operations for Qorbaa (D-056).

All operations are fixed and predefined: no arbitrary shell commands, no arbitrary file paths,
no arbitrary systemd units or Docker containers, and no free-form log excerpts exported.
"""
import datetime
import hashlib
import hmac
import http.client
import importlib.util
import json
import os
import pathlib
import re
import shutil
import socket
import ssl
import stat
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
BACKUP_SCRIPT_PATH = pathlib.Path('/usr/local/lib/qorbaa-backup/qorbaa-backup.sh')
BACKUP_ENV_FILE = pathlib.Path('/etc/qorbaa/backup.env')
APPROVED_BACKUP_MANIFEST = pathlib.Path('/var/lib/qorbaa-deploy/approved-backup-producer.json')
DEPLOY_STATE_DIR = pathlib.Path('/opt/qurba/.deploy/mvp-upgrade')

RUN_ID_RE = re.compile(r'[0-9]{8}T[0-9]{6}Z-[0-9a-f]{4}')
STAGE_RE = re.compile(r'[a-z0-9-]+')
SHA256_RE = re.compile(r'[0-9a-f]{64}')
ISO_TS_RE = re.compile(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)')
ALLOWED_READY_STATES = frozenset({'ready', 'ok', 'degraded', 'not_ready'})
MAX_LOG_READ_BYTES = 128 * 1024

# D-056 / AGENT-OPS.md §4 policy bounds
BACKUP_AGENT_RETRY_LIMIT = 1
BACKUP_RETRY_WINDOW_SECONDS = 24 * 3600
RESTART_MIN_LAYER1_FAILURES = 2
INCIDENT_WINDOW_SECONDS = 30 * 60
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

_JOB_STATIC_SUMMARIES = {
    ('backup-retry', 'queued'): 'Scheduled backup retry queued.',
    ('backup-retry', 'running'): 'Scheduled backup retry is running.',
    ('backup-retry', 'succeeded'): 'Scheduled backup service retry completed.',
    ('backup-retry', 'failed'): 'Scheduled backup service retry failed; escalate to owner.',
    ('service-restart', 'queued'): 'Allow-listed service restart queued.',
    ('service-restart', 'running'): 'Allow-listed service restart is running.',
    ('service-restart', 'succeeded'): 'Allow-listed service restart completed.',
    ('service-restart', 'failed'): 'Allow-listed service restart failed; escalate to owner.',
}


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


def extract_run_and_stage_from_job_log(job_log_text):
    """Extract the last recorded stage, run id, and exception from a deploy job's own log."""
    last_stage = None
    run_id = None
    exception_name = None
    for line in (job_log_text or '').splitlines():
        stripped = line.strip()
        if stripped.startswith('STAGE: '):
            cand = stripped[7:].strip()
            if STAGE_RE.fullmatch(cand):
                last_stage = cand
        elif stripped.startswith('RUN: '):
            cand = stripped[5:].strip()
            if STAGE_RE.fullmatch(cand):
                last_stage = cand
        elif stripped.startswith('UPGRADE STOPPED:') and 'Protected evidence:' in stripped:
            match = re.search(r'Protected evidence:\s*\S+[\\/]([0-9]{8}T[0-9]{6}Z-[0-9a-f]{4})\s*\Z', stripped)
            if match:
                run_id = match.group(1)
            exc = re.search(r'^UPGRADE STOPPED:\s*([A-Za-z0-9_]+Error|AssertionError|RuntimeError)', stripped)
            if exc:
                exception_name = exc.group(1)
        elif stripped.startswith('MVP V3 READY:') and 'Report:' in stripped:
            match = re.search(r'Report:\s*\S+[\\/]([0-9]{8}T[0-9]{6}Z-[0-9a-f]{4})[\\/]report\.json\s*\Z', stripped)
            if match:
                run_id = match.group(1)
    return run_id, last_stage, exception_name


def extract_run_id_from_job_log(job_log_path):
    """Extract the verified run_id from a specific job's log file."""
    run_id, _, _ = extract_run_and_stage_from_job_log(_read_tail(job_log_path))
    return run_id


def _read_last_report_strict(runtime_dir, expected_run_id):
    """Read LAST-REPORT.json ONLY when strictly bound to expected_run_id (never misattribute later runs)."""
    if not (isinstance(expected_run_id, str) and RUN_ID_RE.fullmatch(expected_run_id)):
        return None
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
    if not match or match.group(1) != expected_run_id:
        return None
    return data


def diagnose_deploy(job_data, job_log_path, runtime_dir, state_dir=None):
    """Diagnose a deployment or rollback job using only predefined fields (no free-form log excerpts)."""
    state_dir = DEPLOY_STATE_DIR if state_dir is None else state_dir
    job_id = str(job_data.get('id', 'unknown'))
    job_log_text = _read_tail(job_log_path) if job_log_path else ''
    log_run_id, log_stage, log_exception = extract_run_and_stage_from_job_log(job_log_text)

    # Strict job-to-run binding: run_id must come from this job's own record or log.
    recorded_run_id = job_data.get('run_id')
    if not (isinstance(recorded_run_id, str) and RUN_ID_RE.fullmatch(recorded_run_id)):
        recorded_run_id = None
    run_id = recorded_run_id or log_run_id

    # LAST-REPORT.json is NEVER consulted unless its evidence path matches this exact run_id.
    report = _read_last_report_strict(runtime_dir, expected_run_id=run_id) if run_id else None

    stage = None
    for candidate in (job_data.get('stage'), (report or {}).get('stage'), log_stage):
        if isinstance(candidate, str) and STAGE_RE.fullmatch(candidate):
            stage = candidate
            break
    exception_name = None
    for candidate in (job_data.get('exception'), (report or {}).get('exception'), log_exception):
        if isinstance(candidate, str) and re.fullmatch(r'[A-Za-z0-9_]{1,64}', candidate):
            exception_name = candidate
            break

    stage_log_text = ''
    stage_log_path = _safe_stage_log_path(state_dir, run_id, stage) if (run_id and stage) else None
    if stage_log_path is not None:
        stage_log_text = _read_tail(stage_log_path)

    status = job_data.get('status', 'unknown')
    evidence_bound = bool(run_id and (report is not None or stage_log_path is not None))
    base_result = {
        'id': job_id,
        'action': job_data.get('action'),
        'sha': job_data.get('sha'),
        'status': status,
        'started_at': job_data.get('started_at'),
        'finished_at': job_data.get('finished_at'),
        'exit_code': job_data.get('exit_code'),
        'evidence_bound': evidence_bound,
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
            'error_signals': [],
            'summary': 'Deployment completed successfully.',
            'owner_approval_required': False,
        })
        return base_result

    if status in ('queued', 'running'):
        base_result.update({
            'stage': scrub.normalize_stage(stage) if stage else 'in-progress',
            'error_class': 'none',
            'error_signals': [],
            'summary': 'Operation is still in progress.',
            'owner_approval_required': False,
        })
        return base_result

    classification = scrub.classify_deploy_failure(
        stage=stage,
        exception_name=exception_name,
        stage_log_text=stage_log_text,
        job_log_text=job_log_text,
    )
    base_result.update({
        'stage': classification['stage'],
        'error_class': classification['error_class'],
        'exception': classification['exception'],
        'error_signals': classification['error_signals'],
        'application_code_modified': bool((report or {}).get('application_code_modified', False)),
        'summary': classification['summary'],
        'remediation_hint': classification['remediation_hint'],
        'owner_approval_required': bool(classification['owner_approval_required']),
    })
    return base_result


def job_result(job_data, job_log_path, runtime_dir, state_dir=None):
    """Return structured, predefined execution results for any control-plane job (no log excerpts)."""
    state_dir = DEPLOY_STATE_DIR if state_dir is None else state_dir
    action = job_data.get('action')
    if action in ('deploy', 'rollback'):
        return diagnose_deploy(job_data, job_log_path, runtime_dir, state_dir=state_dir)
    job_id = str(job_data.get('id', 'unknown'))
    status = str(job_data.get('status', 'unknown'))
    error_class = job_data.get('error_class')
    if error_class not in scrub.ALLOWED_ERROR_CLASSES:
        error_class = 'none' if status == 'succeeded' else 'unknown_failure'
    result = {
        'id': job_id,
        'action': action,
        'status': status,
        'started_at': job_data.get('started_at'),
        'finished_at': job_data.get('finished_at'),
        'exit_code': job_data.get('exit_code'),
        'error_class': error_class,
        'summary': _JOB_STATIC_SUMMARIES.get((action, status), 'Bounded SRE operation status recorded.'),
        'raw_logs_withheld': True,
    }
    if 'service' in job_data and job_data['service'] in RESTARTABLE_SERVICES:
        result['service'] = job_data['service']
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


def _recent_layer1_restarts(cid, safe_env, since_epoch, until_epoch):
    """Count non-zero container crash ('die') events in the current incident window since last healthy event.

    Excludes manual stop/restart exits (where Docker emits 'stop' or 'restart' alongside 'die') and resets
    on any intervening 'health_status: healthy' event so separate incidents within 30 minutes are never combined.
    """
    res = _run_cmd(
        DOCKER + [
            'events',
            '--since', str(int(since_epoch)),
            '--until', str(int(until_epoch)),
            '--filter', 'container=' + cid,
            '--filter', 'event=die',
            '--filter', 'event=stop',
            '--filter', 'event=restart',
            '--filter', 'event=health_status',
            '--format', '{{json .}}',
        ],
        safe_env=safe_env,
        timeout=10,
    )
    if res is None or res.returncode != 0:
        return 0
    parsed = []
    for line in res.stdout.splitlines():
        raw = line.strip()
        if not raw:
            continue
        try:
            ev = json.loads(raw)
        except ValueError:
            continue
        ev_time = ev.get('time')
        if not isinstance(ev_time, int) or ev_time <= int(since_epoch):
            continue
        parsed.append((ev_time, str(ev.get('Action') or ev.get('status') or ''), ev))

    manual_times = [t for t, act, _ in parsed if act in ('stop', 'restart')]
    crash_count = 0
    for ev_time, action, ev in parsed:
        if action == 'health_status: healthy':
            crash_count = 0
        elif action == 'die':
            # Exclude dies paired with a manual stop/restart within 2 seconds.
            if any(abs(mt - ev_time) <= 2 for mt in manual_times):
                continue
            exit_code = ((ev.get('Actor') or {}).get('Attributes') or {}).get('exitCode')
            try:
                if exit_code is not None and int(exit_code) != 0:
                    crash_count += 1
            except (TypeError, ValueError):
                pass
    return crash_count


def inspect_containers(safe_env, policy_state=None, now=None):
    """Inspect only the fixed Qorbaa Compose containers; never export env, mounts, or IPs."""
    now = time.time() if now is None else now
    policy_restarts = (policy_state or {}).get('service_restarts') or {}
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
            containers[service] = {
                'state': 'unavailable', 'running': False, 'health': 'unknown',
                'restart_count': 0, 'recent_layer1_restarts': 0, 'incident_window_seconds': INCIDENT_WINDOW_SECONDS,
            }
            continue
        cids = [c for c in ps.stdout.splitlines() if c.strip()]
        if not cids:
            containers[service] = {
                'state': 'missing', 'running': False, 'health': 'none',
                'restart_count': 0, 'recent_layer1_restarts': 0, 'incident_window_seconds': INCIDENT_WINDOW_SECONDS,
            }
            continue
        insp = _run_cmd(DOCKER + ['inspect', cids[0]], safe_env=safe_env, timeout=10)
        if insp is None or insp.returncode != 0:
            containers[service] = {
                'state': 'unavailable', 'running': False, 'health': 'unknown',
                'restart_count': 0, 'recent_layer1_restarts': 0, 'incident_window_seconds': INCIDENT_WINDOW_SECONDS,
            }
            continue
        try:
            info = json.loads(insp.stdout)[0]
        except (ValueError, IndexError, KeyError, TypeError):
            containers[service] = {
                'state': 'unavailable', 'running': False, 'health': 'unknown',
                'restart_count': 0, 'recent_layer1_restarts': 0, 'incident_window_seconds': INCIDENT_WINDOW_SECONDS,
            }
            continue
        state = info.get('State') or {}
        health = (state.get('Health') or {}).get('Status') or 'none'
        agent_times = [t for t in (policy_restarts.get(service) or []) if isinstance(t, (int, float))]
        since_epoch = max(now - INCIDENT_WINDOW_SECONDS, max(agent_times) if agent_times else 0)
        recent_l1 = _recent_layer1_restarts(cids[0], safe_env, since_epoch=since_epoch, until_epoch=now)
        containers[service] = {
            'state': str(state.get('Status', 'unknown')),
            'running': bool(state.get('Running', False)),
            'health': str(health),
            'restart_count': int(info.get('RestartCount', 0) or 0),
            'recent_layer1_restarts': recent_l1,
            'incident_window_seconds': INCIDENT_WINDOW_SECONDS,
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
                        ready_val = parsed.get('status')
                        if isinstance(ready_val, str):
                            entry['ready_state'] = ready_val if ready_val in ALLOWED_READY_STATES else 'unknown'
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
            last_ok = item.get('lastOk')
            last_fail = item.get('lastFail')
            cleaned[kind] = {
                'state': item.get('state') if item.get('state') in ('ok', 'late', 'failing', 'never') else 'unknown',
                'lastOk': last_ok if (isinstance(last_ok, str) and ISO_TS_RE.fullmatch(last_ok)) else None,
                'lastFail': last_fail if (isinstance(last_fail, str) and ISO_TS_RE.fullmatch(last_fail)) else None,
                'bytes': item.get('bytes') if type(item.get('bytes')) is int and item['bytes'] >= 0 else None,
                'tables': item.get('tables') if type(item.get('tables')) is int and item['tables'] >= 0 else None,
            }
        else:
            cleaned[kind] = {'state': 'unknown', 'lastOk': None, 'lastFail': None, 'bytes': None, 'tables': None}
    cleaned['warning'] = bool(raw.get('warning', True))
    return cleaned, 'ok'


def _parse_env_file(env_file):
    values = {}
    for line in pathlib.Path(env_file).read_text(encoding='utf-8').splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith('#'):
            continue
        k, sep, v = stripped.partition('=')
        if sep:
            values[k.strip()] = v.strip().strip('"\'')
    return values


def _systemd_execstart_matches(unit, expected_script_path, safe_env, expected_env_file=None):
    """Verify via systemctl show that unit has no drop-ins/extra commands/conditions, ignore_errors=no, and exact script & env."""
    res = _run_cmd(
        [SYSTEMCTL, 'show', unit, '--property=ExecStart,ExecStartPre,ExecStartPost,ExecCondition,EnvironmentFiles,DropInPaths'],
        safe_env=safe_env,
        timeout=10,
    )
    if res is None or res.returncode != 0:
        return False
    props = {}
    exec_lines = []
    for line in res.stdout.splitlines():
        k, sep, v = line.partition('=')
        if not sep:
            continue
        val = v.strip()
        if k == 'ExecStart' and val:
            exec_lines.append(val)
        else:
            props[k] = val
    if props.get('DropInPaths') or props.get('ExecStartPre') or props.get('ExecStartPost') or props.get('ExecCondition'):
        return False
    if len(exec_lines) != 1:
        return False
    expected = str(expected_script_path)
    line = exec_lines[0]
    if 'ignore_errors=yes' in line:
        return False
    # Must contain exactly one ExecStart command with exact path and argv[].
    path_matches = re.findall(r'\bpath=([^;\s]+)', line)
    argv_matches = re.findall(r'\bargv\[\]=([^;]+)', line)
    if len(path_matches) != 1 or path_matches[0] != expected:
        return False
    if len(argv_matches) != 1 or argv_matches[0].strip() != expected:
        return False
    if expected_env_file is not None:
        env_raw = props.get('EnvironmentFiles', '')
        env_expected = str(expected_env_file)
        env_tokens = [tok.lstrip('-') for tok in env_raw.split() if tok and not tok.startswith('(')]
        if env_tokens != [env_expected]:
            return False
    return True


def verify_backup_producer_qualified(safe_env=None, script_path=None, env_file=None, manifest_path=None, require_root=True):
    """Fail-closed SHA-256 + systemd ExecStart qualification check for qorbaa-backup.service.

    Never relies on substring matching inside script text. Requires an owner-pinned root-only
    SHA-256 manifest, exact digest match of the installed script, systemd ExecStart verification,
    and private backup.env configuration. Never exposes env values, remote names, or file paths.
    """
    script_path = BACKUP_SCRIPT_PATH if script_path is None else pathlib.Path(script_path)
    env_file = BACKUP_ENV_FILE if env_file is None else pathlib.Path(env_file)
    manifest_path = APPROVED_BACKUP_MANIFEST if manifest_path is None else pathlib.Path(manifest_path)
    failures = []

    expected_sha = None
    if not manifest_path.is_file() or manifest_path.is_symlink():
        failures.append('approved_manifest_missing_or_symlink')
    else:
        try:
            mst = manifest_path.stat()
            if require_root and getattr(mst, 'st_uid', 0) != 0:
                failures.append('approved_manifest_not_root_owned')
            if os.name == 'posix' and (mst.st_mode & 0o077):
                failures.append('approved_manifest_permissions_too_open')
            manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
            if not isinstance(manifest, dict):
                failures.append('approved_manifest_invalid')
            else:
                if manifest.get('script_path') != str(script_path):
                    failures.append('approved_manifest_path_mismatch')
                cand_sha = manifest.get('script_sha256')
                if isinstance(cand_sha, str) and SHA256_RE.fullmatch(cand_sha):
                    expected_sha = cand_sha
                else:
                    failures.append('approved_manifest_sha256_invalid')
        except (OSError, ValueError):
            failures.append('approved_manifest_unreadable')

    if not script_path.is_file() or script_path.is_symlink():
        failures.append('backup_script_missing_or_symlink')
    else:
        try:
            st = script_path.stat()
            if require_root and getattr(st, 'st_uid', 0) != 0:
                failures.append('backup_script_not_root_owned')
            if os.name == 'posix' and (st.st_mode & 0o022):
                failures.append('backup_script_writable_by_non_root')
            actual_sha = hashlib.sha256(script_path.read_bytes()).hexdigest()
            if expected_sha and not hmac.compare_digest(actual_sha, expected_sha):
                failures.append('backup_script_sha256_mismatch')
        except OSError:
            failures.append('backup_script_unreadable')

    if not _systemd_execstart_matches(BACKUP_SERVICE, script_path, safe_env or {}, expected_env_file=env_file):
        failures.append('systemd_execstart_mismatch')

    offsite_configured = False
    if not env_file.is_file() or env_file.is_symlink():
        failures.append('backup_env_missing_or_symlink')
    else:
        try:
            est = env_file.stat()
            if require_root and getattr(est, 'st_uid', 0) != 0:
                failures.append('backup_env_not_root_owned')
            if os.name == 'posix' and (est.st_mode & 0o077):
                failures.append('backup_env_permissions_too_open')
            env_vals = _parse_env_file(env_file)
            recipient = env_vals.get('QORBAA_BACKUP_RECIPIENT', '')
            oci = env_vals.get('QORBAA_OCI_BACKUP', '')
            offsite = env_vals.get('QORBAA_OFFSITE', '')
            known_hosts = env_vals.get('QORBAA_BACKUP_SFTP_KNOWN_HOSTS', '')
            offsite_configured = bool(offsite)
            if not recipient.startswith('age1'):
                failures.append('encryption_recipient_missing_or_invalid')
            if ':' not in oci or not oci.split(':', 1)[0]:
                failures.append('oci_remote_missing_or_invalid')
            if ':' not in offsite or not offsite.split(':', 1)[0]:
                failures.append('offsite_remote_missing_or_invalid')
            if ':' in oci and ':' in offsite and oci.split(':', 1)[0] == offsite.split(':', 1)[0]:
                failures.append('backup_remotes_not_distinct')
            kh_path = pathlib.Path(known_hosts) if known_hosts else None
            if not kh_path or not kh_path.is_file() or kh_path.is_symlink():
                failures.append('sftp_known_hosts_missing_or_empty')
            else:
                kh_st = kh_path.stat()
                if kh_st.st_size == 0:
                    failures.append('sftp_known_hosts_missing_or_empty')
                elif require_root and getattr(kh_st, 'st_uid', 0) != 0:
                    failures.append('sftp_known_hosts_not_root_owned')
                elif os.name == 'posix' and (kh_st.st_mode & 0o022):
                    failures.append('sftp_known_hosts_writable_by_non_root')
        except OSError:
            failures.append('backup_env_unreadable')

    return {
        'qualified': len(failures) == 0,
        'failures': failures,
        'offsite_configured': offsite_configured,
    }


def load_policy_state(path, strict=False):
    """Load persisted SRE retry/restart state. When strict=True (mutations), fail closed on corrupt/unreadable state."""
    path = pathlib.Path(path)
    if path.is_symlink():
        if strict:
            raise PermissionError('Policy state file must not be a symlink')
        return {'backup_retries': [], 'service_restarts': {}}
    if not path.exists():
        return {'backup_retries': [], 'service_restarts': {}}
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
        if not isinstance(data, dict):
            raise ValueError('Policy state must be a JSON object')
        retries = data.get('backup_retries', [])
        restarts = data.get('service_restarts', {})
        if strict:
            if not isinstance(retries, list) or any(type(x) not in (int, float) for x in retries):
                raise ValueError('Malformed backup_retries in policy state')
            if not isinstance(restarts, dict) or any(
                not isinstance(k, str) or not isinstance(v, list) or any(type(x) not in (int, float) for x in v)
                for k, v in restarts.items()
            ):
                raise ValueError('Malformed service_restarts in policy state')
        return {
            'backup_retries': list(retries) if isinstance(retries, list) else [],
            'service_restarts': dict(restarts) if isinstance(restarts, dict) else {},
        }
    except (OSError, ValueError):
        if strict:
            raise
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
    """D-056 / AGENT-OPS.md §4: require qualified encrypted producer and allow at most 1 agent retry per window."""
    now = time.time() if now is None else now
    if not bool(backup_info.get('producer_qualified', False)):
        return {
            'allowed': False,
            'reason': 'backup_producer_unqualified',
            'escalate_to_owner': True,
            'retries_in_window': 0,
            'retry_limit': BACKUP_AGENT_RETRY_LIMIT,
            'qualification_failures': list(backup_info.get('qualification_failures') or []),
        }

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

    # Only advance window_start when all required backup targets (primary + offsite if configured) succeeded.
    last_ok_epoch = _parse_iso_epoch((backup_info.get('backup') or {}).get('lastOk'))
    offsite_ok_epoch = _parse_iso_epoch((backup_info.get('offsite') or {}).get('lastOk')) if offsite_cfg else last_ok_epoch
    window_start = now - BACKUP_RETRY_WINDOW_SECONDS
    if last_ok_epoch is not None and offsite_ok_epoch is not None:
        both_ok = min(last_ok_epoch, offsite_ok_epoch)
        if window_start < both_ok <= now:
            window_start = both_ok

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
    """D-056 / AGENT-OPS.md §4: restart only allow-listed services AFTER 2 Layer-1 failures in the CURRENT incident."""
    if service not in RESTARTABLE_SERVICES:
        raise ValueError('Service is not eligible for routine agent restart')
    now = time.time() if now is None else now

    running = bool(container_info.get('running', False))
    state = str(container_info.get('state', 'unknown'))
    health = str(container_info.get('health', 'unknown'))
    # Require incident-scoped Layer-1 restart count; never trust lifetime Docker RestartCount alone.
    incident_restarts = int(container_info.get('recent_layer1_restarts', 0) or 0)

    impaired = (
        (not running and state in ('exited', 'dead', 'created', 'restarting'))
        or health == 'unhealthy'
        or state == 'restarting'
    )
    if not impaired:
        return {
            'allowed': False,
            'reason': 'service_healthy',
            'escalate_to_owner': False,
            'incident_layer1_restarts': incident_restarts,
            'required_layer1_failures': RESTART_MIN_LAYER1_FAILURES,
            'restarts_last_24h': 0,
            'daily_limit': RESTART_DAILY_LIMIT,
        }

    if incident_restarts < RESTART_MIN_LAYER1_FAILURES:
        return {
            'allowed': False,
            'reason': 'layer1_incident_failures_not_proven',
            'escalate_to_owner': False,
            'incident_layer1_restarts': incident_restarts,
            'required_layer1_failures': RESTART_MIN_LAYER1_FAILURES,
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
            'incident_layer1_restarts': incident_restarts,
            'required_layer1_failures': RESTART_MIN_LAYER1_FAILURES,
            'restarts_last_24h': len(history),
            'daily_limit': RESTART_DAILY_LIMIT,
        }
    if len(history) >= RESTART_DAILY_LIMIT:
        return {
            'allowed': False,
            'reason': 'restart_limit_reached',
            'escalate_to_owner': True,
            'incident_layer1_restarts': incident_restarts,
            'required_layer1_failures': RESTART_MIN_LAYER1_FAILURES,
            'restarts_last_24h': len(history),
            'daily_limit': RESTART_DAILY_LIMIT,
        }
    return {
        'allowed': True,
        'reason': 'eligible',
        'escalate_to_owner': False,
        'incident_layer1_restarts': incident_restarts,
        'required_layer1_failures': RESTART_MIN_LAYER1_FAILURES,
        'restarts_last_24h': len(history),
        'daily_limit': RESTART_DAILY_LIMIT,
    }


def backup_status(safe_env, policy_state_path, env_file=None, script_path=None, manifest_path=None):
    """Return bounded status for daily backup, offsite copy, producer qualification, and retry budget."""
    ops_data, source_state = _read_ops_cli_status(safe_env)
    svc = _systemctl_show(BACKUP_SERVICE, safe_env)
    timer = _systemctl_show(BACKUP_TIMER, safe_env)
    qual = verify_backup_producer_qualified(
        safe_env=safe_env, script_path=script_path, env_file=env_file, manifest_path=manifest_path
    )
    backup_rec = (ops_data or {}).get('backup') or {'state': 'unknown', 'lastOk': None, 'lastFail': None, 'bytes': None, 'tables': None}
    offsite_rec = (ops_data or {}).get('offsite') or {'state': 'unknown', 'lastOk': None, 'lastFail': None, 'bytes': None, 'tables': None}

    info = {
        'checked_at': _now_iso(),
        'source_status': source_state,
        'backup': backup_rec,
        'offsite': offsite_rec,
        'offsite_configured': qual['offsite_configured'],
        'producer_qualified': qual['qualified'],
        'qualification_failures': qual['failures'],
        'service': svc,
        'timer': timer,
    }
    policy = evaluate_backup_retry_policy(info, load_policy_state(policy_state_path))
    info['retry_policy'] = policy
    warning = (
        source_state != 'ok'
        or not qual['qualified']
        or backup_rec['state'] != 'ok'
        or (qual['offsite_configured'] and offsite_rec['state'] != 'ok')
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


def run_backup_retry(safe_env, log_path, script_path=None, env_file=None, manifest_path=None):
    """Re-verify SHA-256 + systemd ExecStart qualification fail-closed, then execute fixed qorbaa-backup.service."""
    qual = verify_backup_producer_qualified(
        safe_env=safe_env, script_path=script_path, env_file=env_file, manifest_path=manifest_path
    )
    if not qual['qualified']:
        raise PermissionError('Backup producer is not qualified for automated retry')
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


def append_audit(audit_path, action, outcome, target=None, reason=None, error_class=None, role=None):
    """Append a durable (fsynced), symlink-safe, root-only 0600 audit record (JSONL)."""
    entry = {
        'timestamp': _now_iso(),
        'action': scrub.scrub_line(str(action or 'unknown'))[:64],
        'outcome': scrub.scrub_line(str(outcome or 'unknown'))[:32],
    }
    if role is not None:
        entry['role'] = scrub.scrub_line(str(role))[:16]
    if target is not None:
        entry['target'] = scrub.scrub_line(str(target))[:64]
    if reason is not None:
        entry['reason'] = scrub.scrub_line(str(reason))[:120]
    if error_class is not None:
        entry['error_class'] = scrub.scrub_line(str(error_class))[:64]
    path = pathlib.Path(audit_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_symlink():
        raise PermissionError('Audit log must not be a symlink')
    flags = os.O_WRONLY | os.O_CREAT | os.O_APPEND | getattr(os, 'O_NOFOLLOW', 0)
    fd = os.open(str(path), flags, 0o600)
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            raise PermissionError('Audit log must be a regular file')
        if os.name == 'posix':
            if os.geteuid() == 0 and st.st_uid != 0:
                raise PermissionError('Audit log must be owned by root')
            if st.st_mode & 0o077:
                os.fchmod(fd, 0o600)
                st = os.fstat(fd)
                if st.st_mode & 0o077:
                    raise PermissionError('Audit log must remain mode 0600')
        payload = (json.dumps(entry, sort_keys=True) + '\n').encode('utf-8')
        view = memoryview(payload)
        while view:
            written = os.write(fd, view)
            if written <= 0:
                raise OSError('Short audit write')
            view = view[written:]
        os.fsync(fd)
    finally:
        os.close(fd)
    return entry
