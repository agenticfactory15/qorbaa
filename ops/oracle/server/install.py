#!/usr/bin/env python3
"""One-time host setup. Does not deploy, restart Caddy or touch application data."""
import hashlib,json,os,pathlib,pwd,shutil,subprocess,sys,fcntl,re
HERE=pathlib.Path(__file__).resolve().parent;KIT=pathlib.Path('/opt/qurba/deploy-kit');TEMPLATES=HERE.parent/'runtime'
LIB=pathlib.Path('/usr/local/lib/qorbaa-deploy');BASE=pathlib.Path('/var/lib/qorbaa-deploy')
USER='qorbaa-deploy';HOME=BASE/'ssh';SRE_USER='qorbaa-sre';SRE_HOME=BASE/'sre-ssh';PRIVATE=pathlib.Path('/opt/qurba/.deploy/github-actions')
RUNTIME_FILES=['public-release.py','mvp-upgrade.py','image-maintenance.py','qorbaa-storage.service','qorbaa-storage.timer','public/cloudflare-networks.txt','public/dns_check.py',
'mvp/Dockerfile','mvp/Dockerfile.dockerignore','mvp/Caddyfile','mvp/check-all.cjs','mvp/load-lineage.cjs','mvp/founding-check.cjs','mvp/browser.mjs']
D=['docker','--host=unix:///var/run/docker.sock'];PROJECT='qorbaa-pilot'
def run(args,**kwargs):return subprocess.run([str(x) for x in args],check=True,**kwargs)
def out(args):return run(args,stdout=subprocess.PIPE).stdout.decode()
def active_compose_files():
    """The Compose files the running stack was started from, as Docker Compose labels every container. The deploy kit's
    original /opt/qurba/deploy-kit/compose.yaml is never assumed: it can hold an old image, old settings and networks."""
    seen=set();running=[]
    for c in out(D+['ps','-q','--filter','label=com.docker.compose.project='+PROJECT]).split():
        info=json.loads(out(D+['inspect',c]))[0]
        labels=info['Config'].get('Labels') or {}
        if labels.get('com.docker.compose.project.config_files'):seen.add(labels['com.docker.compose.project.config_files'])
        running.append(info)
    if len(seen)>1:return equivalent_historical_sources(running)
    if seen:paths=[pathlib.Path(p) for p in seen.pop().split(',')]
    else:
        current=LIB/'runtime'/'compose.yaml'
        if not current.is_file():raise SystemExit('No running '+PROJECT+' services and no installed runtime Compose file; refusing to guess the active configuration.')
        paths=[current.resolve()]
    for p in paths:
        if not p.is_file():raise SystemExit('Active Compose file is missing: '+str(p))
    return paths
def resolved_compose(files):
    args=D+['compose','-p',PROJECT]+[x for p in files for x in ('-f',str(p))]
    return json.loads(out(args+['config','--format','json']))
