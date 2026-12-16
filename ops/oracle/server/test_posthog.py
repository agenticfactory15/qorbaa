import base64,importlib.util,json,os,pathlib,tempfile,unittest
# PostHog through the approved Oracle deployment (D-098): settings only from the private store; no value inline in
# compose; integrations (Google, Web Push, mail) kept; the CSP allows the PostHog host.
spec=importlib.util.spec_from_file_location('release',pathlib.Path(__file__).resolve().parents[1]/'runtime'/'mvp-upgrade.py')
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
KEY='phc_'+'A1b2C3d4'*5;SALT=base64.b64encode(os.urandom(32)).decode()
def store(d,text,mode=0o600):
 p=pathlib.Path(d)/'posthog.env';p.write_text(text);p.chmod(mode);return p
class PostHogStoreTests(unittest.TestCase):
 def test_absent_store_means_off(self):
  with tempfile.TemporaryDirectory() as d:
   self.assertEqual(r.posthog_settings(pathlib.Path(d)/'none.env'),{})
   self.assertEqual(r.write_posthog_files({},d,d),(None,None,'off'))
 def test_valid_store(self):
  with tempfile.TemporaryDirectory() as d:
   v=r.posthog_settings(store(d,'# PostHog\nPOSTHOG_KEY='+KEY+'\nPOSTHOG_HOST="https://us.i.posthog.com"\nANALYTICS_SALT='+SALT+'\n'),require_root=False)
   self.assertEqual(v,{'POSTHOG_KEY':KEY,'POSTHOG_HOST':'https://us.i.posthog.com','ANALYTICS_SALT':SALT})
 def test_refusals_never_echo_values(self):
  cases=[('POSTHOG_KEY='+KEY+'\nPOSTHOG_HOST=https://eu.i.posthog.com\nANALYTICS_SALT='+SALT,'POSTHOG_HOST'),
         ('POSTHOG_KEY=sk_live_secretvalue\nPOSTHOG_HOST=https://us.i.posthog.com\nANALYTICS_SALT='+SALT,'POSTHOG_KEY'),
         ('POSTHOG_KEY='+KEY+'\nPOSTHOG_HOST=https://us.i.posthog.com\nANALYTICS_SALT=c2hvcnQ=','ANALYTICS_SALT'),
         ('POSTHOG_KEY='+KEY+'\nPOSTHOG_HOST=https://us.i.posthog.com','missing'),
         ('POSTHOG_KEY='+KEY+'\nPOSTHOG_HOST=https://us.i.posthog.com\nANALYTICS_SALT='+SALT+'\nNOTES_KEY=topsecret','only'),
         ('POSTHOG_KEY='+KEY+'\nPOSTHOG_KEY='+KEY+'\nPOSTHOG_HOST=https://us.i.posthog.com\nANALYTICS_SALT='+SALT,'twice')]
  for text,word in cases:
   with self.subTest(word=word),tempfile.TemporaryDirectory() as d:
    with self.assertRaises(ValueError) as e:r.posthog_settings(store(d,text),require_root=False)
    msg=str(e.exception);self.assertIn(word,msg)
    for secret in [KEY,SALT,'sk_live_secretvalue','topsecret']:self.assertNotIn(secret,msg)
 def test_store_must_be_private(self):
  with tempfile.TemporaryDirectory() as d:
   p=store(d,'POSTHOG_KEY='+KEY,0o644)
   with self.assertRaises(PermissionError):r.posthog_settings(p,require_root=False)
   p.chmod(0o600)
   if os.geteuid()!=0:
    with self.assertRaises(PermissionError):r.posthog_settings(p)
 def test_files_written_private_and_web_gets_only_public_values(self):
  with tempfile.TemporaryDirectory() as d,tempfile.TemporaryDirectory() as run:
   v={'POSTHOG_KEY':KEY,'POSTHOG_HOST':'https://us.i.posthog.com','ANALYTICS_SALT':SALT}
   api,web,tag=r.write_posthog_files(v,d,run)
   self.assertEqual(oct(api.stat().st_mode&0o777),'0o600');self.assertEqual(oct(web.stat().st_mode&0o777),'0o600')
   self.assertEqual(web.read_text(),'VITE_POSTHOG_KEY='+KEY+'\nVITE_POSTHOG_HOST=https://us.i.posthog.com\n')
   self.assertNotIn(SALT,web.read_text())
   self.assertTrue(tag.startswith('on-'));self.assertNotIn(KEY,tag)
