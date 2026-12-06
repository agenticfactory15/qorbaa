"""Real PostgreSQL regression for the disposable Oracle restore. No external DB."""
import ast
from pathlib import Path
import os
import shutil
import subprocess
import time
import unittest
import uuid


class IsolatedRestore(unittest.TestCase):
    def test_grant_role_is_not_required_but_non_acl_failures_are_fatal(self):
        if not shutil.which("docker") or not Path("/var/run/docker.sock").is_socket():
            if os.getenv("GITHUB_ACTIONS") == "true":
                self.fail("Docker required for the isolated restore in hosted CI")
            self.skipTest("Docker unavailable")
        root = Path(__file__).resolve().parents[1]
        tree = ast.parse((root / "runtime" / "mvp-upgrade.py").read_text())
        calls = [n for n in ast.walk(tree) if isinstance(n, ast.Call)
                 and isinstance(n.func, ast.Name) and n.func.id == "log_run"
                 and n.args and isinstance(n.args[0], ast.Constant)
                 and n.args[0].value == "isolated-restore"]
        self.assertEqual(len(calls), 1)
        argv = calls[0].args[1].right.elts
        self.assertEqual([ast.literal_eval(el) for el in argv[:2]], ["exec", "-i"])
        self.assertIsInstance(argv[2], ast.Name)
        self.assertEqual(argv[2].id, "pg")
        self.assertEqual([ast.literal_eval(el) for el in argv[3:8]],
                         ["pg_restore", "-U", "qorbaa_pilot", "-d", "qorbaa_pilot"])
        flags = [ast.literal_eval(el) for el in argv[8:]]
        self.assertEqual(flags, ["--no-privileges", "--exit-on-error"])
        prefix = "qorbaa-acl-test-" + uuid.uuid4().hex[:12]
        src, dst = prefix + "-src", prefix + "-dst"

        env = {k: v for k, v in os.environ.items()
               if k not in {"DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS",
                            "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"}}

        def docker(*args, **kw):
            return subprocess.run(["docker", "--host=unix:///var/run/docker.sock", *args],
                                  capture_output=True, env=env, timeout=110,
                                  check=kw.pop("check", True), **kw)

        def sql(container, db, statement):
            return docker("exec", container, "psql", "-XAt", "-v", "ON_ERROR_STOP=1",
                          "-U", "qorbaa_pilot", "-d", db, "-c", statement).stdout.strip()

        def dump():
            return docker("exec", src, "pg_dump", "-U", "qorbaa_pilot",
                          "-Fc", "qorbaa_pilot").stdout

        def restore(db, archive, *restore_flags):
            return docker("exec", "-i", dst, "pg_restore", "-U", "qorbaa_pilot",
                          "-d", db, *restore_flags, input=archive, check=False)

        for container in (src, dst):
            docker("run", "--detach", "--network", "none", "--name", container,
                   "--tmpfs", "/var/lib/postgresql/data", "-e", "POSTGRES_USER=qorbaa_pilot",
                   "-e", "POSTGRES_DB=qorbaa_pilot", "-e",
                   "POSTGRES_PASSWORD=disposable-ci-test", "postgres:16-bookworm")
            self.addCleanup(docker, "rm", "-f", container, check=False)
            for _ in range(60):
                if docker("exec", container, "pg_isready", "-h", "127.0.0.1",
                          "-U", "qorbaa_pilot", "-d", "qorbaa_pilot",
                          check=False).returncode == 0:
                    break
                time.sleep(1)
            else:
                self.fail("Disposable PostgreSQL did not become ready")
            sql(container, "qorbaa_pilot", "CREATE ROLE app_owner NOLOGIN")

        sql(src, "qorbaa_pilot", """
            CREATE ROLE external_reader NOLOGIN;
            CREATE TABLE parent(id int PRIMARY KEY);
            CREATE TABLE child(id int PRIMARY KEY, parent_id int REFERENCES parent(id),
                               score int CHECK (score > 0));
            CREATE INDEX child_parent_idx ON child(parent_id);
            INSERT INTO parent VALUES (1);
            INSERT INTO child VALUES (10, 1, 42);
            ALTER TABLE parent OWNER TO app_owner;
            ALTER TABLE child OWNER TO app_owner;
            GRANT SELECT ON child TO external_reader;
        """)
        for name in ("old_flags", "new_flags", "bad_archive", "bad_owner", "bad_policy"):
            sql(dst, "postgres", "CREATE DATABASE " + name)
        archive = dump()
        before = restore("old_flags", archive, "--exit-on-error")
        self.assertNotEqual(before.returncode, 0)
        self.assertIn(b'role "external_reader" does not exist', before.stderr)
        self.assertIn(b"Command was: GRANT SELECT", before.stderr)
        after = restore("new_flags", archive, *flags)
        self.assertEqual(after.returncode, 0, after.stderr.decode())
        self.assertEqual(sql(dst, "new_flags", "SELECT c.id,p.id,c.score FROM child c "
                                              "JOIN parent p ON p.id=c.parent_id"), b"10|1|42")
        self.assertEqual(sql(dst, "new_flags", "SELECT tableowner FROM pg_tables WHERE "
                                              "schemaname='public' AND tablename='child'"), b"app_owner")
        self.assertEqual(sql(dst, "new_flags", "SELECT count(*) FROM pg_constraint WHERE "
                                              "conrelid='child'::regclass AND contype IN ('f','c','p')"), b"3")
        self.assertEqual(sql(dst, "new_flags", "SELECT to_regclass('public.child_parent_idx')"), b"child_parent_idx")
        self.assertEqual(sql(dst, "new_flags", "SELECT relacl IS NULL FROM pg_class "
                                              "WHERE oid='child'::regclass"), b"t")
        self.assertNotEqual(restore("bad_archive", b"not an archive", *flags).returncode, 0)
        sql(src, "qorbaa_pilot", "CREATE ROLE absent_owner NOLOGIN; ALTER TABLE parent OWNER TO absent_owner")
        missing_owner = restore("bad_owner", dump(), *flags)
        self.assertNotEqual(missing_owner.returncode, 0)
        self.assertIn(b'role "absent_owner" does not exist', missing_owner.stderr)
        sql(src, "qorbaa_pilot", """
            ALTER TABLE parent OWNER TO app_owner;
            ALTER TABLE child ENABLE ROW LEVEL SECURITY;
            CREATE POLICY restricted_read ON child FOR SELECT TO external_reader USING (true);
        """)
        missing_policy = restore("bad_policy", dump(), *flags)
        self.assertNotEqual(missing_policy.returncode, 0)
        self.assertIn(b'role "external_reader" does not exist', missing_policy.stderr)
        self.assertIn(b"Command was: CREATE POLICY", missing_policy.stderr)
