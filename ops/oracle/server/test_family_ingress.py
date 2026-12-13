import importlib.util,pathlib,unittest,tempfile,ssl
from unittest import mock
RUNTIME=pathlib.Path(__file__).resolve().parents[1]/'runtime'
spec=importlib.util.spec_from_file_location('family_ingress_release',RUNTIME/'mvp-upgrade.py')
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
class FamilyIngress(unittest.TestCase):
    def test_origin_probe_rejects_untrusted_certificate_file(self):
        for uid,mode,symlink in [(1,0o640,False),(0,0o666,False),(0,0o640,True)]:
            with self.subTest(uid=uid,mode=mode,symlink=symlink),mock.patch.object(pathlib.Path,'is_file',return_value=True),mock.patch.object(pathlib.Path,'is_symlink',return_value=symlink),mock.patch.object(pathlib.Path,'stat',return_value=mock.Mock(st_uid=uid,st_mode=mode)):
                with self.assertRaisesRegex(RuntimeError,'root-owned'):
                    r.health(remote=False)
    def test_origin_certificate_trust_is_limited_to_direct_origin_probe(self):
        with tempfile.TemporaryDirectory() as directory:
            cert=pathlib.Path(directory)/'origin.pem';cert.write_text('public certificate fixture')
            for remote in [False,True]:
                context=mock.Mock(verify_flags=0)
                connection=mock.Mock()
                connection.getresponse.return_value.status=200
                connection.getresponse.return_value.getheaders.return_value=[]
                connection.getresponse.return_value.read.return_value=b'ok'
                stat=mock.Mock(st_uid=0,st_mode=0o640)
                with mock.patch.object(r,'FAMILY_TLS',pathlib.Path(directory)),mock.patch.object(pathlib.Path,'stat',return_value=stat),mock.patch.object(pathlib.Path,'is_file',return_value=True),mock.patch.object(pathlib.Path,'is_symlink',return_value=False),mock.patch.object(r.ssl,'create_default_context',return_value=context),mock.patch.object(r.http.client,'HTTPSConnection',return_value=connection):
                    self.assertEqual(r.health(remote=remote)[0],200)
                if remote:
                    context.load_verify_locations.assert_not_called()
                    self.assertEqual(context.verify_flags,0)
                else:
                    context.load_verify_locations.assert_called_once_with(cafile=str(cert))
                    self.assertTrue(context.verify_flags & ssl.VERIFY_X509_PARTIAL_CHAIN)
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
    def test_link_preview_routes_only_crawlers_of_family_links(self):
        # D-290: only link-preview crawlers of /f/<slug> reach the API preview; people keep the app shell.
        template=(RUNTIME/'mvp/Caddyfile').read_text()
        matcher=template.split('@linkpreview {',1)[1].split('handle @linkpreview {',1)[0]
        self.assertIn('path_regexp linkpreview ^/f/([A-Za-z0-9-]{1,64})$',matcher)
        self.assertIn('header_regexp User-Agent',matcher)
        self.assertIn('whatsapp',matcher)
        block=template.split('handle @linkpreview {',1)[1].split('@health',1)[0]
        self.assertIn('rewrite * /api/og/f/{re.linkpreview.1}',block)
        self.assertIn('reverse_proxy api:3000',block)
        self.assertLess(template.index('handle @linkpreview {'),template.index('try_files {path} /index.html'))
    def test_app_address_preview_routes_only_crawlers_of_the_root(self):
        # Owner decision 2026-12-13: the app's own address is the invitation; only crawlers of / reach the API preview.
        template=(RUNTIME/'mvp/Caddyfile').read_text()
        matcher=template.split('@apppreview {',1)[1].split('handle @apppreview {',1)[0]
        # Lead, owner report 2026-12-13: personal invitation links of the app address get the same preview.
        self.assertIn('path_regexp apppreview ^/(i/[A-Za-z0-9_-]{4,150}/?)?$',matcher)
        self.assertIn('header_regexp User-Agent',matcher)
        self.assertIn('whatsapp',matcher)
        block=template.split('handle @apppreview {',1)[1].split('@health',1)[0]
        self.assertIn('rewrite * /api/og/app',block)
        self.assertIn('reverse_proxy api:3000',block)
        self.assertLess(template.index('handle @apppreview {'),template.index('try_files {path} /index.html'))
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