class ComposeTests(unittest.TestCase):
 def test_integrations_kept_and_posthog_never_inline(self):
  with tempfile.TemporaryDirectory() as d:
   api={'environment':{'NODE_ENV':'production','PUSH_WORKER':'on','GOOGLE_CLIENT_ID':'g-id','GOOGLE_CLIENT_SECRET':'g-secret','VAPID_PUBLIC_KEY':'vp','VAPID_PRIVATE_KEY':'vs','MAIL_TRANSPORT':'dev-console','POSTHOG_KEY':KEY,'POSTHOG_HOST':'https://us.i.posthog.com','ANALYTICS_SALT':SALT}}
   analytics=pathlib.Path(d)/'analytics.env'
   out=r.api_env_files(api,d,analytics)
   self.assertEqual(out['environment'],{'NODE_ENV':'production','PUSH_WORKER':'on'})
   self.assertEqual(out['env_file'],[str(pathlib.Path(d)/'integrations.env'),str(analytics)])
   text=(pathlib.Path(d)/'integrations.env').read_text()
   for k in ['GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','VAPID_PUBLIC_KEY','VAPID_PRIVATE_KEY','MAIL_TRANSPORT']:self.assertIn(k+'=',text)
   self.assertNotIn('POSTHOG',text);self.assertNotIn(SALT,json.dumps(out))
 def test_mail_settings_are_integrations_and_never_lost(self):
  # D-301: the SMTP settings live in integrations.env. When an inline optional key forces a rewrite of that file,
  # the mail settings read from it must be written back, and a secret written inline must move into it.
  with tempfile.TemporaryDirectory() as d:
   integ=str(pathlib.Path(d)/'integrations.env')
   expanded={'environment':{'NODE_ENV':'production','VAPID_PUBLIC_KEY':'vp','GOOGLE_CLIENT_ID':'g-id','MAIL_TRANSPORT':'smtp','SMTP_HOST':'smtp.resend.com','SMTP_PORT':'465','SMTP_USER':'resend','SMTP_PASS':'re_synthetic','MAIL_FROM':'no-reply@qorbaa.test'}}
   original={'environment':{'NODE_ENV':'production','VAPID_PUBLIC_KEY':'vp'},'env_file':[integ]}
   out=r.api_env_files(expanded,d,None,original)
   self.assertEqual(out['environment'],{'NODE_ENV':'production'})
   self.assertEqual(out['env_file'],[integ])
   text=pathlib.Path(integ).read_text()
   for k in ['MAIL_TRANSPORT','SMTP_HOST','SMTP_PORT','SMTP_USER','SMTP_PASS','MAIL_FROM','GOOGLE_CLIENT_ID','VAPID_PUBLIC_KEY']:self.assertIn(k+'=',text)
   inline=r.api_env_files({'environment':{'SMTP_PASS':'re_inline','MAIL_FROM':'no-reply@qorbaa.test'}},d,None)
   self.assertNotIn('re_inline',json.dumps(inline))
   self.assertIn('SMTP_PASS="re_inline"',pathlib.Path(integ).read_text())
 def test_without_analytics_the_old_layout_stays(self):
  with tempfile.TemporaryDirectory() as d:
   out=r.api_env_files({'environment':{'GOOGLE_CLIENT_ID':'g'}},d,None)
   self.assertEqual(out['env_file'],[str(pathlib.Path(d)/'integrations.env')])
   self.assertNotIn('env_file',r.api_env_files({'environment':{'NODE_ENV':'production'}},d,None))
 def test_csp_allows_posthog_only_for_connections(self):
  r.KIT=pathlib.Path(__file__).resolve().parents[1]/'runtime'
  route=r.route_text()
  self.assertIn("connect-src 'self' https://us.i.posthog.com;",route)
  self.assertIn("script-src 'self';",route)
  self.assertEqual(route.count('posthog'),1)
