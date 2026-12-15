#!/usr/bin/env python3
"""Verify isolated /extracttree ingress, CSP scoping, compose isolation, and zero UI links in Qorbaa."""
import importlib.util
import json
import pathlib
import sys
import tempfile
import types
import unittest
from unittest import mock

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parents[2]
RUNTIME = HERE.parent / "runtime"


def load_upgrade():
    if sys.platform == "win32":
        for mod_name in ("pwd", "fcntl"):
            if mod_name not in sys.modules:
                sys.modules[mod_name] = types.ModuleType(mod_name)
    spec = importlib.util.spec_from_file_location("mvp_upgrade_extracttree", RUNTIME / "mvp-upgrade.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class TestExtracttreeIngress(unittest.TestCase):
    def test_caddyfile_routes_extracttree_before_spa_fallback(self):
        caddy = (RUNTIME / "mvp/Caddyfile").read_text(encoding="utf-8")
        self.assertIn("redir /extracttree /extracttree/ 308", caddy)
        self.assertIn("handle_path /extracttree/*", caddy)
        self.assertIn("reverse_proxy extracttree:8085", caddy)
        self.assertLess(caddy.index("handle_path /extracttree/*"), caddy.index("try_files {path} /index.html"))
        self.assertNotIn("basic_auth", caddy.lower())

    def test_route_text_scopes_extracttree_csp_without_weakening_main_csp(self):
        mod = load_upgrade()
        with tempfile.TemporaryDirectory() as td:
            kit = pathlib.Path(td)
            (kit / "public").mkdir()
            (kit / "public/cloudflare-networks.txt").write_text("173.245.48.0/20\n", encoding="utf-8")
            with mock.patch.object(mod, "KIT", kit):
                route = mod.route_text()
        self.assertIn("script-src 'self';", route)
        self.assertIn("@extracttree path /extracttree /extracttree/*", route)
        self.assertIn("header @extracttree Content-Security-Policy", route)

    def test_compose_adds_isolated_extracttree_without_qorbaa_secrets(self):
        mod = load_upgrade()
        base_cfg = {
            "services": {
                "db": {"image": "postgres:16"},
                "api": {"image": "api:old", "environment": {}, "networks": {"backend": None}},
                "web": {"image": "web:old", "volumes": [], "networks": {"backend": None}},
            },
            "secrets": {"db_password": {"file": "/tmp/db_password"}},
        }
        raw = {
            "services": {
                "db": {"image": "postgres:16"},
                "api": {"image": "api:old"},
                "web": {"image": "web:old"},
            }
        }
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            (root / ".deploy/pilot-secrets").mkdir(parents=True)
            with (
                mock.patch.object(mod, "ROOT", root),
                mock.patch.object(mod, "MVP", RUNTIME / "mvp"),
                mock.patch.object(mod, "out", return_value=json.dumps(base_cfg)),
            ):
                rendered = json.loads(
                    mod.compose("api:new", "web:new", "172.20.0.0/16", None, raw, extracttree_image="qorbaa-mvp-extracttree:abc")
                )
        svc = rendered["services"]["extracttree"]
        self.assertEqual(svc["image"], "qorbaa-mvp-extracttree:abc")
        self.assertNotIn("secrets", svc)
        self.assertNotIn("env_file", svc)
        self.assertEqual(svc["networks"], ["extracttree"])
        self.assertTrue(rendered["networks"]["extracttree"]["internal"])
        self.assertIn("extracttree", rendered["services"]["web"]["networks"])
        self.assertIn("backend", rendered["services"]["web"]["networks"])
        self.assertEqual(svc["cpus"], "1.0")

    def test_extracttree_is_optional_and_never_part_of_qorbaa_release(self):
        mod = load_upgrade()
        self.assertNotIn("extracttree", mod.BUILD_STAGES)
        with tempfile.TemporaryDirectory() as td:
            blocked = pathlib.Path(td) / "file"
            blocked.write_text("x", encoding="utf-8")
            with mock.patch.object(mod, "EXTRACTTREE_DATA", blocked), mock.patch.object(mod, "log_run") as log_run:
                self.assertIsNone(mod.build_extracttree("a" * 40, "run1"))
                log_run.assert_not_called()
        src = (RUNTIME / "mvp-upgrade.py").read_text(encoding="utf-8")
        self.assertIn("'--wait-timeout','180','api','web'])", src)

    def test_no_link_or_button_inside_qorbaa_web_screens(self):
        web_src = REPO / "apps/web/src"
        if web_src.exists():
            for p in web_src.rglob("*"):
                if p.is_file() and p.suffix in (".ts", ".tsx", ".js", ".jsx", ".html"):
                    txt = p.read_text(encoding="utf-8", errors="ignore")
                    self.assertNotIn("extracttree", txt.lower(), f"Unexpected UI reference in {p}")


if __name__ == "__main__":
    unittest.main()
