import ast,base64,importlib.util,json,os,pathlib,subprocess,tempfile,unittest
from unittest import mock
# The whole upgrade() entrypoint against a fake host (Docker, Compose, git, Caddy, systemd): catches what helper
# tests cannot, such as a local variable shadowing the stage() function (UnboundLocalError before any build).
HERE=pathlib.Path(__file__).resolve().parents[1]/'runtime'/'mvp-upgrade.py'
def load():
    spec=importlib.util.spec_from_file_location('release_e2e',HERE);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
H=lambda c:'sha256:'+c*64
TARGET='b'*40;PREV='ca05157'+'0'*33;NOTES=base64.b64encode(b'\x01'*32).decode()
class Host:
    """A fake Oracle host: images by ID and tag (a build or `docker tag` moves a tag), containers, Compose state."""
    def __init__(self,missing_live=False):
        self.images={};self.tags={};self.calls=[];self.n=0;self.containers={};self.switched=False;self.tcp_probe_count=0
        self.live={'api':H('1'),'web':H('2'),'db':H('3')}
        for s,i in self.live.items():
            if not (missing_live and s in ('api','web')):self.add(i,PREV,['qorbaa-mvp-'+s+':'+PREV[:12]] if s!='db' else ['postgres:16'])
    def add(self,iid,rev,tags=()):
        self.images[iid]={'Id':iid,'Architecture':'arm64','Created':'2026-11-18T10:00:00','Config':{'Labels':{'org.opencontainers.image.revision':rev}}}
        for t in tags:self.tags[t]=iid
    def resolve(self,ref):return self.tags.get(ref,ref) if self.tags.get(ref,ref) in self.images else None
    def compose_cfg(self):
        return {'name':'qorbaa-pilot','services':{'api':{'image':'qorbaa-mvp-api:x','environment':{'PUSH_WORKER':'off'},'secrets':[{'source':'db_password'}]},'web':{'image':'qorbaa-mvp-web:x','volumes':[]},'db':{'image':'postgres:16'}},'secrets':{'db_password':{'file':'/x/db_password'}}}
    def __call__(self,args,**kw):
        a=[str(x) for x in (args if isinstance(args,list) else [args])];self.calls.append(a)
        res=lambda out=b'',code=0:subprocess.CompletedProcess(a,code,out,b'')
        if 'git' in a:
            sub=a[a.index('git')+3:]
            return res({('status','--porcelain'):b'',('rev-parse','HEAD'):PREV.encode(),('rev-parse','origin/main'):TARGET.encode()}.get(tuple(sub),b''))
        if a[0] in ('caddy','systemctl'):return res()
        if 'compose' in a:
            if 'ps' in a:return res(('c-'+a[-1]).encode())
            if 'psql' in a:return res(b'17')
            if 'pg_dump' in a:
                kw.get('stdout') and kw['stdout'].write(b'dump');return res()
            if 'config' in a:
                if '-q' in a:return res()
                cfg=self.compose_cfg()
                if '--no-normalize' in a:cfg['services']['api']['env_file']=['/x/integrations.env']
                return res(json.dumps(cfg).encode())
            if 'up' in a:self.switched=True
            return res()
        if 'image' in a and 'inspect' in a:
            iid=self.resolve(a[-1])
            if not iid:return res(b'[]',1)
            d=dict(self.images[iid]);d['RepoTags']=[t for t,i in self.tags.items() if i==iid];return res(json.dumps([d]).encode())
        if 'tag' in a:
            i=a.index('tag');self.tags[a[i+2]]=self.resolve(a[i+1]);return res()
        if 'build' in a:
            self.n+=1;iid='sha256:'+format(self.n+4,'064x');tag=a[a.index('-t')+1]
            rev=[x for x in a if x.startswith('REVISION=')][0][9:];self.add(iid,rev,[tag])
            self.images[iid]['Config']['Labels'].update(a[i+1].split('=',1) for i,v in enumerate(a) if v=='--label')
            return res()
        if 'network' in a:
            return res(json.dumps([{'IPAM':{'Config':[{'Subnet':'172.20.0.0/16'}]}}]).encode() if 'inspect' in a else b'')
        if 'inspect' in a:
            out=[]
            for c in a[a.index('inspect')+1:]:
                if c.startswith('c-'):
                    s=c[2:];image=self.candidate[s] if (self.switched and s in ('api','web')) else self.live[s]
                    out.append({'Image':image,'Config':{'Env':['NOTES_KEY='+NOTES,'NODE_ENV=production'],'Labels':{'com.docker.compose.service':s,'org.opencontainers.image.revision':PREV}}})
                else:out.append({'Image':self.resolve(self.containers[c])})
            return res(json.dumps(out).encode())
        if 'run' in a:
            if '-d' in a:
                self.n+=1;c='tc-'+str(self.n);self.containers[c]=a[-1];return res(c.encode())
            if any('seed-demo' in x for x in a):return res(b'invite https://web:8443/i/'+b'A'*43)
            return res()
        if 'exec' in a:
            if 'pg_isready' in a and '127.0.0.1' in a:
                self.tcp_probe_count+=1
                return res(code=1 if self.tcp_probe_count<3 else 0)
            if 'psql' in a:return res(b'17')
            return res()
        return res()