class PreservationTests(unittest.TestCase):
 def test_existing_env_file_references_are_kept(self):
  with tempfile.TemporaryDirectory() as d:
   ops='/opt/qurba/.deploy/other.env';integ=str(pathlib.Path(d)/'integrations.env');analytics=pathlib.Path(d)/'analytics.env'
   for existing in [[ops,integ],[{'path':ops,'required':True},{'path':integ,'required':True}],ops]:
    with self.subTest(existing=existing):
     api={'environment':{'GOOGLE_CLIENT_ID':'g','POSTHOG_KEY':KEY},'env_file':existing}
     out=r.api_env_files(api,d,analytics)['env_file']
     paths=[e['path'] if isinstance(e,dict) else e for e in out]
     self.assertEqual(paths[0],ops)                      # kept first, in its own form
     if isinstance(existing,list):self.assertEqual(out[:2],existing)
     self.assertEqual(paths.count(integ),1 if isinstance(existing,list) else 1)
     self.assertEqual(paths[-1],str(analytics));self.assertEqual(len(paths),len(set(paths)))
 def test_turning_analytics_off_drops_only_its_file(self):
  with tempfile.TemporaryDirectory() as d:
   ops='/opt/qurba/.deploy/other.env';analytics=str(pathlib.Path(d)/'analytics.env')
   out=r.api_env_files({'environment':{},'env_file':[ops,analytics]},d,None)
   self.assertEqual(out['env_file'],[ops])
 def test_production_compose_keeps_push_and_maintenance_workers_on(self):
  src=(pathlib.Path(__file__).resolve().parents[1]/'runtime'/'mvp-upgrade.py').read_text()
  self.assertIn("'MAINTENANCE_WORKER':'on','PUSH_WORKER':'on'})",src)
  self.assertNotIn("'PUSH_WORKER':'off'})",src)  # the isolated test containers still pass -e PUSH_WORKER=off
class ComposeGeneratorTests(unittest.TestCase):
 def test_generated_compose_keeps_push_on_and_env_file_references(self):
  from unittest.mock import patch
  with tempfile.TemporaryDirectory() as d:
   root=pathlib.Path(d);(root/'.deploy/pilot-secrets').mkdir(parents=True)
   ops=str(root/'ops.env');analytics=root/'.deploy/pilot-secrets/analytics.env'
   live={'services':{'api':{'image':'old','environment':{'PUSH_WORKER':'off','VAPID_PUBLIC_KEY':'vp','VAPID_PRIVATE_KEY':'vs','GOOGLE_CLIENT_ID':'g','POSTHOG_KEY':KEY},'env_file':[ops]},
                     'web':{'image':'oldw','volumes':[]}},'secrets':{}}
   with patch.object(r,'ROOT',root),patch.object(r,'MVP',root),patch.object(r,'out',return_value=json.dumps(live)):
    raw={'services':{'api':{'environment':{'PUSH_WORKER':'off','VAPID_PUBLIC_KEY':'vp','VAPID_PRIVATE_KEY':'vs','GOOGLE_CLIENT_ID':'g','POSTHOG_KEY':KEY},'env_file':[ops]},'web':{}}}
    data=json.loads(r.compose('api:new','web:new','172.20.0.0/16',analytics,raw))
   api=data['services']['api']
   self.assertEqual(api['environment']['PUSH_WORKER'],'on')
   self.assertEqual(api['env_file'],[ops,str(root/'.deploy/pilot-secrets/integrations.env'),str(analytics)])
   self.assertNotIn('POSTHOG_KEY',api['environment']);self.assertNotIn(KEY,json.dumps(data))
   self.assertIn('VAPID_PRIVATE_KEY=',(root/'.deploy/pilot-secrets/integrations.env').read_text())
