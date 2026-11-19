import importlib.util,json,os,pathlib,shutil,subprocess,tempfile,unittest
from unittest import mock
# install.py must carry the configuration the site actually runs (not /opt/qurba/deploy-kit/compose.yaml, which held an
# old fdeac3d image, PUSH_WORKER=off and only the backend network), with its env_file references, prove it equivalent,
# and only then move the runtime pointer.
spec=importlib.util.spec_from_file_location('install',pathlib.Path(__file__).resolve().parent/'install.py')
i=importlib.util.module_from_spec(spec);spec.loader.exec_module(i)
HAVE_COMPOSE=shutil.which('docker') and subprocess.run(['docker','compose','version'],capture_output=True).returncode==0
ACTIVE='''{"name":"qorbaa-pilot","services":{
 "api":{"image":"qorbaa-mvp-api:b7de6732193f","env_file":[{"path":"%(d)s/pilot-secrets/integrations.env","required":true},{"path":"%(d)s/pilot-secrets/analytics.env","required":true}],
        "environment":{"PUSH_WORKER":"on","MAINTENANCE_WORKER":"on"},"networks":{"backend":null,"edge":null},"secrets":["db_password"]},
 "web":{"image":"qorbaa-mvp-web:b7de6732193f","networks":{"edge":null},"volumes":[{"type":"bind","source":"./Caddyfile","target":"/etc/caddy/Caddyfile","read_only":true}]},
 "db":{"image":"postgres:16","env_file":"./db.env","networks":{"backend":null}}},
 "networks":{"backend":{"internal":true},"edge":{}},"secrets":{"db_password":{"file":"%(d)s/pilot-secrets/db_password"}}}'''
STALE='''services:
  api:
    image: qorbaa-mvp-api:fdeac3d00000
    environment: {PUSH_WORKER: "off"}
    networks: [backend]
networks:
  backend: {}
'''
@unittest.skipUnless(HAVE_COMPOSE,'docker compose is not installed')
class CarryCompose(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();d=self.d=pathlib.Path(self.tmp.name)
        (d/'pilot-secrets').mkdir();(d/'pilot-secrets/integrations.env').write_text('VAPID_PRIVATE_KEY="vapid-secret"\nGOOGLE_CLIENT_SECRET="google-secret"\n')
        (d/'pilot-secrets/analytics.env').write_text('ANALYTICS_SALT=salt-secret\n');(d/'pilot-secrets/db_password').write_text('pw\n')
        self.active=d/'runtime-old';self.active.mkdir();(self.active/'db.env').write_text('POSTGRES_DB=qorbaa_pilot\n');(self.active/'Caddyfile').write_text('')
        (self.active/'compose.yaml').write_text(ACTIVE%{'d':d})
        (d/'deploy-kit').mkdir();(d/'deploy-kit/compose.yaml').write_text(STALE)
        self.new=d/'runtime-new';self.new.mkdir()
        self.chown=mock.patch('os.chown',lambda *a:None);self.chown.start()   # CI does not run as root
    def tearDown(self):self.chown.stop();self.tmp.cleanup()
    def test_the_active_configuration_is_carried_with_references_and_proven_equivalent(self):
        active=i.carry_compose([self.active/'compose.yaml'],self.new/'compose.yaml')
        text=(self.new/'compose.yaml').read_text();cfg=json.loads(text)
        self.assertEqual(oct((self.new/'compose.yaml').stat().st_mode&0o777),'0o600')
        api=cfg['services']['api']
        self.assertEqual([e['path'] for e in api['env_file']],[str(self.d/'pilot-secrets/integrations.env'),str(self.d/'pilot-secrets/analytics.env')])
        self.assertEqual(api['image'],'qorbaa-mvp-api:b7de6732193f');self.assertEqual(api['environment']['PUSH_WORKER'],'on')
        self.assertEqual(set(cfg['networks']),{'backend','edge'})
        self.assertEqual(cfg['services']['web']['volumes'][0]['source'],str(self.active/'Caddyfile'))   # made absolute
        for secret in ['vapid-secret','google-secret','salt-secret','qorbaa_pilot']:self.assertNotIn(secret,text)
        self.assertEqual(active['services']['api']['environment']['VAPID_PRIVATE_KEY'],'vapid-secret')   # and still resolves
        self.assertFalse((self.new/'compose.yaml.new').exists())
    def test_installing_onto_the_active_file_itself_never_loses_it(self):
        before=json.loads(subprocess.run(['docker','compose','-p','qorbaa-pilot','-f',str(self.active/'compose.yaml'),'config','--format','json'],check=True,capture_output=True).stdout)
        i.carry_compose([self.active/'compose.yaml'],self.active/'compose.yaml')
        after=json.loads(subprocess.run(['docker','compose','-p','qorbaa-pilot','-f',str(self.active/'compose.yaml'),'config','--format','json'],check=True,capture_output=True).stdout)
        self.assertEqual(before,after)
    def test_a_configuration_that_does_not_survive_the_move_is_refused_and_nothing_is_replaced(self):
        # A ${...} interpolation would resolve differently once moved: refused.
        (self.active/'compose.yaml').write_text(STALE.replace('fdeac3d00000','${API_TAG:-x}'))
        with self.assertRaises(SystemExit):i.carry_compose([self.active/'compose.yaml'],self.new/'compose.yaml')
        self.assertFalse((self.new/'compose.yaml').exists())
    def test_the_stale_deploy_kit_file_is_not_what_gets_installed(self):
        with mock.patch.object(i,'out',side_effect=self.fake_out):files=i.active_compose_files()
        self.assertEqual(files,[self.active/'compose.yaml'])          # from the running containers' labels
        i.carry_compose(files,self.new/'compose.yaml')
        self.assertNotIn('fdeac3d',(self.new/'compose.yaml').read_text())
    def fake_out(self,args):
        a=[str(x) for x in args]
        if 'ps' in a:return 'c1\nc2\n'
        if 'inspect' in a:return json.dumps([{'Config':{'Labels':{'com.docker.compose.project.config_files':str(self.active/'compose.yaml')}}}])
        raise AssertionError(a)
class ActiveFiles(unittest.TestCase):
    def test_refuses_to_guess(self):
        with tempfile.TemporaryDirectory() as d,mock.patch.object(i,'LIB',pathlib.Path(d)):
            with mock.patch.object(i,'out',return_value=''),self.assertRaises(SystemExit) as e:i.active_compose_files()
            self.assertIn('refusing to guess',str(e.exception))
            two=lambda a:'c1\nc2' if 'ps' in a else json.dumps([{'Config':{'Labels':{'com.docker.compose.project.config_files':'/a/'+a[-1]+'.yaml'}}}])
            with mock.patch.object(i,'out',side_effect=two),self.assertRaises(SystemExit) as e:i.active_compose_files()
            self.assertIn('different Compose files',str(e.exception))
    def test_switch_runtime_replaces_the_link_in_one_step(self):
        with tempfile.TemporaryDirectory() as d,mock.patch.object(i,'LIB',pathlib.Path(d)):
            (pathlib.Path(d)/'runtime-a').mkdir();(pathlib.Path(d)/'runtime-b').mkdir()
            i.switch_runtime('runtime-a');i.switch_runtime('runtime-b')
            self.assertEqual(os.readlink(pathlib.Path(d)/'runtime'),'runtime-b');self.assertFalse((pathlib.Path(d)/'runtime.new').exists())
            (pathlib.Path(d)/'runtime').unlink();(pathlib.Path(d)/'runtime').mkdir()
            with self.assertRaises(SystemExit):i.switch_runtime('runtime-a')
if __name__=='__main__':unittest.main()