def equivalent_historical_sources(running):
    """API/web may have been recreated while DB retains its old label. Accept only a proven equivalent DB;
    no container, label, network, environment or data is changed by this selection."""
    refuse='Running services were started from different Compose files'
    by_service={}
    for info in running:
        labels=info.get('Config',{}).get('Labels') or {}
        name=labels.get('com.docker.compose.service');files=labels.get('com.docker.compose.project.config_files','')
        if name not in ('api','web','db') or not files or name in by_service:
            raise SystemExit(refuse+'; cannot identify one api, web and database safely.')
        paths=tuple(pathlib.Path(p) for p in files.split(','))
        if any(not p.is_absolute() or not p.is_file() for p in paths):raise SystemExit(refuse+'; a recorded file is unavailable.')
        by_service[name]=(info,paths)
    if set(by_service)!={'api','web','db'} or by_service['api'][1]!=by_service['web'][1]:
        raise SystemExit(refuse+'; API/web do not agree on a complete source.')
    files=by_service['api'][1];primary=resolved_compose(files)
    original=resolved_compose(by_service['db'][1]);candidate=primary.get('services',{}).get('db')
    if not candidate or candidate!=original.get('services',{}).get('db'):
        raise SystemExit(refuse+'; database service settings differ (values withheld).')
    # Same service aliases are insufficient when their backing resource definitions differ.
    resources={'networks':set(candidate.get('networks',{})),'volumes':set(),'secrets':set(),'configs':set()}
    for mount in candidate.get('volumes',[]):
        if mount.get('type')=='volume':resources['volumes'].add(mount['source'])
    for kind in ('secrets','configs'):
        for item in candidate.get(kind,[]):resources[kind].add(item['source'] if isinstance(item,dict) else item)
    for kind,names in resources.items():
        for name in names:
            if primary.get(kind,{}).get(name)!=original.get(kind,{}).get(name):
                raise SystemExit(refuse+'; database '+kind+' definitions differ (values withheld).')
    # Reconcile with the actual running DB as well; two edited files are not proof of live equivalence.
    db=by_service['db'][0];config=db.get('Config',{})
    env=dict(value.split('=',1) for value in config.get('Env',[]) if '=' in value)
    if config.get('Image')!=candidate.get('image') or any(env.get(k)!=str(v) for k,v in candidate.get('environment',{}).items()):
        raise SystemExit(refuse+'; running database image reference or environment differs (values withheld).')
    if candidate.get('ports') or db.get('HostConfig',{}).get('PortBindings'):
        raise SystemExit(refuse+'; automatic historical reconciliation requires an unpublished database.')
    expected_networks={primary['networks'][n].get('name',PROJECT+'_'+n) for n in candidate.get('networks',{})}
    if set(db.get('NetworkSettings',{}).get('Networks',{}))!=expected_networks:
        raise SystemExit(refuse+'; running database networks differ.')
    expected_mounts=list(candidate.get('volumes',[]))
    for kind in ('secrets','configs'):
        for item in candidate.get(kind,[]):
            entry=item if isinstance(item,dict) else {'source':item}
            definition=primary.get(kind,{}).get(entry['source'],{})
            if not definition.get('file'):
                raise SystemExit(refuse+'; cannot verify a non-file database secret/config mount.')
            target=entry.get('target') or ('/run/secrets/' if kind=='secrets' else '/')+entry['source']
            if not target.startswith('/'):target=('/run/secrets/' if kind=='secrets' else '/')+target
            expected_mounts.append({'type':'bind','source':definition['file'],'target':target,'read_only':True})
    mounts={m['Destination']:m for m in db.get('Mounts',[])}
    if set(mounts)!={m['target'] for m in expected_mounts}:
        raise SystemExit(refuse+'; running database mount targets differ.')
    for mount in expected_mounts:
        actual=mounts[mount['target']]
        if mount['type']=='volume':
            expected=primary['volumes'][mount['source']].get('name',PROJECT+'_'+mount['source'])
            same=actual.get('Type')=='volume' and actual.get('Name')==expected
        elif mount['type']=='bind':same=actual.get('Type')=='bind' and actual.get('Source')==mount['source']
        else:same=False
        if not same or bool(actual.get('RW'))==bool(mount.get('read_only',False)):
            raise SystemExit(refuse+'; running database mount identity or access differs.')
    return list(files)
def carry_compose(sources,dest):
    """Copies the active configuration as written: env_file references kept (never their values), paths made
    absolute. Then proves it equivalent: the same fully resolved configuration as the active files. Nothing is
    printed but the services compared."""
    base=D+['compose','-p',PROJECT]+[x for p in sources for x in ('-f',str(p))]
    raw=out(base+['config','--no-normalize','--no-interpolate','--format','json'])
    if '${' in raw:raise SystemExit('The active Compose file uses ${...} interpolation; refusing to move it without its environment.')
    dest=pathlib.Path(dest);new=dest.with_name(dest.name+'.new')
    install_text(new,raw,0o600)
    active=json.loads(out(base+['config','--format','json']))
    copied=json.loads(out(D+['compose','-p',PROJECT,'-f',str(new),'config','--format','json']))
    if copied!=active:
        new.unlink()
        diff=sorted(k for k in set(active.get('services',{}))|set(copied.get('services',{})) if active.get('services',{}).get(k)!=copied.get('services',{}).get(k))
        raise SystemExit('The copied Compose configuration differs from the active one (services: '+', '.join(diff or ['top-level'])+'); the runtime pointer was not changed.')
    os.replace(new,dest)   # only now, so a source that is the destination itself is never lost
    return active
