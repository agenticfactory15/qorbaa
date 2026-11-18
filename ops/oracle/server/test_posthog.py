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
if __name__=='__main__':unittest.main()
