import importlib.util,json,pathlib,tempfile,unittest
from unittest import mock
# Image identity in the Oracle deployer: unique candidate tags, rollback images validated and pinned before any build,
# never a rebuilt candidate in their place, a reviewed recovery pair, and the compatibility check as its own stage.
spec=importlib.util.spec_from_file_location('release',pathlib.Path(__file__).resolve().parents[1]/'runtime'/'mvp-upgrade.py')
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
H=lambda c:'sha256:'+c*64
CA051='ca05157'+'0'*33
LIVE={'api':H('1'),'web':H('2')}            # what the site runs (missing on the server in the incident)
OLD={'api':H('a'),'web':H('b')}             # the ca051 pair still on the server
class FakeDocker:
    """Images by ID and tag; `docker tag` moves a tag, as Docker does."""
    def __init__(self):self.images={};self.tags={};self.calls=[]
    def add(self,iid,rev,tags=(),arch='arm64'):
        self.images[iid]={'Id':iid,'Architecture':arch,'Created':'2026-11-18T10:00:00','Config':{'Labels':{'org.opencontainers.image.revision':rev}}}
        for t in tags:self.tags[t]=iid
    def info(self,ref):
        iid=self.tags.get(ref,ref)
        if iid not in self.images:   # Docker resolves an unambiguous ID prefix, with or without sha256:
            m=[i for i in self.images if i.startswith(ref) or i[7:].startswith(ref)]
            if len(m)!=1:return None
            iid=m[0]
        d=dict(self.images[iid]);d['RepoTags']=[t for t,i in self.tags.items() if i==iid];return d
    def run(self,args,**kw):
        args=[str(a) for a in args];self.calls.append(args)
        if 'tag' in args:i=args.index('tag');self.tags[args[i+2]]=args[i+1]
        return mock.Mock(returncode=0,stdout=b'')
class Base(unittest.TestCase):
    def setUp(self):
        self.d=FakeDocker();self.tmp=tempfile.TemporaryDirectory();self.reviewed=pathlib.Path(self.tmp.name)/'reviewed-rollback.json'
        self.p=[mock.patch.object(r,'image_info',self.d.info),mock.patch.object(r,'run',self.d.run),mock.patch.object(r,'REVIEWED_PAIR',self.reviewed)]
        for x in self.p:x.start()
    def tearDown(self):
        for x in self.p:x.stop()
        self.tmp.cleanup()

class CandidateTags(Base):
    def test_repeated_builds_of_one_commit_get_unique_tags(self):
        a=r.candidate_tags(CA051,'20261119T081900Z-ab12');b=r.candidate_tags(CA051,'20261119T091500Z-cd34')
        for x in r.BUILD_STAGES:
            self.assertNotEqual(a[x],b[x]);self.assertTrue(a[x].startswith('qorbaa-mvp-'+x+':'+CA051[:12]+'-'))
            self.assertNotIn('rollback',a[x])
    def test_a_rebuild_never_moves_the_live_tag(self):
        old_tag=r.candidate_tags(CA051,'run1')['api'];self.d.add(OLD['api'],CA051,[old_tag])
        new_tag=r.candidate_tags(CA051,'run2')['api'];self.d.add(H('c'),CA051,[new_tag])
        self.assertEqual(self.d.info(old_tag)['Id'],OLD['api'])
    def test_invalid_inputs_refused(self):
        with self.assertRaises(AssertionError):r.candidate_tags('ca051','run')
        with self.assertRaises(AssertionError):r.candidate_tags(CA051,'bad tag')

