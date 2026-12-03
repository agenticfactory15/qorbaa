import datetime
import importlib.util
import json
import pathlib
import subprocess
import tempfile
import unittest
from unittest import mock

FILE = pathlib.Path(__file__).resolve().parents[1]/'runtime/image-maintenance.py'
NOW = datetime.datetime(2026, 11, 20, tzinfo=datetime.timezone.utc)

def load():
    spec = importlib.util.spec_from_file_location('storage_tests', FILE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

class Engine:
    def __init__(self, root):
        self.rows = {}; self.tags = {}; self.calls = []; self.root = root
        self.container = None; self.refuse = False; self.dangling = set()
    def add(self, n, tags, created='2026-11-10T00:00:00Z'):
        iid = 'sha256:'+format(n, '064x')
        self.rows[iid] = {'Id': iid, 'RepoTags': tags, 'Created': created}
        for tag in tags: self.tags[tag] = iid
        return iid
    def __call__(self, args, **kwargs):
        self.calls.append(args)
        a = args[2:]; code = 0; data = ''
        if a[:2] == ['info', '--format']: data = self.root
        elif a == ['ps', '-aq']: data = 'c1' if self.container else ''
        elif a[0] == 'inspect': data = json.dumps([self.container])
        elif a[:2] == ['image', 'ls']: data = '\n'.join(self.dangling if '--filter' in a else self.rows)
        elif a[:2] == ['image', 'inspect']:
            refs = [self.tags.get(x, x) for x in a[2:]]
            if any(x not in self.rows for x in refs): code = 1
            else: data = json.dumps([self.rows[x] for x in refs])
        elif a[:2] == ['image', 'rm']:
            code = int(self.refuse)
            if not code:
                ids = {self.tags.get(t, t) for t in a[3:]}
                for iid in ids:
                    for tag in self.rows[iid]['RepoTags']: self.tags.pop(tag)
                    del self.rows[iid]
                    self.dangling.discard(iid)
        elif a[:2] != ['builder', 'prune']: raise AssertionError(a)
        return subprocess.CompletedProcess(args, code, data, '')

class Maintenance(unittest.TestCase):
    def setUp(self):
        self.m = load(); self.tmp = tempfile.TemporaryDirectory(); self.d = pathlib.Path(self.tmp.name)
        self.engine = Engine(str(self.d))
        control = mock.patch.object(self.m, 'CONTROL', self.d)
        control.start()
        self.addCleanup(control.stop)
        self.api = self.engine.add(1, ['qorbaa-mvp-api:live'])
        self.web = self.engine.add(2, ['qorbaa-mvp-web:live'])
        self.engine.container = {'Id': 'c1', 'Image': self.api, 'State': {'Running': True}}
        (self.d/'current.json').write_text(json.dumps({'images': {'api': self.api, 'web': self.web}}))
        # Enough newer images that the old test candidate is outside the two-image retention window.
        for n in (4, 5): self.engine.add(n, ['qorbaa-mvp-browser:new'+str(n)], '2026-11-19T00:00:00Z')
        self.old = self.engine.add(6, ['qorbaa-mvp-browser:old'])
        self.patch = mock.patch('subprocess.run', self.engine); self.patch.start()
    def tearDown(self): self.patch.stop(); self.tmp.cleanup()
    def selected(self):
        _, protected, rows = self.m.inventory(self.d)
        return {r['Id'] for r in self.m.candidates(rows, protected, NOW)}
    def test_live_and_recorded_rollback_survive(self):
        self.assertNotIn(self.api, self.selected()); self.assertNotIn(self.web, self.selected())
        self.assertIn(self.old, self.selected())
    def test_stopped_container_protects_its_image(self):
        self.engine.container.update(Image=self.old, State={'Running': False})
        self.assertNotIn(self.old, self.selected())
    def test_reviewed_pair_is_retained_even_when_older_than_cutoff(self):
        (self.d/'reviewed-rollback.json').write_text(json.dumps({'images': {'api': self.old}}))
        self.assertNotIn(self.old, self.selected())
    def test_current_run_keep_references_are_protected(self):
        _, protected, rows = self.m.inventory(self.d, ['qorbaa-mvp-browser:old'])
        self.assertNotIn(self.old, {r['Id'] for r in self.m.candidates(rows, protected, NOW)})
    def test_last_two_builds_and_younger_than_24_hours_are_retained(self):
        young = self.engine.add(7, ['qorbaa-mvp-browser:young'], '2026-11-19T23:00:00Z')
        _, protected, rows = self.m.inventory(self.d)
        self.assertNotIn(young, {r['Id'] for r in self.m.candidates(rows, protected, NOW)})
        self.assertEqual(sum(r['Id'] in protected for r in rows if any('browser:' in t for t in r['RepoTags'])), 2)
    def test_unrelated_mixed_tags_and_untagged_images_are_not_removed(self):
        other = self.engine.add(8, ['other:old']); mixed = self.engine.add(9, ['qorbaa-mvp-browser:mixed', 'other:keep'])
        untagged = self.engine.add(10, [])
        self.assertFalse({other, mixed, untagged} & self.selected())
    def tracked_image(self, n, created='2026-11-10T00:00:00Z'):
        iid = self.engine.add(n, [], created)
        run = '20261110T000000Z-a123'
        path = self.d / run
        path.mkdir(exist_ok=True)
        (path / self.m.LEDGER).write_text(json.dumps({'browser': iid}))
        self.engine.rows[iid]['Config'] = {'Labels': {self.m.RUN_LABEL: run, self.m.STAGE_LABEL: 'browser'}}
        self.engine.dangling.add(iid)
        return iid
    def test_tracked_dangling_is_previewed_then_only_deleted_after_opt_in(self):
        tracked = self.tracked_image(11)
        unknown = self.engine.add(12, [])
        self.engine.dangling.add(unknown)
        preview = self.m.cleanup(state_dir=self.d)
        self.assertEqual(preview['dangling_image_ids'], [tracked])
        self.assertEqual(self.m.cleanup(apply=True, state_dir=self.d)['removed_dangling_images'], 0)
        (self.d / self.m.OPT_IN).touch()
        result = self.m.cleanup(apply=True, state_dir=self.d)
        self.assertEqual(result['removed_dangling_images'], 1)
        self.assertNotIn(tracked, self.engine.rows)
        self.assertIn(unknown, self.engine.rows)
        self.assertIn(self.m.D + ['image', 'rm', '--no-prune', tracked], self.engine.calls)
    def test_dangling_requires_age_engine_classification_and_a_valid_record(self):
        tracked = self.tracked_image(11, '2026-11-18T00:00:00Z')
        _, protected, rows = self.m.inventory(self.d)
        find = lambda dangling: {r['Id'] for r in self.m.candidates(rows, protected, NOW, dangling, self.d)}
        self.assertNotIn(tracked, find({tracked}))  # 48 hours
        self.assertNotIn(tracked, find(set()))
        self.engine.rows[tracked]['Created'] = '2026-11-15T00:00:00Z'
        _, protected, rows = self.m.inventory(self.d)
        self.assertIn(tracked, find({tracked}))
        self.assertNotIn(tracked, find(set()))
        (self.d / '20261110T000000Z-a123' / self.m.LEDGER).write_text('{}')
        self.assertNotIn(tracked, find({tracked}))
    def test_tracked_dangling_rollback_stays_protected(self):
        tracked = self.tracked_image(11)
        (self.d/'reviewed-rollback.json').write_text(json.dumps({'images': {'api': tracked}}))
        (self.d / self.m.OPT_IN).touch()
        self.assertNotIn(tracked, self.m.cleanup(state_dir=self.d)['dangling_image_ids'])
        self.assertEqual(self.m.cleanup(apply=True, state_dir=self.d)['removed_dangling_images'], 0)
    def legacy_image(self):
        iid = self.engine.add(20, [])
        self.engine.dangling.add(iid)
        return iid
    def test_legacy_review_is_non_destructive_and_requires_enable(self):
        iid = self.legacy_image()
        self.assertIn(iid, self.m.cleanup(state_dir=self.d)['unreviewed_dangling_image_ids'])
        result = self.m.review_legacy([iid], self.d, self.d)
        self.assertFalse(result['deletion_performed'])
        self.assertEqual((self.d/self.m.LEGACY_REVIEW).stat().st_mode & 0o777, 0o600)
        self.assertFalse([c for c in self.engine.calls if 'rm' in c or 'prune' in c])
        self.assertEqual(self.m.cleanup(state_dir=self.d)['reviewed_legacy_candidate_images'], 1)
        self.m.cleanup(apply=True, state_dir=self.d)
        self.assertIn(iid, self.engine.rows)
        (self.d/self.m.OPT_IN).touch()
        self.assertEqual(self.m.cleanup(apply=True, state_dir=self.d)['removed_dangling_images'], 1)
    def test_review_refuses_protected_tagged_missing_young_and_non_dangling(self):
        iid = self.legacy_image()
        for ids in ([self.api], [self.old], ['sha256:'+'f'*64], ['*'], [iid, self.api]):
            with self.assertRaises(self.m.Unsafe): self.m.review_legacy(ids, self.d, self.d)
        self.engine.rows[iid]['Created'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        with self.assertRaises(self.m.Unsafe): self.m.review_legacy([iid], self.d, self.d)
        self.engine.rows[iid]['Created'] = '2026-11-10T00:00:00Z'
        self.engine.dangling.clear()
        with self.assertRaises(self.m.Unsafe): self.m.review_legacy([iid], self.d, self.d)
        self.assertFalse((self.d/self.m.LEGACY_REVIEW).exists())
    def test_reviewed_legacy_rollback_is_still_protected(self):
        iid = self.legacy_image()
        self.m.review_legacy([iid], self.d, self.d)
        (self.d/self.m.OPT_IN).touch()
        (self.d/'reviewed-rollback.json').write_text(json.dumps({'images': {'api': iid}}))
        self.m.cleanup(apply=True, state_dir=self.d)
        self.assertIn(iid, self.engine.rows)
    def test_reviewed_legacy_retagged_as_unrelated_survives(self):
        iid = self.legacy_image()
        self.m.review_legacy([iid], self.d, self.d)
        (self.d/self.m.OPT_IN).touch()
        self.engine.rows[iid]['RepoTags'] = ['other:keep']
        self.m.cleanup(apply=True, state_dir=self.d)
        self.assertIn(iid, self.engine.rows)
    def test_bad_review_stops_before_any_cleanup(self):
        for record in ('{}', '["*"]', '[null]', '{'):
            (self.d/self.m.LEGACY_REVIEW).write_text(record)
            with self.assertRaises((self.m.Unsafe, json.JSONDecodeError)):
                self.m.cleanup(apply=True, state_dir=self.d)
        self.assertFalse([c for c in self.engine.calls if 'rm' in c or 'prune' in c])
    def test_symlink_review_is_rejected(self):
        target = self.d/'target.json'
        target.write_text('[]')
        (self.d/self.m.LEGACY_REVIEW).symlink_to(target)
        with self.assertRaises(self.m.Unsafe): self.m.reviewed_legacy(self.d)
    def test_review_revocation_before_removal_is_respected(self):
        iid = self.legacy_image()
        self.m.review_legacy([iid], self.d, self.d)
        (self.d/self.m.OPT_IN).touch()
        with mock.patch.object(self.m, 'reviewed_legacy', side_effect=[{iid}, set(), set()]):
            self.m.cleanup(apply=True, state_dir=self.d)
        self.assertIn(iid, self.engine.rows)
    def test_low_space_warning_uses_the_more_constrained_filesystem(self):
        def usage(path):
            return mock.Mock(free=(11 if path == self.d else 15)*self.m.GIB)
        with mock.patch.object(self.m.shutil, 'disk_usage', side_effect=usage):
            result = self.m.cleanup(apply=True, state_dir=self.d, minimum_free=8*self.m.GIB)
        self.assertTrue(result['low_space'])
        self.assertEqual(json.loads((self.d/'storage-status.json').read_text())['free_bytes_after'],11*self.m.GIB)
    def test_missing_live_manifest_stops_before_any_deletion_or_cache_prune(self):
        self.engine.container['Image'] = 'sha256:'+'f'*64
        with self.assertRaises(self.m.Unsafe): self.m.cleanup(apply=True, state_dir=self.d)
        self.assertFalse([c for c in self.engine.calls if 'rm' in c or 'prune' in c])
    def test_missing_rollback_reference_stops_before_deletion(self):
        (self.d/'current.json').write_text(json.dumps({'images': {'api': 'missing'}}))
        with self.assertRaises(self.m.Unsafe): self.m.cleanup(apply=True, state_dir=self.d)
        self.assertIn(self.old, self.engine.rows)
    def test_preview_never_mutates_docker(self):
        result = self.m.cleanup(state_dir=self.d)
        self.assertEqual(result['mode'], 'preview')
        self.assertFalse([c for c in self.engine.calls if 'rm' in c or 'prune' in c])
    def test_apply_removes_old_images_without_force_or_parent_prune_and_caps_cache(self):
        with mock.patch.object(self.m.shutil, 'disk_usage', return_value=mock.Mock(free=12*self.m.GIB)):
            result = self.m.cleanup(apply=True, state_dir=self.d, minimum_free=8*self.m.GIB)
        self.assertNotIn(self.old, self.engine.rows); self.assertIn(self.api, self.engine.rows)
        self.assertEqual(result['removed_images'], 1)
        removes = [c for c in self.engine.calls if 'rm' in c]
        self.assertTrue(all('--no-prune' in c and '--force' not in c for c in removes))
        self.assertIn(self.m.D+['builder', 'prune', '--all', '--force', '--keep-storage', '2GB'], self.engine.calls)
    def test_docker_refusal_is_reported_and_never_forced(self):
        self.engine.refuse = True
        result = self.m.cleanup(apply=True, state_dir=self.d)
        self.assertEqual(result['refused_images'], 1); self.assertIn(self.old, self.engine.rows)
    def test_insufficient_free_space_stops_before_build(self):
        with mock.patch.object(self.m.shutil, 'disk_usage', return_value=mock.Mock(free=self.m.GIB)):
            with self.assertRaisesRegex(self.m.Unsafe, 'Insufficient space'):
                self.m.cleanup(apply=True, state_dir=self.d, minimum_free=8*self.m.GIB)
    def test_container_change_stops_cleanup(self):
        with mock.patch.object(self.m, 'container_images', side_effect=[{'c': ('a','a',True)}, {'c': ('a','a',False)}]):
            with self.assertRaisesRegex(self.m.Unsafe, 'Container state changed'):
                self.m.cleanup(apply=True, state_dir=self.d)
        self.assertIn(self.old, self.engine.rows)
    def test_busy_lock_defers_without_running_cleanup(self):
        with mock.patch.object(self.m.os, 'geteuid', return_value=0), mock.patch.object(self.m, 'STATE', self.d), \
             mock.patch.object(self.m.pathlib.Path, 'open', mock.mock_open()), \
             mock.patch.object(self.m.fcntl, 'flock', side_effect=BlockingIOError), \
             mock.patch.object(self.m, 'cleanup') as clean, mock.patch('sys.argv', ['maintenance']):
            with self.assertRaises(BlockingIOError): self.m.main()
            clean.assert_not_called()
    def test_active_job_defers_before_the_worker_gets_its_lock(self):
        (self.d/'active').write_text('a'*24)
        with mock.patch.object(self.m.os, 'geteuid', return_value=0), mock.patch.object(self.m, 'STATE', self.d), \
             mock.patch('subprocess.run', return_value=mock.Mock(stdout='activating\n')), \
             mock.patch.object(self.m, 'cleanup') as clean, mock.patch('sys.argv', ['maintenance']):
            with self.assertRaises(BlockingIOError): self.m.main()
            clean.assert_not_called()

if __name__ == '__main__': unittest.main()

