"""Contract checks for the backup restore timer; Docker is always a local stub."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "runtime/backup/qorbaa-restore-test.sh"
DOCKER = """#!/bin/sh
printf '%s\\n' "$*" >> "$TRACE"
case "$1" in
    ps) [ "$SCENARIO" != no_api ] && printf 'synthetic-api\\n'; exit 0 ;;
    exec) [ "$SCENARIO" != audit_error ] ;;
    compose)
        case "$9" in
            dropdb)
                if [ ! -f "$DROP_MARKER" ]; then
                    : > "$DROP_MARKER"
                    [ "$SCENARIO" != initial_cleanup ]
                else
                    [ "$SCENARIO" != cleanup ] && [ "$SCENARIO" != restore_and_cleanup ]
                fi ;;
            createdb) [ "$SCENARIO" != create_error ] ;;
            pg_restore)
                cat >/dev/null
                [ "$SCENARIO" != broken ] && [ "$SCENARIO" != restore_and_cleanup ] ;;
            psql)
                case "$*" in
                    *information_schema*)
                        [ "$SCENARIO" != table_query ] || exit 9
                        [ "$SCENARIO" != malformed ] && printf '9\\n' || printf 'invalid\\n' ;;
                    *person*)
                        [ "$SCENARIO" != person_query ] || exit 8
                        [ "$SCENARIO" != empty ] && printf '48\\n' || printf '0\\n' ;;
                    *) exit 95 ;;
                esac ;;
            *) exit 96 ;;
        esac ;;
    *) exit 99 ;;
esac
"""


def shell_path(path):
    """Git Bash accepts Unix-form drive paths; Linux paths are unchanged."""
    path = Path(path).resolve()
    if path.drive:
        return "/" + path.drive[0].lower() + "/" + path.as_posix()[3:]
    return path.as_posix()


class RestoreTimerContract(unittest.TestCase):
    def run_timer(self, scenario):
        shell = os.environ.get("QORBAA_TEST_SHELL") or shutil.which("sh")
        if not shell:
            self.skipTest("POSIX shell unavailable")
        with tempfile.TemporaryDirectory(prefix="qorbaa-restore-contract-") as work:
            root = Path(work)
            stub = root / "docker"
            stub.write_bytes(DOCKER.encode())
            stub.chmod(0o755)
            if scenario != "no_dump":
                (root / "qorbaa-synthetic.dump").write_bytes(b"placeholder")
            trace = root / "calls"
            # PATH contains only the stub and standard POSIX utilities. No real
            # Docker command, credential, PostgreSQL or network is accessible.
            cmd = (
                'PATH="$1:/usr/bin:/bin"; export PATH; '
                'QORBAA_BACKUP_DIR="$1"; TRACE="$1/calls"; DROP_MARKER="$1/drop"; '
                'QORBAA_COMPOSE="$1/not-a-real-compose.yaml"; SCENARIO="$2"; '
                'export QORBAA_BACKUP_DIR TRACE DROP_MARKER QORBAA_COMPOSE SCENARIO; '
                '[ "$(command -v docker)" = "$1/docker" ] || exit 98; '
                'exec sh "$3"'
            )
            done = subprocess.run(
                [shell, "-c", cmd, "restore-contract", shell_path(root), scenario,
                 shell_path(SCRIPT)],
                env={key: os.environ[key] for key in
                     ("PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "MSYSTEM")
                     if key in os.environ},
                capture_output=True, text=True, timeout=10, check=False,
            )
            self.assertNotEqual(done.returncode, 98, done.stderr)
            self.assertTrue(trace.is_file(), done.stderr)
            return done.returncode, trace.read_text().splitlines()

    def test_success_records_only_after_cleanup(self):
        rc, calls = self.run_timer("success")
        self.assertEqual(rc, 0, calls)
        self.assertIn("dropdb", calls[-2])
        self.assertIn("record restore_test ok --tables=9", calls[-1])
        self.assertEqual(sum("dropdb" in line for line in calls), 2)
        self.assertTrue(any("pg_restore" in line and "--exit-on-error" in line
                            for line in calls))
        self.assertEqual(sum("ON_ERROR_STOP=1" in line for line in calls), 2)

    def test_failures_are_not_masked_by_cleanup(self):
        failures = {
            "create_error": "could not create restore test database",
            "broken": "pg_restore failed",
            "table_query": "restore verification query failed",
            "person_query": "restore verification query failed",
            "empty": "restored but empty",
            "malformed": "invalid table count",
            "cleanup": "restore verified but cleanup failed",
            "restore_and_cleanup": "pg_restore failed; cleanup failed",
        }
        for scenario, note in failures.items():
            with self.subTest(scenario=scenario):
                rc, calls = self.run_timer(scenario)
                self.assertEqual(rc, 1, calls)
                self.assertIn(f"record restore_test fail --note={note}", calls[-1])
                self.assertEqual(sum("dropdb" in line for line in calls), 2)
                self.assertFalse(any("restore_test ok" in line for line in calls))

    def test_missing_dump_and_failed_initial_cleanup_do_not_create(self):
        for scenario, drops in (("no_dump", 0), ("initial_cleanup", 1)):
            with self.subTest(scenario=scenario):
                rc, calls = self.run_timer(scenario)
                self.assertEqual(rc, 1, calls)
                self.assertIn("record restore_test fail", calls[-1])
                self.assertEqual(sum("dropdb" in line for line in calls), drops)
                self.assertFalse(any("createdb" in line for line in calls))

    def test_cannot_signal_success_without_audit_record(self):
        rc, calls = self.run_timer("no_api")
        self.assertEqual(rc, 1, calls)
        self.assertIn("dropdb", calls[-1])
        self.assertFalse(any("record restore_test" in line for line in calls))
        rc, calls = self.run_timer("audit_error")
        self.assertEqual(rc, 1, calls)
        self.assertIn("record restore_test ok --tables=9", calls[-1])


if __name__ == "__main__":
    unittest.main()