class RollbackImages(Base):
    def test_live_images_are_validated_and_pinned_before_building(self):
        for s in LIVE:self.d.add(LIVE[s],CA051,['qorbaa-mvp-'+s+':'+CA051[:12]])
        p=r.rollback_images(LIVE,'run9')
        self.assertEqual(p['source'],'live');self.assertEqual(p['images'],LIVE);self.assertEqual(p['commit'],CA051)
        self.assertEqual(p['pins'],{'api':'qorbaa-mvp-rollback-api:run9','web':'qorbaa-mvp-rollback-web:run9'})
        for s in LIVE:self.assertEqual(self.d.info(p['pins'][s])['Id'],LIVE[s])
    def test_missing_live_images_stop_before_any_build_without_a_reviewed_pair(self):
        self.d.add(LIVE['web'],CA051)
        with self.assertRaises(RuntimeError) as e:r.rollback_images(LIVE,'run9')
        self.assertIn('Nothing was built',str(e.exception));self.assertIn('review-rollback',str(e.exception))
        self.assertFalse([c for c in self.d.calls if 'tag' in c])
    def test_the_reviewed_ca051_pair_stands_in_for_exactly_these_missing_live_images(self):
        for s in OLD:self.d.add(OLD[s],CA051,['qorbaa-mvp-'+s+':'+CA051[:12]])
        self.reviewed.write_text(json.dumps({'commit':CA051,'images':OLD,'for_live':LIVE}))
        p=r.rollback_images(LIVE,'run9')
        self.assertEqual((p['source'],p['images'],p['commit']),('reviewed',OLD,CA051))
        self.reviewed.write_text(json.dumps({'commit':CA051,'images':OLD,'for_live':{'api':H('9'),'web':H('8')}}))
        with self.assertRaises(RuntimeError) as e:r.rollback_images(LIVE,'run9')
        self.assertIn('other live images',str(e.exception))
    def test_a_pair_must_be_one_commit_arm64_and_exact(self):
        self.d.add(OLD['api'],CA051);self.d.add(OLD['web'],'f'*40)
        with self.assertRaises(RuntimeError):r.check_pair(OLD)
        self.d.add(OLD['web'],CA051,arch='amd64')
        with self.assertRaises(RuntimeError):r.check_pair(OLD)
        self.d.add(OLD['web'],CA051)
        self.assertEqual(r.check_pair(OLD,'ca05157'),CA051)
        with self.assertRaises(RuntimeError):r.check_pair(OLD,'deadbee')
        with self.assertRaises(RuntimeError):r.check_pair({'api':'qorbaa-mvp-api:latest','web':OLD['web']})

class Candidates(Base):
    def test_a_rebuilt_candidate_never_substitutes_for_the_previous_image(self):
        tags=r.candidate_tags(CA051,'run2')
        prev={'images':OLD};self.d.add(OLD['api'],CA051)
        for x in r.BUILD_STAGES:self.d.add(H(str(r.BUILD_STAGES.index(x)+3)),CA051,[tags[x]])
        self.d.tags[tags['api']]=OLD['api']      # the build produced the very image the rollback relies on
        with self.assertRaises(RuntimeError) as e:r.check_candidates(tags,prev,CA051)
        self.assertIn('same image as the rollback pair',str(e.exception))
        self.d.tags[tags['api']]=H('4')
        self.assertEqual(r.check_candidates(tags,prev,CA051)['api'],H('4'))
        self.d.images[self.d.tags[tags['web']]]['Config']['Labels']['org.opencontainers.image.revision']='e'*40
        with self.assertRaises(RuntimeError):r.check_candidates(tags,prev,CA051)

