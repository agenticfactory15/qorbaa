import importlib.util,json,pathlib,tempfile,unittest
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('control',pathlib.Path(__file__).with_name('control.py'))
c=importlib.util.module_from_spec(spec);spec.loader.exec_module(c)
SHA='a'*40;JOB='b'*24
class ProtocolTests(unittest.TestCase):
 def test_deploy_and_status(self):
  self.assertEqual(c.parse_command('deploy '+SHA+' '+JOB),{'action':'deploy','sha':SHA,'id':JOB})
  self.assertEqual(c.parse_command('status '+JOB),{'action':'status','id':JOB})
 def test_rollback_is_fixed_action(self):
  self.assertEqual(c.parse_command('rollback '+SHA+' '+JOB)['action'],'rollback')
 def test_shell_sftp_and_injection_are_rejected(self):
  for command in ['','id','bash','sftp','scp -t /tmp/x','deploy '+SHA+' '+JOB+'; id','deploy '+SHA+' '+JOB+' extra','status ../../etc/passwd','deploy main '+JOB,'status '+JOB+'\nwhoami','env PATH=/tmp deploy '+SHA+' '+JOB]:
   with self.subTest(command=command):
    with self.assertRaises(ValueError):c.parse_command(command)
 def test_json_does_not_accept_paths_or_extra_fields(self):
  for req in [{'action':'status','id':'../'},{'action':'exec','id':JOB},{'action':'status','id':JOB,'command':'id'},[]]:
   with self.assertRaises(ValueError):c.validate_request(req)
 def test_output_never_includes_raw_logs_or_secrets(self):
  output=c.public({'id':JOB,'status':'succeeded','sha':SHA,'password':'secret','log':'RAW','environment':{'NOTES_KEY':'secret'}})
  self.assertEqual(set(output),{'id','status','sha'})
 def test_unprivileged_control_is_rejected(self):
  with patch.object(c.os,'geteuid',return_value=1001):
   with self.assertRaises(PermissionError):c.control({'action':'status','id':JOB})
 def test_unknown_status_never_opens_arbitrary_file(self):
  with tempfile.TemporaryDirectory() as d,patch.object(c,'JOBS',pathlib.Path(d)),patch.object(c.os,'geteuid',return_value=0):
   self.assertEqual(c.control({'action':'status','id':JOB})['status'],'unknown')
 def test_repeated_request_id_does_not_start_second_worker(self):
  with tempfile.TemporaryDirectory() as d,patch.object(c,'BASE',pathlib.Path(d)),patch.object(c,'JOBS',pathlib.Path(d)),patch.object(c.os,'geteuid',return_value=0),patch.object(c.subprocess,'run') as spawn:
   pathlib.Path(d,JOB+'.json').write_text(json.dumps({'id':JOB,'action':'deploy','sha':SHA,'status':'succeeded'}))
   self.assertEqual(c.control({'id':JOB,'action':'deploy','sha':SHA})['status'],'succeeded')
   spawn.assert_not_called()
 def test_request_id_cannot_be_repurposed(self):
  with tempfile.TemporaryDirectory() as d,patch.object(c,'BASE',pathlib.Path(d)),patch.object(c,'JOBS',pathlib.Path(d)),patch.object(c.os,'geteuid',return_value=0):
   pathlib.Path(d,JOB+'.json').write_text(json.dumps({'id':JOB,'action':'deploy','sha':SHA,'status':'succeeded'}))
   with self.assertRaises(ValueError):c.control({'id':JOB,'action':'rollback','sha':SHA})
if __name__=='__main__':unittest.main()
