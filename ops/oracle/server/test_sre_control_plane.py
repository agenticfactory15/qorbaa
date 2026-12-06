"""Unit, scrubbing, policy-guard, and isolated-restore acceptance tests for Qorbaa SRE control plane."""
import ast
import importlib.util
import json
import pathlib
import re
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

SHA = 'b8e24359a863cf075c8d3636b0e31505d4cb839b'
ISOLATED_RESTORE_JOB = '0dd852096c97a247d75093c6'
JOB2 = '111111111111111111111111'
JOB3 = '222222222222222222222222'


class SreProtocolTests(unittest.TestCase):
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
                parsed = c.parse_command(raw)
                self.assertEqual(parsed, expected)
                self.assertEqual(c.validate_request(parsed), expected)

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


class ScrubbingTests(unittest.TestCase):
    def test_known_pii_and_secrets_never_survive_scrubbing(self):
        canaries = [
            'superSecretNotesKeyValue1234567890==',
            'postgresql://qorbaa_pilot:S3cr3tP4ss!@db:5432/qorbaa_pilot',
            'phc_1234567890abcdef1234567890',
            'gho_abcdefghijklmnopqrstuvwxyz123456',
            'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
            'founder.user@example.com',
            '+966501234567',
            '0559876543',
            '84.13.138.215',
            '2001:db8:85a3::8a2e:370:7334',
            '550e8400-e29b-41d4-a716-446655440000',
            'محمد بن عبدالله السالم',
            'qorbaa_secret_role',
            'PRIVATE_KEY_BODY_SECRET',
        ]
        raw_log = '\n'.join([
            'ERROR: NOTES_KEY=superSecretNotesKeyValue1234567890==',
            'ERROR: DATABASE_URL=postgresql://qorbaa_pilot:S3cr3tP4ss!@db:5432/qorbaa_pilot',
            'ERROR: POSTHOG_KEY=phc_1234567890abcdef1234567890',
            'ERROR: Authorization: Bearer gho_abcdefghijklmnopqrstuvwxyz123456',
            'ERROR: token eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
            'ERROR: failed for founder.user@example.com phone +966501234567 or 0559876543 from 84.13.138.215 and 2001:db8:85a3::8a2e:370:7334',
            'ERROR: person 550e8400-e29b-41d4-a716-446655440000 name محمد بن عبدالله السالم',
            'pg_restore: error: could not execute query: ERROR: role "qorbaa_secret_role" does not exist',
            'INSERT INTO person (id, first_name) VALUES (1, \'محمد\');',
            '-----BEGIN OPENSSH PRIVATE KEY-----',
            'PRIVATE_KEY_BODY_SECRET',
            '-----END OPENSSH PRIVATE KEY-----',
        ])
        scrubbed = scrub.extract_relevant_lines(raw_log, max_lines=25, salt='incident-1')
        joined = '\n'.join(scrubbed)
        for canary in canaries:
            with self.subTest(canary=canary):
                self.assertNotIn(canary, joined)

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