class Rollback(Base):
    def state(self,d):
        old=pathlib.Path(d)/'old.json';old.write_text(json.dumps({'services':{'api':{'image':'qorbaa-mvp-api:'+CA051[:12]},'web':{'image':'qorbaa-mvp-web:'+CA051[:12]}}}))
        return {'images':OLD,'rollback_pins':{'api':'qorbaa-mvp-rollback-api:run9','web':'qorbaa-mvp-rollback-web:run9'},'old_compose':str(old),'old_caddy':str(old),'previous_commit':CA051}
    def test_rollback_refuses_when_a_pin_no_longer_resolves_to_the_recorded_image(self):
        with tempfile.TemporaryDirectory() as d:
            st=self.state(d)
            self.d.add(OLD['web'],CA051,[st['rollback_pins']['web']]);self.d.add(H('c'),CA051,[st['rollback_pins']['api']])
            with mock.patch.object(r,'RUN',pathlib.Path(d),create=True),self.assertRaises(RuntimeError) as e:r.rollback(st)
            self.assertIn('nothing was switched',str(e.exception))
            self.assertFalse([c for c in self.d.calls if 'up' in c])
    def test_rollback_uses_the_pins_and_checks_what_runs(self):
        with tempfile.TemporaryDirectory() as d:
            st=self.state(d);kit=pathlib.Path(d)/'kit';(kit/'mvp').mkdir(parents=True)
            previous=json.loads(pathlib.Path(st['old_compose']).read_text())
            previous['services']['web']['depends_on']={'api':{'condition':'service_healthy'}}
            previous['services']['api']['healthcheck']={'test':['CMD','old-schema-count-check']}
            pathlib.Path(st['old_compose']).write_text(json.dumps(previous))
            for s in OLD:self.d.add(OLD[s],CA051,[st['rollback_pins'][s]])
            seen={}
            def fake_run(args,**kw):
                args=[str(a) for a in args]
                if 'up' in args:seen['compose']=json.loads((kit/'compose.yaml').read_text())
                return mock.Mock(returncode=0,stdout=b'')
            with mock.patch.object(r,'RUN',pathlib.Path(d),create=True),mock.patch.object(r,'KIT',kit),mock.patch.object(r,'MVP',kit/'mvp'),mock.patch.object(r,'STATE',pathlib.Path(d)),\
                 mock.patch.object(r,'HOST',pathlib.Path(d)/'Caddyfile'),mock.patch.object(r,'host_config',lambda a,b:a),mock.patch.object(r,'route_text',lambda:''),\
                 mock.patch.object(r,'run',fake_run),mock.patch.object(r,'health',lambda **k:(200,{},b'')),mock.patch.object(r,'cid',lambda s:'c-'+s),\
                 mock.patch.object(r,'inspect',lambda ids:[{'Image':OLD[ids[0][2:]]}]):
                r.rollback(st)
            self.assertEqual({s:seen['compose']['services'][s]['image'] for s in OLD},st['rollback_pins'])
            self.assertEqual(seen['compose']['services']['web']['depends_on']['api']['condition'],'service_healthy')
            probe=seen['compose']['services']['api']['healthcheck']['test'][-1]
            self.assertIn('/healthz',probe)
            self.assertNotIn('migrations',probe)
    def test_running_the_wrong_image_after_up_is_an_error(self):
        with mock.patch.object(r,'cid',lambda s:'c-'+s),mock.patch.object(r,'inspect',lambda ids:[{'Image':H('c')}]):
            with self.assertRaises(RuntimeError):r.verify_running(OLD)

class Compatibility(Base):
    def test_compatibility_check_is_its_own_stage_and_runs_the_pinned_image(self):
        prev={'images':OLD,'pins':{'api':'qorbaa-mvp-rollback-api:run9','web':'qorbaa-mvp-rollback-web:run9'}}
        started=[];removed=[]
        def start(image):started.append(image);return 'old-container'
        def ready(c,path):raise RuntimeError('Isolated API readiness failed')
        r.CURRENT_STAGE='founding-100000'
        with mock.patch.object(r,'inspect',lambda ids:[{'Image':OLD['api']}]),self.assertRaises(RuntimeError):
            r.compatibility_check(prev,start,ready,removed.append)
        self.assertEqual(r.CURRENT_STAGE,'old-image-compatibility')
        self.assertEqual(started,['qorbaa-mvp-rollback-api:run9']);self.assertEqual(removed,['old-container'])
        with mock.patch.object(r,'inspect',lambda ids:[{'Image':H('c')}]),self.assertRaises(RuntimeError) as e:
            r.compatibility_check(prev,start,lambda c,p:None,removed.append)
        self.assertIn('did not run the rollback image',str(e.exception))

class Review(Base):
    def test_review_records_the_ca051_pair_for_the_current_live_images(self):
        for s in OLD:self.d.add(OLD[s],CA051,['qorbaa-mvp-'+s+':'+CA051[:12]])
        with mock.patch.object(r,'cid',lambda s:'c-'+s),mock.patch.object(r,'inspect',lambda ids:[{'Image':LIVE[ids[0][2:]]}]):
            with self.assertRaises(RuntimeError):r.review_rollback(['ca05157',OLD['web'],OLD['api']])   # swapped
            r.review_rollback(['ca05157',OLD['api'][7:19],OLD['web']])
        rec=json.loads(self.reviewed.read_text())
        self.assertEqual((rec['commit'],rec['images'],rec['for_live']),(CA051,OLD,LIVE))
        self.assertEqual(rec['pins'],{'api':'qorbaa-mvp-rollback-api:reviewed-'+CA051[:12],'web':'qorbaa-mvp-rollback-web:reviewed-'+CA051[:12]})
        self.assertEqual(oct(self.reviewed.stat().st_mode&0o777),'0o600')
        # And the next deployment uses it, pinned again under its own run.
        p=r.rollback_images(LIVE,'run10');self.assertEqual((p['source'],p['images']),('reviewed',OLD))
if __name__=='__main__':unittest.main()