class UpgradeEntrypoint(unittest.TestCase):
    def setUp(self):
        self.r=load();self.tmp=tempfile.TemporaryDirectory();d=pathlib.Path(self.tmp.name)
        src=d/'source/services/api/migrations';src.mkdir(parents=True)
        for i in range(1,18):(src/f'{i:03d}_x.sql').write_text('')
        for p in ['kit/mvp','state','root/.deploy']:(d/p).mkdir(parents=True)
        (d/'Caddyfile').write_text('qorbaa.com {\n tls {\n }\n}\n')
        import shutil;shutil.copytree(HERE.parent/'public',d/'kit/public');shutil.copyfile(HERE.parent/'mvp/Caddyfile',d/'kit/mvp/Caddyfile')
        self.d=d
    def tearDown(self):self.tmp.cleanup()
    def run_upgrade(self,host,run_id,check_only=False,maintenance_effect=None):
        r=self.r;d=self.d;run=d/'state'/run_id;run.mkdir()
        host.candidate={}
        orig_check=r.check_candidates
        def capture(tags,previous,target):
            built=orig_check(tags,previous,target);host.candidate.update({k:built[k] for k in ('api','web')});return built
        def maintenance(**kwargs):
            host.calls.append(['storage-maintenance',kwargs])
            if maintenance_effect:maintenance_effect(kwargs)
        patches=[mock.patch('subprocess.run',host),mock.patch.object(r,'ROOT',d/'root'),mock.patch.object(r,'SOURCE',d/'source'),mock.patch.object(r,'STATE',d/'state'),
                 mock.patch.object(r,'KIT',d/'kit'),mock.patch.object(r,'MVP',d/'kit/mvp'),mock.patch.object(r,'HOST',d/'Caddyfile'),mock.patch.object(r,'RUN',run,create=True),
                 mock.patch.object(r,'REVIEWED_PAIR',d/'state/reviewed-rollback.json'),mock.patch.object(r,'POSTHOG_STORE',d/'none.env'),mock.patch.object(r,'smoke',lambda:None),
                 mock.patch.object(r,'check_candidates',capture),mock.patch('os.uname',lambda:mock.Mock(machine='aarch64')),mock.patch('time.sleep',lambda s:None),
                 mock.patch.object(r,'storage_maintenance',side_effect=maintenance),
                 mock.patch('pwd.getpwuid',lambda uid:mock.Mock(pw_name='ubuntu'))]
        for p in patches:p.start()
        try:r.upgrade(check_only)
        finally:
            for p in reversed(patches):p.stop()
        return run
    def test_the_stage_function_is_never_shadowed_by_a_local_name(self):
        tree=ast.parse(HERE.read_text())
        module_funcs={n.name for n in tree.body if isinstance(n,ast.FunctionDef)}
        for f in [n for n in ast.walk(tree) if isinstance(n,ast.FunctionDef)]:
            local={n.id for n in ast.walk(f) if isinstance(n,ast.Name) and isinstance(n.ctx,ast.Store)}|{x.arg for x in f.args.args}
            calls={n.func.id for n in ast.walk(f) if isinstance(n,ast.Call) and isinstance(n.func,ast.Name)}
            self.assertFalse((local&calls&module_funcs),f.name+' shadows '+str(local&calls&module_funcs))
    def test_full_upgrade_pins_before_building_and_switches_to_this_runs_candidates(self):
        host=Host();run=self.run_upgrade(host,'20261119T081900Z-ab12')
        first_tag=next(i for i,c in enumerate(host.calls) if 'tag' in c);first_build=next(i for i,c in enumerate(host.calls) if 'build' in c)
        self.assertLess(first_tag,first_build)                                   # pinned before any build
        maintenance=[(n,c[1]) for n,c in enumerate(host.calls) if c[0]=='storage-maintenance']
        self.assertEqual(len(maintenance),2)
        self.assertLess(first_tag,maintenance[0][0]);self.assertLess(maintenance[0][0],first_build)
        self.assertEqual(maintenance[0][1]['minimum_free'],8*1024**3)
        self.assertGreater(maintenance[1][0],max(n for n,c in enumerate(host.calls) if 'up' in c))
        builds=[c[c.index('-t')+1] for c in host.calls if 'build' in c]
        self.assertEqual(builds,['qorbaa-mvp-'+x+':'+TARGET[:12]+'-20261119T081900Z-ab12' for x in ('check','api','web','browser')])
        self.assertEqual(json.loads((run/'built-images.json').read_text()),dict(zip(self.r.BUILD_STAGES,map(host.tags.__getitem__,builds))))
        self.assertEqual(host.tags['qorbaa-mvp-rollback-api:20261119T081900Z-ab12'],host.live['api'])
        compat=[c for c in host.calls if 'run' in c and '-d' in c and any('-old' in x for x in c)]
        self.assertEqual(compat[0][-1],'qorbaa-mvp-rollback-api:20261119T081900Z-ab12')   # the pinned image, not a candidate
        compose=json.loads((self.d/'kit/compose.yaml').read_text())
        self.assertEqual(compose['services']['api']['image'],builds[1]);self.assertEqual(compose['services']['api']['environment']['PUSH_WORKER'],'on')
        self.assertEqual(compose['services']['api']['env_file'][0],'/x/integrations.env')
        state=json.loads((self.d/'state/current.json').read_text())
        self.assertEqual((state['phase'],state['images']['api'],state['rollback_source']),('complete',host.live['api'],'live'))
        self.assertEqual(json.loads((self.d/'kit/mvp/LAST-REPORT.json').read_text())['commit'],TARGET)
    def test_restore_waits_for_the_final_tcp_server(self):
        host=Host()
        run=self.run_upgrade(host,'isolated-tcp',check_only=True)
        probes=[i for i,c in enumerate(host.calls) if 'pg_isready' in c]
        self.assertEqual(len(probes),3)
        self.assertTrue(all('127.0.0.1' in host.calls[i] for i in probes))
        restore=next(i for i,c in enumerate(host.calls) if 'pg_restore' in c and '--exit-on-error' in c)
        self.assertLess(probes[-1],restore)
        self.assertTrue((run/'isolated-restore.log').is_file())
    def test_browser_api_trusts_only_its_isolated_proxy_network(self):
        host=Host()
        self.run_upgrade(host,'isolated-proxy',check_only=True)
        apis=[c for c in host.calls if 'run' in c and '-d' in c and any('APP_ORIGIN=https://web:8443'==x for x in c)]
        self.assertTrue(apis)
        for command in apis:
            self.assertIn('TRUST_PROXY=172.20.0.0/16',command)
            self.assertNotIn('TRUST_PROXY=true',command)
    def test_rebuilding_the_same_commit_keeps_the_first_runs_images_and_tags(self):
        host=Host();self.run_upgrade(host,'run-one',check_only=True)
        first={t:i for t,i in host.tags.items() if t.endswith('-run-one')}
        self.run_upgrade(host,'run-two',check_only=True)
        for t,i in first.items():self.assertEqual(host.tags[t],i)                  # nothing moved
        self.assertEqual(len([t for t in host.tags if t.startswith('qorbaa-mvp-api:'+TARGET[:12])]),2)
    def test_low_space_stops_before_any_build_or_database_backup(self):
        host=Host()
        def low_space(kwargs):raise RuntimeError('Insufficient space')
        with self.assertRaisesRegex(RuntimeError,'Insufficient space'):
            self.run_upgrade(host,'low-space',maintenance_effect=low_space)
        self.assertEqual(self.r.CURRENT_STAGE,'storage-preflight')
        self.assertFalse([c for c in host.calls if 'build' in c or 'pg_dump' in c or 'stop' in c])
    def test_post_deploy_cleanup_failure_does_not_roll_back_healthy_release(self):
        host=Host();calls=[]
        def fail_after_deploy(kwargs):
            calls.append(kwargs)
            if len(calls)==2:raise RuntimeError('maintenance failed')
        run=self.run_upgrade(host,'post-warning',maintenance_effect=fail_after_deploy)
        self.assertEqual(json.loads((self.d/'state/current.json').read_text())['phase'],'complete')
        self.assertTrue((run/'storage-warning.json').is_file())
    def test_missing_live_images_stop_in_the_rollback_images_stage_before_any_build(self):
        host=Host(missing_live=True)
        with self.assertRaises(RuntimeError) as e:self.run_upgrade(host,'run-x')
        self.assertIn('Nothing was built',str(e.exception));self.assertEqual(self.r.CURRENT_STAGE,'rollback-images')
        self.assertFalse([c for c in host.calls if 'build' in c])
    def test_with_the_reviewed_ca051_pair_the_upgrade_proceeds_and_rolls_back_to_it(self):
        host=Host(missing_live=True);old={'api':H('a'),'web':H('b')}
        for s in old:host.add(old[s],PREV,['qorbaa-mvp-'+s+':'+PREV[:12]+'-old'])
        (self.d/'state/reviewed-rollback.json').write_text(json.dumps({'commit':PREV,'images':old,'for_live':{'api':host.live['api'],'web':host.live['web']}}))
        self.run_upgrade(host,'run-r',check_only=True)
        compat=[c for c in host.calls if 'run' in c and '-d' in c and any('-old' in x for x in c)]
        self.assertEqual(host.tags[compat[0][-1]],old['api'])
        self.assertEqual(json.loads((self.d/'state/run-r/state.json').read_text())['rollback_source'],'reviewed')
if __name__=='__main__':unittest.main()