class IsolatedRestoreAcceptanceTests(unittest.TestCase):
    """Requirement #8: diagnose the recent isolated-restore failure without owner intervention."""

    def test_diagnose_recent_isolated_restore_failure(self):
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

            # Exact job record shape from failed deploy run 47681340984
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
            (run_dir / 'isolated-restore.log').write_text(
                'pg_restore: error: could not execute query: ERROR:  role "qorbaa_external_ro" does not exist\n'
                'Command was: GRANT SELECT ON TABLE public.person TO qorbaa_external_ro;\n'
                'NOTES_KEY=do_not_leak_this_key_123456\n'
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
                diag = c.control({'action': 'deploy-diagnose', 'id': ISOLATED_RESTORE_JOB})
                latest = c.control({'action': 'deploy-diagnose', 'id': 'latest'})
                job_res = c.control({'action': 'job-result', 'id': ISOLATED_RESTORE_JOB})

            self.assertEqual(diag['id'], ISOLATED_RESTORE_JOB)
            self.assertEqual(diag['stage'], 'isolated-restore')
            self.assertEqual(diag['error_class'], 'pg_restore_missing_role')
            self.assertEqual(diag['exception'], 'CalledProcessError')
            self.assertFalse(diag['application_code_modified'])
            self.assertFalse(diag['owner_approval_required'])
            self.assertTrue(diag['raw_logs_withheld'])
            self.assertEqual(latest['error_class'], 'pg_restore_missing_role')
            self.assertEqual(job_res['stage'], 'isolated-restore')

            serialized = json.dumps(diag)
            self.assertIn('pg_restore', serialized)
            self.assertIn('[REDACTED_ROLE]', serialized)
            for forbidden in ('qorbaa_external_ro', 'do_not_leak_this_key_123456', '+966501234567', 'owner@example.com', 'أحمد'):
                self.assertNotIn(forbidden, serialized)

            # Audit log recorded the diagnostic calls
            audit_lines = (base / 'audit.jsonl').read_text(encoding='utf-8').splitlines()
            self.assertGreaterEqual(len(audit_lines), 3)
            self.assertEqual(json.loads(audit_lines[0])['action'], 'deploy-diagnose')
            self.assertEqual(json.loads(audit_lines[0])['error_class'], 'pg_restore_missing_role')


class PolicyAndStatusTests(unittest.TestCase):
    def test_backup_retry_policy_enforces_single_agent_retry_and_escalation(self):
        healthy = {
            'backup': {'state': 'ok', 'lastOk': '2026-12-06T10:00:00+00:00'},
            'offsite': {'state': 'ok'},
            'offsite_configured': True,
            'service': {'result': 'success'},
        }
        d0 = sre.evaluate_backup_retry_policy(healthy, {'backup_retries': []}, now=1796560000)
        self.assertFalse(d0['allowed'])
        self.assertEqual(d0['reason'], 'backup_healthy_or_not_failed')

        failing = {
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

    def test_service_restart_policy_enforces_health_cooldown_and_limits(self):
        with self.assertRaises(ValueError):
            sre.evaluate_service_restart_policy('db', {'running': False, 'state': 'exited'}, {})

        healthy_api = {'running': True, 'state': 'running', 'health': 'healthy', 'restart_count': 0}
        d0 = sre.evaluate_service_restart_policy('api', healthy_api, {}, now=10000)
        self.assertFalse(d0['allowed'])
        self.assertEqual(d0['reason'], 'service_healthy')

        crashed_api = {'running': False, 'state': 'exited', 'health': 'unhealthy', 'restart_count': 3}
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

    def test_control_backup_retry_and_service_restart_spawn_and_deny(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = pathlib.Path(tmp)
            jobs = base / 'jobs'
            jobs.mkdir()
            failing_backup = {
                'status': 'warning',
                'backup': {'state': 'failing', 'lastOk': None},
                'offsite': {'state': 'ok', 'lastOk': None},
                'offsite_configured': False,
                'service': {'result': 'failed'},
            }
            unhealthy_containers = {
                'api': {'running': False, 'state': 'exited', 'health': 'unhealthy', 'restart_count': 2},
                'web': {'running': True, 'state': 'running', 'health': 'healthy', 'restart_count': 0},
                'db': {'running': True, 'state': 'running', 'health': 'healthy', 'restart_count': 0},
            }
            with (
                patch.object(c, 'BASE', base),
                patch.object(c, 'JOBS', jobs),
                patch.object(c.os, 'geteuid', return_value=0),
                patch.object(c, 'unit_active', return_value=False),
                patch.object(c, '_spawn_worker') as spawn,
                patch.object(sre, 'backup_status', return_value=failing_backup),
                patch.object(sre, 'inspect_containers', return_value=unhealthy_containers),
            ):
                # First backup retry succeeds in queueing
                r1 = c.control({'action': 'backup-retry', 'id': JOB2})
                self.assertEqual(r1['status'], 'queued')
                spawn.assert_called_once_with(JOB2, 'backup-retry')

                # Second backup retry with new job id is denied by policy (retry_limit_reached)
                r2 = c.control({'action': 'backup-retry', 'id': JOB3})
                self.assertEqual(r2['status'], 'denied')
                self.assertEqual(r2['reason'], 'retry_limit_reached')
                self.assertTrue(r2['escalate_to_owner'])
                self.assertEqual(spawn.call_count, 1)

                # Healthy web restart is denied
                r3 = c.control({'action': 'service-restart', 'service': 'web', 'id': '333333333333333333333333'})
                self.assertEqual(r3['status'], 'denied')
                self.assertEqual(r3['reason'], 'service_healthy')

                # Crashed api restart is allowed and spawns worker
                r4 = c.control({'action': 'service-restart', 'service': 'api', 'id': '444444444444444444444444'})
                self.assertEqual(r4['status'], 'queued')
                self.assertEqual(r4['service'], 'api')
                self.assertEqual(spawn.call_count, 2)

    def test_backup_status_never_leaks_offsite_remote_value(self):
        with tempfile.TemporaryDirectory() as tmp:
            env_file = pathlib.Path(tmp) / 'backup.env'
            env_file.write_text('QORBAA_OFFSITE=secret-remote-name:qorbaa-bucket\n', encoding='utf-8')
            ops_payload = {
                'backup': {'state': 'ok', 'lastOk': '2026-12-06T00:10:00Z', 'lastFail': None, 'bytes': 4096, 'tables': 42},
                'offsite': {'state': 'ok', 'lastOk': '2026-12-06T00:11:00Z', 'lastFail': None, 'bytes': 4096, 'tables': None},
                'restore_test': {'state': 'ok', 'lastOk': '2026-12-01T01:00:00Z', 'lastFail': None, 'bytes': None, 'tables': 42},
                'warning': False,
            }
            with (
                patch.object(sre, '_read_ops_cli_status', return_value=(ops_payload, 'ok')),
                patch.object(sre, '_systemctl_show', return_value={'unit': 'u', 'active_state': 'inactive', 'result': 'success'}),
            ):
                b = sre.backup_status({}, pathlib.Path(tmp) / 'policy.json', env_file=env_file)
                rt = sre.restore_test_status({})
            self.assertEqual(b['status'], 'ok')
            self.assertTrue(b['offsite_configured'])
            self.assertNotIn('secret-remote-name', json.dumps(b))
            self.assertEqual(rt['status'], 'ok')
            self.assertFalse(rt['production_restore_allowed'])


class SreWorkflowContractTests(unittest.TestCase):
    def test_sre_workflow_is_bounded_and_separates_owner_actions(self):
        wf_path = REPO_ROOT / '.github' / 'workflows' / 'oracle-sre-ops.yml'
        text = wf_path.read_text(encoding='utf-8')
        self.assertIn('name: Qorbaa SRE operations', text)
        self.assertIn('workflow_dispatch:', text)
        self.assertNotIn('\n  push:', text)
        self.assertNotIn('\n  pull_request:', text)
        self.assertIn('permissions: {}', text)
        self.assertIn('StrictHostKeyChecking=yes', text)
        self.assertNotIn('- deploy\n', text)
        self.assertNotIn('- rollback\n', text)
        self.assertIn('QORBAA_SRE_RESULT_JSON_START', text)
        embedded = re.search(r"(?ms)^[ \t]*python3 - <<'PY'\n(.*?)^[ \t]*PY[ \t]*$", text)
        self.assertIsNotNone(embedded)
        ast.parse(textwrap.dedent(embedded.group(1)))


if __name__ == '__main__':
    unittest.main()
