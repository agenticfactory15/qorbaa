"""Unit, qualification, policy-guard, role-separation, audit, and isolated-restore acceptance tests."""
import ast
import hashlib
import importlib.util
import json
import pathlib
import re
import subprocess
import tempfile
import textwrap
import unittest
from unittest.mock import patch

SERVER_DIR = pathlib.Path(__file__).resolve().parent
REPO_ROOT = SERVER_DIR.parents[2]


def _load(name):
    spec = importlib.util.spec_from_file_location(name, SERVER_DIR / (name + '.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


c = _load('control')
sre = c.sre
scrub = sre.scrub
install = _load('install')

SHA = 'b8e24359a863cf075c8d3636b0e31505d4cb839b'
ISOLATED_RESTORE_JOB = '0dd852096c97a247d75093c6'
JOB2 = '111111111111111111111111'
JOB3 = '222222222222222222222222'
JOB4 = '333333333333333333333333'
JOB5 = '444444444444444444444444'

QUALIFIED_BACKUP_SCRIPT = """#!/bin/sh
set -u
db pg_restore --list < "$work/dump"
db pg_restore --file=/dev/null --exit-on-error < "$work/dump"
age --encrypt --recipient "$RECIPIENT" --output "$cipher" "$work/dump" || fail offsite 'encryption failed'
digest=$(sha256sum < "$cipher")
rclone copyto --immutable "$cipher" "$object" --sftp-known-hosts-file "$KNOWN_HOSTS"
rclone cat "$object" > "$work/readback"
exit 1
"""


class SreProtocolAndRoleTests(unittest.TestCase):
    def test_valid_sre_commands_parse_and_validate(self):
        cases = [
            ('service-status', {'action': 'service-status'}),
            ('backup-status', {'action': 'backup-status'}),
            ('restore-test-status', {'action': 'restore-test-status'}),
            ('storage-status', {'action': 'storage-status'}),
            ('deploy-diagnose latest', {'action': 'deploy-diagnose', 'id': 'latest'}),
            ('deploy-diagnose ' + ISOLATED_RESTORE_JOB, {'action': 'deploy-diagnose', 'id': ISOLATED_RESTORE_JOB}),
            ('job-result latest', {'action': 'job-result', 'id': 'latest'}),
            ('job-result ' + JOB2, {'action': 'job-result', 'id': JOB2}),
            ('backup-retry ' + JOB2, {'action': 'backup-retry', 'id': JOB2}),
            ('service-restart api ' + JOB2, {'action': 'service-restart', 'service': 'api', 'id': JOB2}),
            ('service-restart web ' + JOB2, {'action': 'service-restart', 'service': 'web', 'id': JOB2}),
        ]
        for raw, expected in cases:
            with self.subTest(command=raw):
                parsed = c.parse_command(raw, role='sre')
                self.assertEqual(parsed, expected)
                self.assertEqual(c.validate_request(parsed, role='sre'), expected)

    def test_host_role_separation_blocks_deploy_and_rollback_on_sre_channel(self):
        for cmd in ('deploy ' + SHA + ' ' + JOB2, 'rollback ' + SHA + ' ' + JOB2):
            with self.subTest(cmd=cmd):
                with self.assertRaises(PermissionError):
                    c.parse_command(cmd, role='sre')
        for req in ({'action': 'deploy', 'sha': SHA, 'id': JOB2}, {'action': 'rollback', 'sha': SHA, 'id': JOB2}):
            with self.subTest(req=req):
                with self.assertRaises(PermissionError):
                    c.validate_request(req, role='sre')
                with patch.object(c.os, 'geteuid', return_value=0):
                    with self.assertRaises(PermissionError):
                        c.control(req, role='sre')

        # Deploy channel keeps its existing minimal surface and rejects SRE-only actions.
        for cmd in ('service-status', 'backup-retry ' + JOB2, 'service-restart api ' + JOB2, 'deploy-diagnose latest'):
            with self.subTest(deploy_rejects=cmd):
                with self.assertRaises(PermissionError):
                    c.parse_command(cmd, role='deploy')

    def test_disallowed_services_paths_and_injections_rejected(self):
        bad_commands = [
            'service-restart db ' + JOB2,
            'service-restart caddy ' + JOB2,
            'service-restart postgres ' + JOB2,
            'service-restart api',
            'service-restart api ../etc/passwd',
            'deploy-diagnose ../../etc/passwd',
            'job-result /var/lib/qorbaa-deploy/audit.jsonl',
            'backup-retry latest',
            'backup-retry ' + JOB2 + '; id',
            'service-status && whoami',
            'service-status\nid',
            'restore-test-status --run',
            'restore-production ' + JOB2,
            'sudo systemctl restart db',
        ]
        for cmd in bad_commands:
            with self.subTest(command=cmd):
                with self.assertRaises(ValueError):
                    c.parse_command(cmd)

    def test_json_validation_rejects_extra_fields_and_db_restart(self):
        bad_reqs = [
            {'action': 'service-restart', 'service': 'db', 'id': JOB2},
            {'action': 'service-status', 'path': '/etc/passwd'},
            {'action': 'deploy-diagnose', 'id': '../secret'},
            {'action': 'backup-retry', 'id': JOB2, 'force': True},
            {'action': 'job-result', 'id': 'latest', 'raw': True},
        ]
        for req in bad_reqs:
            with self.subTest(req=req):
                with self.assertRaises(ValueError):
                    c.validate_request(req)


class ScrubbingAndStructuredOutputTests(unittest.TestCase):
    def test_defense_in_depth_scrubber_redacts_known_pii_and_secrets(self):
        cases = [
            ('NOTES_KEY=superSecretNotesKeyValue1234567890==', 'superSecretNotesKeyValue1234567890=='),
            ('DATABASE_URL=postgresql://qorbaa_pilot:S3cr3tP4ss!@db:5432/qorbaa_pilot', 'S3cr3tP4ss!'),
            ('POSTHOG_KEY=phc_1234567890abcdef1234567890', 'phc_1234567890abcdef1234567890'),
            ('Authorization: Bearer gho_abcdefghijklmnopqrstuvwxyz123456', 'gho_abcdefghijklmnopqrstuvwxyz123456'),
            ('contact founder.user@example.com', 'founder.user@example.com'),
            ('phone +966501234567', '+966501234567'),
            ('mobile 0559876543', '0559876543'),
            ('ip 84.13.138.215', '84.13.138.215'),
            ('ipv6 2001:db8:85a3::8a2e:370:7334', '2001:db8:85a3::8a2e:370:7334'),
            ('person 550e8400-e29b-41d4-a716-446655440000', '550e8400-e29b-41d4-a716-446655440000'),
            ('name محمد بن عبدالله السالم', 'محمد بن عبدالله السالم'),
            ('ERROR: role "qorbaa_secret_role" does not exist', 'qorbaa_secret_role'),
        ]
        for line, canary in cases:
            with self.subTest(canary=canary):
                out = scrub.scrub_line(line, salt='incident-1')
                self.assertNotIn(canary, out)

    def test_uuid_pseudonymization_is_stable_within_incident(self):
        u = '550e8400-e29b-41d4-a716-446655440000'
        a = scrub.scrub_line('error for ' + u, salt='incident-a')
        b = scrub.scrub_line('retry for ' + u, salt='incident-a')
        c_other = scrub.scrub_line('error for ' + u, salt='incident-b')
        self.assertNotIn(u, a)
        pid_a = re.search(r'id-[0-9a-f]{8}', a).group(0)
        pid_b = re.search(r'id-[0-9a-f]{8}', b).group(0)
        pid_c = re.search(r'id-[0-9a-f]{8}', c_other).group(0)
        self.assertEqual(pid_a, pid_b)
        self.assertNotEqual(pid_a, pid_c)


class IsolatedRestoreAndBindingAcceptanceTests(unittest.TestCase):
    """Requirements #1, #5, #8: structured-only diagnosis, strict job binding, and isolated-restore acceptance."""

    def test_diagnose_recent_isolated_restore_failure_returns_structured_fields_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            base = root / 'var'
            jobs = base / 'jobs'
            runtime = root / 'runtime'
            state = root / 'state'
            run_id = '20261206T174834Z-a1b2'
            run_dir = state / run_id
            for folder in (base, jobs, runtime / 'mvp', run_dir):
                folder.mkdir(parents=True, exist_ok=True)

            (jobs / (ISOLATED_RESTORE_JOB + '.json')).write_text(json.dumps({
                'id': ISOLATED_RESTORE_JOB,
                'action': 'deploy',
                'sha': SHA,
                'status': 'failed',
                'started_epoch': 1765043314.0,
                'started_at': '2026-12-06T17:48:34.177583+00:00',
                'finished_at': '2026-12-06T17:53:56.620531+00:00',
                'exit_code': 1,
            }), encoding='utf-8')
            (jobs / (ISOLATED_RESTORE_JOB + '.log')).write_text(
                'STAGE: isolated-database\n'
                'RUN: isolated-restore\n'
                f'UPGRADE STOPPED: CalledProcessError. Protected evidence: {run_dir}\n',
                encoding='utf-8',
            )
            (runtime / 'mvp' / 'LAST-REPORT.json').write_text(json.dumps({
                'status': 'failed',
                'stage': 'isolated-restore',
                'exception': 'CalledProcessError',
                'evidence': str(run_dir),
                'application_code_modified': False,
            }), encoding='utf-8')
            # Include an arbitrary non-regex-matched personal string ("Al-Qahtani Family Private Note")
            # to prove that structured-only output cannot leak PII even without regex matching!
            (run_dir / 'isolated-restore.log').write_text(
                'pg_restore: error: could not execute query: ERROR:  role "qorbaa_external_ro" does not exist\n'
                'Command was: GRANT SELECT ON TABLE public.person TO qorbaa_external_ro;\n'
                'Al-Qahtani Family Private Note — do_not_leak_this_key_123456\n'
                'phone=+966501234567 email=owner@example.com name=أحمد السالم\n',
                encoding='utf-8',
            )

            with (
                patch.object(c, 'BASE', base),
                patch.object(c, 'JOBS', jobs),
                patch.object(c, 'RUNTIME', runtime),
                patch.object(sre, 'DEPLOY_STATE_DIR', state),
                patch.object(c.os, 'geteuid', return_value=0),
            ):
                diag = c.control({'action': 'deploy-diagnose', 'id': ISOLATED_RESTORE_JOB}, role='sre')
                latest = c.control({'action': 'deploy-diagnose', 'id': 'latest'}, role='sre')
                job_res = c.control({'action': 'job-result', 'id': ISOLATED_RESTORE_JOB}, role='sre')

            self.assertEqual(diag['id'], ISOLATED_RESTORE_JOB)
            self.assertEqual(diag['stage'], 'isolated-restore')
            self.assertEqual(diag['error_class'], 'pg_restore_missing_role')
            self.assertEqual(diag['exception'], 'CalledProcessError')
            self.assertEqual(diag['error_signals'], ['pg_restore_error', 'missing_role_acl', 'grant_or_revoke_statement'])
            self.assertTrue(diag['evidence_bound'])
            self.assertFalse(diag['application_code_modified'])
            self.assertFalse(diag['owner_approval_required'])
            self.assertTrue(diag['raw_logs_withheld'])
            self.assertNotIn('scrubbed_excerpt', diag)
            self.assertNotIn('scrubbed_excerpt', job_res)
            self.assertEqual(latest['error_class'], 'pg_restore_missing_role')

            serialized = json.dumps(diag)
            for forbidden in (
                'Al-Qahtani', 'qorbaa_external_ro', 'do_not_leak_this_key_123456',
                '+966501234567', 'owner@example.com', 'أحمد',
            ):
                self.assertNotIn(forbidden, serialized)

    def test_later_last_report_is_never_misattributed_to_earlier_job(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            base = root / 'var'
            jobs = base / 'jobs'
            runtime = root / 'runtime'
            state = root / 'state'
            later_run_dir = state / '20261206T200000Z-ffff'
            for folder in (base, jobs, runtime / 'mvp', later_run_dir):
                folder.mkdir(parents=True, exist_ok=True)

            # Earlier job failed before emitting a run_id; later deploy overwrote LAST-REPORT.json with 'smoke'
            (jobs / (JOB2 + '.json')).write_text(json.dumps({
                'id': JOB2,
                'action': 'deploy',
                'sha': SHA,
                'status': 'failed',
                'started_epoch': 1765040000.0,
                'exit_code': 1,
            }), encoding='utf-8')
            (jobs / (JOB2 + '.log')).write_text('STAGE: storage-preflight\n', encoding='utf-8')
            (runtime / 'mvp' / 'LAST-REPORT.json').write_text(json.dumps({
                'status': 'failed',
                'stage': 'smoke',
                'exception': 'AssertionError',
                'evidence': str(later_run_dir),
                'application_code_modified': True,
            }), encoding='utf-8')

            with (
                patch.object(c, 'BASE', base),
                patch.object(c, 'JOBS', jobs),
                patch.object(c, 'RUNTIME', runtime),
                patch.object(sre, 'DEPLOY_STATE_DIR', state),
                patch.object(c.os, 'geteuid', return_value=0),
            ):
                diag = c.control({'action': 'deploy-diagnose', 'id': JOB2}, role='sre')

            self.assertFalse(diag['evidence_bound'])
            self.assertEqual(diag['stage'], 'storage-preflight')
            self.assertEqual(diag['error_class'], 'storage_insufficient')
            self.assertNotEqual(diag['stage'], 'smoke')
            self.assertFalse(diag['application_code_modified'])


class BackupQualificationAndPolicyTests(unittest.TestCase):
    def test_backup_qualification_requires_pinned_sha256_manifest_and_systemd_execstart(self):
        legacy_script = REPO_ROOT / 'ops' / 'oracle' / 'runtime' / 'backup' / 'qorbaa-backup.sh'
        with tempfile.TemporaryDirectory() as tmp:
            d = pathlib.Path(tmp)
            env_file = d / 'backup.env'
            kh = d / 'sftp_known_hosts'
            kh.write_text('backup.example.invalid ssh-ed25519 AAAA\n', encoding='utf-8')
            env_file.write_text(
                'QORBAA_BACKUP_RECIPIENT=age1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq\n'
                'QORBAA_OCI_BACKUP=oci-s3:qorbaa-bucket\n'
                'QORBAA_OFFSITE=independent-sftp:qorbaa-dir\n'
                f'QORBAA_BACKUP_SFTP_KNOWN_HOSTS={kh}\n',
                encoding='utf-8',
            )
            # 1. Missing manifest -> fails closed
            with patch.object(sre, '_systemd_execstart_matches', return_value=True):
                q_missing = sre.verify_backup_producer_qualified(
                    script_path=legacy_script, env_file=env_file, manifest_path=d / 'missing.json', require_root=False
                )
            self.assertFalse(q_missing['qualified'])
            self.assertIn('approved_manifest_missing_or_symlink', q_missing['failures'])

            # 2. Wrong SHA-256 (e.g., legacy script installed instead of approved encrypted producer) -> fails closed
            manifest = d / 'approved-backup-producer.json'
            manifest.write_text(json.dumps({
                'script_path': str(legacy_script),
                'script_sha256': '0' * 64,
            }), encoding='utf-8')
            with patch.object(sre, '_systemd_execstart_matches', return_value=True):
                q_bad_sha = sre.verify_backup_producer_qualified(
                    script_path=legacy_script, env_file=env_file, manifest_path=manifest, require_root=False
                )
            self.assertFalse(q_bad_sha['qualified'])
            self.assertIn('backup_script_sha256_mismatch', q_bad_sha['failures'])

            # 3. Matching SHA-256 but systemd ExecStart points elsewhere -> fails closed
            script = d / 'qorbaa-backup.sh'
            script.write_text(QUALIFIED_BACKUP_SCRIPT, encoding='utf-8')
            good_sha = hashlib.sha256(script.read_bytes()).hexdigest()
            manifest.write_text(json.dumps({
                'script_path': str(script),
                'script_sha256': good_sha,
            }), encoding='utf-8')
            with patch.object(sre, '_systemd_execstart_matches', return_value=False):
                q_bad_unit = sre.verify_backup_producer_qualified(
                    script_path=script, env_file=env_file, manifest_path=manifest, require_root=False
                )
            self.assertFalse(q_bad_unit['qualified'])
            self.assertIn('systemd_execstart_mismatch', q_bad_unit['failures'])

            # 4. Exact SHA-256 match + exact systemd ExecStart + valid backup.env -> qualified, zero secrets leaked
            try:
                env_file.chmod(0o600)
                manifest.chmod(0o600)
                script.chmod(0o755)
            except OSError:
                pass
            fake_systemd = subprocess.CompletedProcess(
                ['systemctl'], 0,
                stdout=(
                    f'ExecStart={{ path={script} ; argv[]={script} ; ignore_errors=no }}\n'
                    'ExecStartPre=\nExecStartPost=\n'
                    f'EnvironmentFiles=-{env_file} (ignore_errors=yes)\n'
                    'DropInPaths=\n'
                ),
                stderr='',
            )
            with patch.object(sre, '_run_cmd', return_value=fake_systemd):
                q_ok = sre.verify_backup_producer_qualified(
                    safe_env={}, script_path=script, env_file=env_file, manifest_path=manifest, require_root=False
                )
            self.assertTrue(q_ok['qualified'], q_ok['failures'])
            self.assertTrue(q_ok['offsite_configured'])
            serialized = json.dumps(q_ok)
            for secret_val in ('oci-s3', 'independent-sftp', 'age1qqq', str(kh)):
                self.assertNotIn(secret_val, serialized)

            # 5. DropInPaths or multiple ExecStart commands or different EnvironmentFiles -> rejected
            for bad_stdout in (
                f'ExecStart={{ path={script} ; argv[]={script} }}\nEnvironmentFiles=-{env_file}\nDropInPaths=/etc/systemd/system/qorbaa-backup.service.d/override.conf\n',
                f'ExecStart={{ path={script} ; argv[]={script} }} ; {{ path=/bin/sh ; argv[]=/bin/sh }}\nEnvironmentFiles=-{env_file}\nDropInPaths=\n',
                f'ExecStart={{ path={script} ; argv[]={script} }}\nEnvironmentFiles=/tmp/other.env\nDropInPaths=\n',
            ):
                bad_proc = subprocess.CompletedProcess(['systemctl'], 0, stdout=bad_stdout, stderr='')
                with patch.object(sre, '_run_cmd', return_value=bad_proc):
                    self.assertFalse(sre._systemd_execstart_matches('qorbaa-backup.service', script, {}, expected_env_file=env_file))

    def test_backup_retry_policy_blocks_unqualified_producer_and_enforces_single_retry(self):
        unqualified = {
            'producer_qualified': False,
            'qualification_failures': ['backup_script_sha256_mismatch'],
            'backup': {'state': 'failing', 'lastOk': None},
            'offsite': {'state': 'failing'},
            'offsite_configured': True,
            'service': {'result': 'failed'},
        }
        du = sre.evaluate_backup_retry_policy(unqualified, {'backup_retries': []}, now=1796560000)
        self.assertFalse(du['allowed'])
        self.assertEqual(du['reason'], 'backup_producer_unqualified')
        self.assertTrue(du['escalate_to_owner'])

        failing = {
            'producer_qualified': True,
            'qualification_failures': [],
            'backup': {'state': 'failing', 'lastOk': '2026-12-05T10:00:00+00:00'},
            'offsite': {'state': 'ok'},
            'offsite_configured': True,
            'service': {'result': 'failed'},
        }
        d1 = sre.evaluate_backup_retry_policy(failing, {'backup_retries': []}, now=1796560000)
        self.assertTrue(d1['allowed'])

        d2 = sre.evaluate_backup_retry_policy(failing, {'backup_retries': [1796559000]}, now=1796560000)
        self.assertFalse(d2['allowed'])
        self.assertEqual(d2['reason'], 'retry_limit_reached')
        self.assertTrue(d2['escalate_to_owner'])

    def test_service_restart_requires_two_incident_layer1_failures_not_lifetime_restart_count(self):
        with self.assertRaises(ValueError):
            sre.evaluate_service_restart_policy('db', {'running': False, 'state': 'exited', 'recent_layer1_restarts': 5}, {})

        # Healthy container -> denied
        d0 = sre.evaluate_service_restart_policy(
            'api', {'running': True, 'state': 'running', 'health': 'healthy', 'restart_count': 5, 'recent_layer1_restarts': 3}, {}, now=10000
        )
        self.assertFalse(d0['allowed'])
        self.assertEqual(d0['reason'], 'service_healthy')

        # Stale lifetime restart_count=10 but only 0 or 1 restarts in CURRENT incident -> DENIED per D-056!
        for recent_count in (0, 1):
            d_stale = sre.evaluate_service_restart_policy(
                'api',
                {'running': False, 'state': 'exited', 'health': 'unhealthy', 'restart_count': 10, 'recent_layer1_restarts': recent_count},
                {},
                now=10000,
            )
            self.assertFalse(d_stale['allowed'])
            self.assertEqual(d_stale['reason'], 'layer1_incident_failures_not_proven')
            self.assertFalse(d_stale['escalate_to_owner'])

        # Impaired container with >= 2 Layer-1 failures in CURRENT incident -> allowed
        crashed_api = {'running': False, 'state': 'exited', 'health': 'unhealthy', 'restart_count': 2, 'recent_layer1_restarts': 2}
        d1 = sre.evaluate_service_restart_policy('api', crashed_api, {}, now=10000)
        self.assertTrue(d1['allowed'])

        # Within 15-minute cooldown -> denied + escalate
        d2 = sre.evaluate_service_restart_policy('api', crashed_api, {'service_restarts': {'api': [9500]}}, now=10000)
        self.assertFalse(d2['allowed'])
        self.assertEqual(d2['reason'], 'restart_cooldown')
        self.assertTrue(d2['escalate_to_owner'])

        # Reached daily limit (2 in 24h) -> denied + escalate
        d3 = sre.evaluate_service_restart_policy('api', crashed_api, {'service_restarts': {'api': [1000, 5000]}}, now=10000)
        self.assertFalse(d3['allowed'])
        self.assertEqual(d3['reason'], 'restart_limit_reached')
        self.assertTrue(d3['escalate_to_owner'])

    def test_remediation_actions_are_disabled_by_default_on_server(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = pathlib.Path(tmp)
            jobs = base / 'jobs'
            jobs.mkdir()
            with (
                patch.object(c, 'BASE', base),
                patch.object(c, 'JOBS', jobs),
                patch.object(c.os, 'geteuid', return_value=0),
                patch.object(c, 'unit_active', return_value=False),
                patch.object(c, '_spawn_worker') as spawn,
            ):
                r_backup = c.control({'action': 'backup-retry', 'id': JOB2}, role='sre')
                r_restart = c.control({'action': 'service-restart', 'service': 'api', 'id': JOB3}, role='sre')
                spawn.assert_not_called()
            self.assertEqual(r_backup['status'], 'denied')
            self.assertEqual(r_backup['reason'], 'remediation_disabled_by_default')
            self.assertTrue(r_backup['escalate_to_owner'])
            self.assertEqual(r_restart['status'], 'denied')
            self.assertEqual(r_restart['reason'], 'remediation_disabled_by_default')
            self.assertTrue(r_restart['escalate_to_owner'])
            audit_entries = [json.loads(ln) for ln in (base / 'audit.jsonl').read_text(encoding='utf-8').splitlines()]
            self.assertEqual([e['outcome'] for e in audit_entries], ['disabled', 'disabled'])

    def test_mandatory_audit_failure_blocks_state_changing_workers(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = pathlib.Path(tmp)
            jobs = base / 'jobs'
            jobs.mkdir()
            # Enable opt-in flags to prove mandatory audit still blocks workers when opt-in is on.
            (base / 'sre-backup-retry.enabled').write_text('', encoding='utf-8')
            (base / 'sre-service-restart.enabled').write_text('', encoding='utf-8')
            qualified_failing_backup = {
                'status': 'warning',
                'producer_qualified': True,
                'qualification_failures': [],
                'backup': {'state': 'failing', 'lastOk': None},
                'offsite': {'state': 'ok', 'lastOk': None},
                'offsite_configured': True,
                'service': {'result': 'failed'},
            }
            crashed_containers = {
                'api': {'running': False, 'state': 'exited', 'health': 'unhealthy', 'restart_count': 3, 'recent_layer1_restarts': 2},
                'web': {'running': True, 'state': 'running', 'health': 'healthy', 'restart_count': 0, 'recent_layer1_restarts': 0},
                'db': {'running': True, 'state': 'running', 'health': 'healthy', 'restart_count': 0, 'recent_layer1_restarts': 0},
            }
            with (
                patch.object(c, 'BASE', base),
                patch.object(c, 'JOBS', jobs),
                patch.object(c.os, 'geteuid', return_value=0),
                patch.object(c, 'unit_active', return_value=False),
                patch.object(c, 'remediation_enabled', return_value=True),
                patch.object(c, '_spawn_worker') as spawn,
                patch.object(sre, 'backup_status', return_value=qualified_failing_backup),
                patch.object(sre, 'inspect_containers', return_value=crashed_containers),
                patch.object(sre, 'append_audit', side_effect=OSError('audit disk full')),
            ):
                with self.assertRaises(OSError):
                    c.control({'action': 'backup-retry', 'id': JOB2}, role='sre')
                with self.assertRaises(OSError):
                    c.control({'action': 'service-restart', 'service': 'api', 'id': JOB3}, role='sre')
                with self.assertRaises(OSError):
                    c.control({'action': 'deploy', 'sha': SHA, 'id': JOB4}, role='deploy')
                spawn.assert_not_called()

    def test_recent_layer1_restarts_counts_nonzero_die_and_resets_on_healthy(self):
        events_stdout = '\n'.join([
            json.dumps({'time': 1005, 'Action': 'die', 'Actor': {'Attributes': {'exitCode': '1'}}}),
            json.dumps({'time': 1010, 'Action': 'health_status: healthy', 'Actor': {'Attributes': {}}}),
            json.dumps({'time': 1020, 'Action': 'die', 'Actor': {'Attributes': {'exitCode': '137'}}}),
            json.dumps({'time': 1025, 'Action': 'die', 'Actor': {'Attributes': {'exitCode': '0'}}}),
            json.dumps({'time': 1030, 'Action': 'restart', 'Actor': {'Attributes': {}}}),
            json.dumps({'time': 1040, 'Action': 'die', 'Actor': {'Attributes': {'exitCode': '1'}}}),
        ])
        fake_events = subprocess.CompletedProcess(['docker'], 0, stdout=events_stdout, stderr='')
        with patch.object(sre, '_run_cmd', return_value=fake_events):
            count = sre._recent_layer1_restarts('cid123', {}, since_epoch=1000, until_epoch=1100)
        # First die (1005) was reset by healthy (1010); exitCode 0 (1025) and manual restart (1030) ignored -> 2 crashes (1020, 1040)
        self.assertEqual(count, 2)

    def test_corrupt_policy_state_fails_closed_and_upstream_strings_are_sanitized(self):
        with tempfile.TemporaryDirectory() as tmp:
            bad_policy = pathlib.Path(tmp) / 'sre-policy.json'
            bad_policy.write_text('{corrupt json', encoding='utf-8')
            with self.assertRaises(ValueError):
                sre.load_policy_state(bad_policy, strict=True)

        fake_ps = subprocess.CompletedProcess(['docker'], 0, stdout='api_cid\n', stderr='')
        fake_ops = subprocess.CompletedProcess(['docker'], 0, stdout=json.dumps({
            'backup': {'state': 'ok', 'lastOk': 'NOT-A-TIMESTAMP PII=أحمد', 'lastFail': '2026-12-06T10:00:00Z', 'bytes': 100, 'tables': 5},
            'offsite': {'state': 'ok', 'lastOk': None, 'lastFail': None, 'bytes': None, 'tables': None},
            'restore_test': {'state': 'ok', 'lastOk': None, 'lastFail': None, 'bytes': None, 'tables': None},
            'warning': False,
        }), stderr='')
        with patch.object(sre, '_run_cmd', side_effect=[fake_ps, fake_ops]):
            cleaned, status = sre._read_ops_cli_status({})
        self.assertEqual(status, 'ok')
        self.assertIsNone(cleaned['backup']['lastOk'])
        self.assertEqual(cleaned['backup']['lastFail'], '2026-12-06T10:00:00Z')

    def test_install_blocks_when_sre_or_deploy_or_backup_unit_is_active(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = pathlib.Path(tmp)
            (base / 'active-sre').write_text(JOB2, encoding='utf-8')

            def fake_sre_active(args, **kw):
                if 'is-active' in args and args[-1] == f'qorbaa-sre-{JOB2}.service':
                    return subprocess.CompletedProcess(args, 0, stdout='active\n', stderr='')
                return subprocess.CompletedProcess(args, 0, stdout='inactive\n', stderr='')

            with patch.object(install.subprocess, 'run', side_effect=fake_sre_active):
                with self.assertRaises(SystemExit):
                    install.assert_no_active_operations(base)

            (base / 'active-sre').unlink()

            def fake_list_units_failed(args, **kw):
                if 'list-units' in args:
                    return subprocess.CompletedProcess(args, 1, stdout='', stderr='dbus error')
                return subprocess.CompletedProcess(args, 0, stdout='', stderr='')

            with patch.object(install.subprocess, 'run', side_effect=fake_list_units_failed):
                with self.assertRaises(SystemExit):
                    install.assert_no_active_operations(base)

            def fake_queued_job(args, **kw):
                if 'list-jobs' in args:
                    return subprocess.CompletedProcess(args, 0, stdout='42 qorbaa-backup.service start waiting\n', stderr='')
                return subprocess.CompletedProcess(args, 0, stdout='', stderr='')

            with patch.object(install.subprocess, 'run', side_effect=fake_queued_job):
                with self.assertRaises(SystemExit):
                    install.assert_no_active_operations(base)

            def fake_all_idle(args, **kw):
                return subprocess.CompletedProcess(args, 0, stdout='', stderr='')

            with patch.object(install.subprocess, 'run', side_effect=fake_all_idle):
                install.assert_no_active_operations(base)


class SreWorkflowContractTests(unittest.TestCase):
    def test_sre_workflow_uses_separate_sre_key_and_account(self):
        wf_path = REPO_ROOT / '.github' / 'workflows' / 'oracle-sre-ops.yml'
        text = wf_path.read_text(encoding='utf-8')
        self.assertIn('name: Qorbaa SRE operations', text)
        self.assertIn('workflow_dispatch:', text)
        self.assertNotIn('\n  push:', text)
        self.assertNotIn('\n  pull_request:', text)
        self.assertIn('permissions: {}', text)
        self.assertIn('StrictHostKeyChecking=yes', text)
        self.assertIn('ORACLE_SRE_KEY', text)
        self.assertNotIn('ORACLE_DEPLOY_KEY', text)
        self.assertIn('qorbaa-sre@84.13.138.215', text)
        self.assertNotIn('qorbaa-deploy@', text)
        self.assertNotIn('- deploy\n', text)
        self.assertNotIn('- rollback\n', text)
        self.assertIn('QORBAA_SRE_RESULT_JSON_START', text)
        embedded = re.search(r"(?ms)^[ \t]*python3 - <<'PY'\n(.*?)^[ \t]*PY[ \t]*$", text)
        self.assertIsNotNone(embedded)
        ast.parse(textwrap.dedent(embedded.group(1)))


if __name__ == '__main__':
    unittest.main()
