import importlib.util,pathlib,unittest
from unittest import mock
RUNTIME=pathlib.Path(__file__).resolve().parents[1]/'runtime'
spec=importlib.util.spec_from_file_location('family_ingress_release',RUNTIME/'mvp-upgrade.py')
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
class FamilyIngress(unittest.TestCase):
    def test_wildcard_preserves_apex_and_explicit_hosts_and_is_idempotent(self):
        original='qorbaa.com {\n tls {\n issuer acme\n }\n}\nwww.qorbaa.com {\n respond 200\n}\n'
        with mock.patch.object(r,'KIT',RUNTIME):
            route=r.route_text()
            candidate=r.family_host_config(original,route)
            self.assertIn('header_up X-Forwarded-Host {http.request.host}',candidate)
            self.assertNotIn('header_up X-Forwarded-Host qorbaa.com',candidate)
            self.assertIn('tls /etc/caddy/family-tls/origin.pem /etc/caddy/family-tls/origin.key',candidate)
            self.assertIn('www.qorbaa.com {\n respond 200\n}',candidate)
            self.assertEqual(candidate,r.family_host_config(candidate,route))
            with self.assertRaises(RuntimeError):r.family_host_config(original+'*.qorbaa.com {\n respond 200\n}\n',route)
    def test_manifest_routes_to_api_and_is_not_cached(self):
        template=(RUNTIME/'mvp/Caddyfile').read_text()
        block=template.split('handle @manifest {',1)[1].split('handle /api/*',1)[0]
        self.assertIn('header Cache-Control "no-store"',block)
        self.assertIn('reverse_proxy api:3000',block)
    def test_unknown_host_does_not_pass_with_general_manifest(self):
        with mock.patch.object(r,'health',return_value=(200,{'cache-control':'no-store'},b'{"name":"general"}')):
            with self.assertRaises(AssertionError):r.family_smoke('unknown.qorbaa.com')
        with mock.patch.object(r,'health',side_effect=[(404,{'cache-control':'no-store'},b'{"error":"app_unavailable"}'),(200,{'cache-control':'no-store'},b'{"name":"general"}')]):
            r.family_smoke('unknown.qorbaa.com')
