#!/usr/bin/env python3
"""Small, root-installed control plane; stdin JSON, no arbitrary commands/paths."""
import datetime, fcntl, hashlib, json, os, pathlib, re, shlex, subprocess, sys, time
BASE=pathlib.Path('/var/lib/qorbaa-deploy');JOBS=BASE/'jobs'
LIB=pathlib.Path('/usr/local/lib/qorbaa-deploy');RUNTIME=LIB/'runtime'
SAFE_ENV={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','LANG':'C.UTF-8','HOME':'/root'}
HEX40=re.compile(r'[0-9a-f]{40}');HEX24=re.compile(r'[0-9a-f]{24}')
def valid(value,pattern):return isinstance(value,str) and pattern.fullmatch(value) is not None

def parse_command(command):
    parts=shlex.split(command)
    if parts==['storage-status']:return {'action':'storage-status'}
    if len(parts)==2 and parts[0]=='status' and valid(parts[1],HEX24):return {'action':'status','id':parts[1]}
    if len(parts)==3 and parts[0] in ('deploy','rollback') and valid(parts[1],HEX40) and valid(parts[2],HEX24):
        return {'action':parts[0],'sha':parts[1],'id':parts[2]}
    raise ValueError('Only the approved deployment and status commands are allowed')
def validate_request(req):
    if not isinstance(req,dict):raise ValueError('Invalid request')
    if req=={'action':'storage-status'}:return req
    if req.get('action')=='status' and set(req)=={'action','id'} and valid(req['id'],HEX24):return req
    if req.get('action') in ('deploy','rollback') and set(req)=={'action','id','sha'} and valid(req['id'],HEX24) and valid(req['sha'],HEX40):return req
    raise ValueError('Invalid request')
def save(path,data):
    temporary=path.with_suffix('.tmp');temporary.write_text(json.dumps(data));temporary.chmod(0o600);temporary.replace(path)
def read(job):return json.loads((JOBS/(job+'.json')).read_text())
def public(data):return {k:data[k] for k in ['id','action','sha','status','started_at','finished_at','exit_code','deployed_commit','migrations'] if k in data}
def unit_active(job):
    result=subprocess.run(['/usr/bin/systemctl','is-active','qorbaa-release-'+job+'.service'],env=SAFE_ENV,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True)
    return result.stdout.strip() in ('active','activating','reloading')
def storage_status():
    try:
        data=json.loads((BASE/'storage-status.json').read_text())
        fields=('timestamp','free_bytes_before','free_bytes_after','removed_images','removed_dangling_images')
        if any(type(data.get(k)) is not int or data[k]<0 for k in fields):raise ValueError()
        age=time.time()-data['timestamp']
        if age < 0 or age > 14*3600:return {'status':'stale'}
    except (OSError, ValueError, AttributeError):
        return {'status':'unavailable'}
    return {**{k:data[k] for k in fields},'status':'low' if data['free_bytes_after'] < 12*1024**3 else 'ok'}
def control(req):
    if os.geteuid()!=0:raise PermissionError('Root control must be invoked via the exact sudo rule')
    if validate_request(req)['action']=='storage-status':return storage_status()
    job=req['id'];path=JOBS/(job+'.json')
    if req['action']=='status':
        if not path.exists():return {'id':job,'status':'unknown'}
        data=read(job)
        # A crashed worker cannot leave a false-success/stuck status indefinitely.
        if data['status']=='running' and not unit_active(job) and time.time()-data.get('started_epoch',time.time())>60:
            data.update(status='failed',exit_code=1,finished_at=datetime.datetime.now(datetime.timezone.utc).isoformat());save(path,data)
        return public(data)
    with (BASE/'control.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        if path.exists():
            existing=read(job)
            if existing['action']!=req['action'] or existing['sha']!=req['sha']:raise ValueError('Request id collision')
            return public(existing)
        active=BASE/'active'
        if active.exists():
            previous=active.read_text().strip()
            if valid(previous,HEX24) and unit_active(previous):return {'status':'busy','id':previous}
        data=dict(req,status='queued',started_epoch=time.time(),started_at=datetime.datetime.now(datetime.timezone.utc).isoformat())
        save(path,data);active.write_text(job)
        try:
            subprocess.run(['/usr/bin/systemd-run','--quiet','--collect','--unit=qorbaa-release-'+job,
                '--property=Type=exec','--property=User=root','--property=UMask=0077',
                '/usr/bin/python3','-I',str(LIB/'control.py'),'worker',job],check=True,env=SAFE_ENV)
        except Exception:
            data.update(status='failed',exit_code=1);save(path,data);raise
        return public(data)
def worker(job):
    if os.geteuid()!=0 or not valid(job,HEX24):raise PermissionError('Invalid worker')
    data=read(job);data.update(status='running');save(JOBS/(job+'.json'),data)
    approved=RUNTIME.resolve()
    for path in [approved,approved/'public-release.py',approved/'mvp-upgrade.py']:
        stat=path.stat()
        if stat.st_uid!=0 or stat.st_mode & 0o022:raise PermissionError('Approved runtime must be root-owned and non-writable by deploy user')
    environment=dict(SAFE_ENV,QORBAA_DEPLOY_KIT=str(approved),QORBAA_EXPECTED_SHA=data['sha'],PYTHONUNBUFFERED='1')
    command='deploy' if data['action']=='deploy' else 'rollback'
    code=1
    try:
        with (JOBS/(job+'.log')).open('wb') as log:
            code=subprocess.run(['/usr/bin/python3','-I',str(approved/'public-release.py'),command],env=environment,stdout=log,stderr=log).returncode
    finally:
        report=approved/'mvp/LAST-REPORT.json'
        if report.exists():
            try:
                summary=json.loads(report.read_text());commit=summary.get('commit')
                if valid(commit,HEX40):data['deployed_commit']=commit
                if isinstance(summary.get('migrations'),int):data['migrations']=summary['migrations']
            except (ValueError,OSError):pass
        data.update(status='succeeded' if code==0 else 'failed',exit_code=code,finished_at=datetime.datetime.now(datetime.timezone.utc).isoformat())
        save(JOBS/(job+'.json'),data)
    # No raw deployment/test logs, environment values or credentials leave Oracle.
    return code

def ssh():
    try:req=parse_command(os.environ.get('SSH_ORIGINAL_COMMAND',''))
    except (ValueError,TypeError):raise SystemExit('Only the approved deployment protocol is available.')
    result=subprocess.run(['/usr/bin/sudo','-n','--','/usr/local/sbin/qorbaa-deploy-control'],input=json.dumps(req).encode(),env={'PATH':SAFE_ENV['PATH'],'LANG':'C.UTF-8'})
    raise SystemExit(result.returncode)
if __name__=='__main__':
    try:
        if sys.argv[1:] == ['ssh']:ssh()
        elif sys.argv[1:] == ['control']:
            if sys.stdin.isatty():raise ValueError('JSON request required')
            payload=sys.stdin.buffer.read(2049)
            if len(payload)>2048:raise ValueError('Request too large')
            print(json.dumps(control(json.loads(payload))))
        elif len(sys.argv)==3 and sys.argv[1]=='worker':raise SystemExit(worker(sys.argv[2]))
        else:raise ValueError('Unsupported invocation')
    except Exception as error:
        print(json.dumps({'status':'rejected','reason':type(error).__name__}))
        raise SystemExit(1)