import shutil,subprocess
HAVE_COMPOSE=shutil.which('docker') and subprocess.run(['docker','compose','version'],capture_output=True).returncode==0
@unittest.skipUnless(HAVE_COMPOSE,'docker compose is not installed')
class RealComposeTests(unittest.TestCase):
 """Regression (Codex, ea7aabc): `docker compose config` inlines env_file values and drops the references. The
 generator must carry the original references from the unnormalized config. Uses the real docker compose CLI."""
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.d=pathlib.Path(self.tmp.name)
  (self.d/'.deploy/pilot-secrets').mkdir(parents=True)
  (self.d/'ops.env').write_text('OPS_SETTING=ops-value\n')
  self.integ=self.d/'.deploy/pilot-secrets/integrations.env'
  self.integ.write_text('VAPID_PRIVATE_KEY="vapid-secret"\nGOOGLE_CLIENT_SECRET="google-secret"\n')
  (self.d/'db.env').write_text('POSTGRES_DB=qorbaa_pilot\n')
  self.file=self.d/'compose.yaml'
  self.file.write_text('services:\n  api:\n    image: api:old\n    secrets: [db_password]\n    env_file:\n      - ./ops.env\n      - path: '+str(self.integ)+'\n        required: true\n    environment:\n      PUSH_WORKER: "off"\n      MAIL_TRANSPORT: dev-console\n  web:\n    image: web:old\n    volumes:\n      - ./site:/srv:ro\n  db:\n    image: postgres:16\n    env_file: ./db.env\nsecrets:\n  db_password:\n    file: ./db_password\n')
  (self.d/'db_password').write_text('pw\n');(self.d/'.deploy/pilot-secrets/notes_key').write_text('nk\n')
  self.cmd=['docker','compose','-p','qorbaa-regression','-f',str(self.file)]
 def tearDown(self):self.tmp.cleanup()
 def effective(self,path):
  return json.loads(subprocess.run(['docker','compose','-p','qorbaa-regression','-f',str(path),'config','--format','json'],check=True,capture_output=True).stdout)['services']
 def generate(self,analytics):
  from unittest.mock import patch
  with patch.object(r,'ROOT',self.d),patch.object(r,'MVP',self.d),patch.object(r,'P',self.cmd):
   text=r.compose('api:new','web:new','172.20.0.0/16',analytics)
  out=self.d/'generated.json';out.write_text(text);return text,out
 def test_original_references_survive_normalization(self):
  analytics=self.d/'.deploy/pilot-secrets/analytics.env'
  analytics.write_text('POSTHOG_KEY='+KEY+'\nPOSTHOG_HOST=https://us.i.posthog.com\nANALYTICS_SALT='+SALT+'\n')
  text,out=self.generate(analytics)
  gen=json.loads(text)['services']
  paths=[r.env_path(e) for e in gen['api']['env_file']]
  self.assertEqual(paths,[str(self.d/'ops.env'),str(self.integ),str(analytics)])
  self.assertEqual(gen['api']['environment']['PUSH_WORKER'],'on')
  self.assertEqual([r.env_path(e) for e in r.env_file_list(gen['db']['env_file'])],[str(self.d/'db.env')])
  for secret in ['ops-value','vapid-secret','google-secret',KEY,SALT,'qorbaa_pilot']:self.assertNotIn(secret,text)
  # What the API actually gets from the generated file: everything, through the references.
  eff=self.effective(out)
  api=eff['api']['environment']
  self.assertEqual(api['OPS_SETTING'],'ops-value');self.assertEqual(api['VAPID_PRIVATE_KEY'],'vapid-secret');self.assertEqual(api['GOOGLE_CLIENT_SECRET'],'google-secret')
  self.assertEqual(api['MAIL_TRANSPORT'],'dev-console');self.assertEqual(api['PUSH_WORKER'],'on')
  self.assertEqual(api['POSTHOG_KEY'],KEY);self.assertEqual(api['POSTHOG_HOST'],'https://us.i.posthog.com')
  self.assertEqual(eff['db']['environment']['POSTGRES_DB'],'qorbaa_pilot')
  # The inline mail setting moved to integrations.env with the values already there kept.
  integ=self.integ.read_text()
  for k in ['VAPID_PRIVATE_KEY','GOOGLE_CLIENT_SECRET','MAIL_TRANSPORT']:self.assertIn(k+'=',integ)
 def test_regenerating_from_the_generated_file_is_stable_and_analytics_can_be_turned_off(self):
  analytics=self.d/'.deploy/pilot-secrets/analytics.env'
  analytics.write_text('POSTHOG_KEY='+KEY+'\nPOSTHOG_HOST=https://us.i.posthog.com\nANALYTICS_SALT='+SALT+'\n')
  text,out=self.generate(analytics)
  shutil.copyfile(out,self.file)                      # as the deployment installs it
  text2,out2=self.generate(analytics)
  self.assertEqual(json.loads(text2)['services']['api']['env_file'],json.loads(text)['services']['api']['env_file'])
  shutil.copyfile(out2,self.file)
  text3,out3=self.generate(None)                      # store removed: analytics off
  self.assertNotIn('analytics.env',text3)
  api=self.effective(out3)['api']['environment']
  self.assertNotIn('POSTHOG_KEY',api);self.assertEqual(api['VAPID_PRIVATE_KEY'],'vapid-secret');self.assertEqual(api['OPS_SETTING'],'ops-value')
 def test_rollback_restores_references_not_inline_values(self):
  from unittest.mock import patch
  normalized=json.loads(subprocess.run(self.cmd+['config','--format','json'],check=True,capture_output=True).stdout)
  with patch.object(r,'P',self.cmd):raw=r.raw_config()
  for name,svc in normalized['services'].items():r.restore_env_files(svc,raw['services'][name])
  text=json.dumps(normalized)
  for secret in ['ops-value','vapid-secret','google-secret']:self.assertNotIn(secret,text)
  out=self.d/'rollback.json';out.write_text(text)
  api=self.effective(out)['api']['environment']
  self.assertEqual(api['OPS_SETTING'],'ops-value');self.assertEqual(api['PUSH_WORKER'],'off');self.assertEqual(api['VAPID_PRIVATE_KEY'],'vapid-secret')
if __name__=='__main__':unittest.main()