def running_images_note(active):
    """Read-only: services whose running container does not run the image their configuration names now."""
    notes=[]
    for name,svc in active.get('services',{}).items():
        ids=out(D+['ps','-q','--filter','label=com.docker.compose.project='+PROJECT,'--filter','label=com.docker.compose.service='+name]).split()
        if not ids:continue
        running=json.loads(out(D+['inspect',ids[0]]))[0]['Image']
        r=subprocess.run(D+['image','inspect','--format','{{.Id}}',svc.get('image','')],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        if r.returncode!=0 or r.stdout.decode().strip()!=running:notes.append(name)
    return notes
def switch_runtime(name):
    """Points LIB/runtime at the new approved runtime in one step (a new link renamed over the old)."""
    link=LIB/'runtime'
    if link.exists() and not link.is_symlink():raise SystemExit('Runtime path is not a managed symlink.')
    tmp=LIB/'runtime.new'
    if tmp.is_symlink() or tmp.exists():tmp.unlink()
    tmp.symlink_to(name);os.replace(tmp,link)
def assert_no_active_operations(base_dir=BASE):
    """Fail-closed guard: refuse install/update while any deploy, rollback, SRE, backup, or queued job is active."""
    for marker_name, prefix in (('active', 'qorbaa-release-'), ('active-sre', 'qorbaa-sre-')):
        marker=pathlib.Path(base_dir)/marker_name
        if marker.exists():
            job_id=marker.read_text().strip()
            if re.fullmatch('[0-9a-f]{24}',job_id):
                res=subprocess.run(['systemctl','is-active',prefix+job_id+'.service'],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True)
                if res.stdout.strip() not in ('inactive','failed','unknown'):
                    raise SystemExit('An approved deploy, rollback, or SRE operation is active; setup makes no changes during it.')
    listed=subprocess.run(
        ['systemctl','list-units','--type=service','--state=running,activating,reloading,deactivating','--no-legend','--plain',
         'qorbaa-release-*.service','qorbaa-sre-*.service','qorbaa-backup.service','qorbaa-restore-test.service'],
        stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,
    )
    if listed.returncode!=0:
        raise SystemExit('Cannot verify idle systemd units (systemctl list-units failed); refusing to modify control plane.')
    if any(line.strip() for line in listed.stdout.splitlines()):
        raise SystemExit('An approved deploy, rollback, SRE, or backup unit is active; setup makes no changes during it.')
    queued=subprocess.run(['systemctl','list-jobs','--no-legend','--plain'],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True)
    if queued.returncode!=0:
        raise SystemExit('Cannot verify idle systemd job queue (systemctl list-jobs failed); refusing to modify control plane.')
    if any(re.search(r'\bqorbaa-(?:release|sre|backup|restore-test)\b',line) for line in queued.stdout.splitlines()):
        raise SystemExit('A Qorbaa deploy, SRE, backup, or restore-test job is queued; setup makes no changes during it.')
def atomic_copy(src,dst,mode):
    tmp=dst.with_name(dst.name+'.tmp')
    shutil.copyfile(src,tmp);os.chown(tmp,0,0);tmp.chmod(mode);os.replace(tmp,dst)
def install_text(path,text,mode):
    tmp=path.with_name(path.name+'.tmp')
    tmp.write_text(text);os.chown(tmp,0,0);tmp.chmod(mode);os.replace(tmp,path)
def directory(path,mode):path.mkdir(parents=True,exist_ok=True);os.chown(path,0,0);path.chmod(mode)
if __name__=='__main__':
 control_plane_only=sys.argv[1:]==['--control-plane-only']
 if sys.argv[1:] and not control_plane_only:raise SystemExit('Usage: install.py [--control-plane-only]')
 if os.geteuid()!=0:raise SystemExit('Run this initial setup command with sudo.')
 for exe in ['sudo','visudo','systemd-run','docker','ssh-keygen']:
  if not shutil.which(exe):raise SystemExit('Required existing host tool missing: '+exe)
 # Check active operations BEFORE creating/modifying BASE or opening control.lock, then re-verify under lock.
 assert_no_active_operations(BASE)
 if not control_plane_only:
  directory(BASE,0o755)
 elif not BASE.is_dir():
  raise SystemExit('Existing control-plane base directory missing; run full install.py first.')
 setup_lock=(BASE/'control.lock').open('a');fcntl.flock(setup_lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
 assert_no_active_operations(BASE)
 if not control_plane_only:
  directory(LIB,0o755);directory(BASE/'jobs',0o700);directory(PRIVATE,0o700)
 accounts=((SRE_USER,SRE_HOME),) if control_plane_only else ((USER,HOME),(SRE_USER,SRE_HOME))
 for account_user,account_home in accounts:
  try:
   account=pwd.getpwnam(account_user)
   if account.pw_dir!=str(account_home):raise SystemExit('Existing account differs; refusing to take over it.')
   groups=subprocess.check_output(['id','-Gn',account_user],text=True).strip().split()
   if any(g in groups for g in ['sudo','docker','adm']):raise SystemExit('Dedicated account must not have privileged groups.')
  except KeyError:
   run(['useradd','--system','--home-dir',account_home,'--shell','/bin/sh',account_user])
  directory(account_home,0o755);directory(account_home/'.ssh',0o755)
 if control_plane_only:
  if not (LIB/'runtime').is_symlink() or not (LIB/'runtime'/'compose.yaml').is_file():
   raise SystemExit('Existing installed runtime missing; run full install.py first.')
  print('MODE: --control-plane-only (existing runtime snapshot and Codex runtime fixes preserved untouched).')
 else:
  for path in RUNTIME_FILES:
   source=TEMPLATES/path
   if not source.is_file() or source.is_symlink():raise SystemExit('Approved runtime file missing or symlink: '+path)
  fingerprint=hashlib.sha256(b''.join((TEMPLATES/p).read_bytes() for p in RUNTIME_FILES)).hexdigest()[:16]
  runtime=LIB/('runtime-'+fingerprint);directory(runtime,0o750)
  for path in RUNTIME_FILES:
   target=runtime/path;target.parent.mkdir(parents=True,exist_ok=True)
   shutil.copyfile(TEMPLATES/path,target);os.chown(target,0,0);target.chmod(0o600)
  # The configuration the site actually runs (not the deploy kit's original file), carried with its env_file
  # references, proven equivalent, and only then made current. Secret values are never written or printed.
  sources=active_compose_files()
  print('Active Compose configuration: '+', '.join(map(str,sources)))
  active=carry_compose(sources,runtime/'compose.yaml')
  print('PASS: the new runtime Compose file resolves to exactly the active configuration.')
  stale=running_images_note(active)
  if stale:print('NOTE: running '+', '.join(stale)+' image(s) differ from what the configuration now names; the deployer\'s rollback-images stage handles this (docs/operations/ORACLE-IMAGE-IDENTITY.md).')
  switch_runtime(runtime.name)
 # Install helper dependencies atomically BEFORE control.py so control.py never runs with missing siblings.
 for name in ('scrub.py','sre.py','control.py'):
  atomic_copy(HERE/name,LIB/name,0o644)
  print('INSTALLED '+name+' sha256='+hashlib.sha256((LIB/name).read_bytes()).hexdigest())
 if not control_plane_only:
  install_text(pathlib.Path('/usr/local/sbin/qorbaa-deploy-control'),'#!/bin/sh\nexec /usr/bin/python3 -I /usr/local/lib/qorbaa-deploy/control.py control\n',0o755)
  install_text(pathlib.Path('/usr/local/bin/qorbaa-deploy-ssh'),'#!/bin/sh\nexec /usr/bin/python3 -I /usr/local/lib/qorbaa-deploy/control.py ssh\n',0o755)
 install_text(pathlib.Path('/usr/local/sbin/qorbaa-sre-control'),'#!/bin/sh\nexec /usr/bin/python3 -I /usr/local/lib/qorbaa-deploy/control.py control-sre\n',0o755)
 install_text(pathlib.Path('/usr/local/bin/qorbaa-sre-ssh'),'#!/bin/sh\nexec /usr/bin/python3 -I /usr/local/lib/qorbaa-deploy/control.py ssh-sre\n',0o755)
 key=PRIVATE/'id_ed25519'
 if not control_plane_only:
  if not key.exists():run(['ssh-keygen','-q','-t','ed25519','-N','','-C','qorbaa-github-actions-to-oracle','-f',key])
  os.chown(key,0,0);key.chmod(0o600)
  public=(PRIVATE/'id_ed25519.pub').read_text().strip()
  install_text(HOME/'.ssh/authorized_keys','restrict,command="/usr/local/bin/qorbaa-deploy-ssh" '+public+'\n',0o644)
 sre_key=PRIVATE/'sre_id_ed25519'
 if not sre_key.exists():run(['ssh-keygen','-q','-t','ed25519','-N','','-C','qorbaa-sre-github-actions-to-oracle','-f',sre_key])
 os.chown(sre_key,0,0);sre_key.chmod(0o600)
 sre_public=(PRIVATE/'sre_id_ed25519.pub').read_text().strip()
 install_text(SRE_HOME/'.ssh/authorized_keys','restrict,command="/usr/local/bin/qorbaa-sre-ssh" '+sre_public+'\n',0o644)
 # Explicit empty-argument rules: no generic sudo/python/docker/systemctl access; SRE role physically isolated from deploy.
 sudo_specs=((SRE_USER,'/usr/local/sbin/qorbaa-sre-control','qorbaa-sre'),) if control_plane_only else ((USER,'/usr/local/sbin/qorbaa-deploy-control','qorbaa-deploy'),(SRE_USER,'/usr/local/sbin/qorbaa-sre-control','qorbaa-sre'))
 for sudo_user,sudo_target,sudo_name in sudo_specs:
  sudoers=pathlib.Path('/etc/sudoers.d')/sudo_name
  candidate=PRIVATE/(sudo_name+'.sudoers.candidate')
  install_text(candidate,sudo_user+' ALL=(root) NOPASSWD: '+sudo_target+' ""\n',0o440)
  run(['visudo','-cf',candidate]);atomic_copy(candidate,sudoers,0o440)
  run(['visudo','-cf',sudoers])
 hostkey=pathlib.Path('/etc/ssh/ssh_host_ed25519_key.pub').read_text().split()
 known='84.13.138.215 '+hostkey[0]+' '+hostkey[1]+'\n'
 if not control_plane_only or not (PRIVATE/'known_hosts').is_file():
  install_text(PRIVATE/'known_hosts',known,0o644)
 # Exercise exact sudo permission and command rejection without starting deployment.
 req=b'{"action":"status","id":"000000000000000000000000"}'
 if not control_plane_only:
  run(['runuser','-u',USER,'--','sudo','-n','--','/usr/local/sbin/qorbaa-deploy-control'],input=req)
 run(['runuser','-u',SRE_USER,'--','sudo','-n','--','/usr/local/sbin/qorbaa-sre-control'],input=req)
 # Verify real SSH key authentication, forced-command rejection, and SRE deploy-channel isolation on loopback.
 ssh_base=['ssh','-F','/dev/null','-T','-o','BatchMode=yes','-o','IdentitiesOnly=yes','-o','StrictHostKeyChecking=yes','-o','HostKeyAlias=84.13.138.215','-o','UserKnownHostsFile='+str(PRIVATE/'known_hosts'),'-o','ConnectTimeout=10']
 if not control_plane_only:
  ssh=ssh_base+['-i',str(key),USER+'@127.0.0.1']
  result=run(ssh+['status 000000000000000000000000'],stdout=subprocess.PIPE)
  if json.loads(result.stdout).get('status')!='unknown':raise SystemExit('Unexpected local SSH protocol response')
  denied=subprocess.run(ssh+['id'],stdout=subprocess.PIPE,stderr=subprocess.PIPE)
  if denied.returncode==0:raise SystemExit('SSH must reject arbitrary commands')
 sre_ssh=ssh_base+['-i',str(sre_key),SRE_USER+'@127.0.0.1']
 sre_result=run(sre_ssh+['status 000000000000000000000000'],stdout=subprocess.PIPE)
 if json.loads(sre_result.stdout).get('status')!='unknown':raise SystemExit('Unexpected local SRE SSH protocol response')
 for forbidden in ('id','deploy '+('0'*40)+' '+('0'*24),'rollback '+('0'*40)+' '+('0'*24)):
  if subprocess.run(sre_ssh+[forbidden],stdout=subprocess.PIPE,stderr=subprocess.PIPE).returncode==0:
   raise SystemExit('SRE SSH channel must reject: '+forbidden.split()[0])
 print('PASS: SRE key authenticates; arbitrary commands and SRE deploy/rollback are rejected.')
 print('SETUP COMPLETE. No deployment or Caddy reload performed.')
 if not control_plane_only:
  print('GitHub secret ORACLE_DEPLOY_KEY: copy private key locally from '+str(key)+' (never paste into chat/logs).')
 print('GitHub secret ORACLE_SRE_KEY: copy private key locally from '+str(sre_key)+' (never paste into chat/logs).')
 print('GitHub variable ORACLE_KNOWN_HOSTS (public host-key pin):')
 print(known.strip())
 print('Dedicated key has forced-command restrictions; account has no Docker group or general sudo.')
