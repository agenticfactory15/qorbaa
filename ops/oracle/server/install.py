#!/usr/bin/env python3
"""One-time host setup. Does not deploy, restart Caddy or touch application data."""
import hashlib,json,os,pathlib,pwd,shutil,subprocess,sys,fcntl,re
HERE=pathlib.Path(__file__).resolve().parent;KIT=pathlib.Path('/opt/qurba/deploy-kit');TEMPLATES=HERE.parent/'runtime'
LIB=pathlib.Path('/usr/local/lib/qorbaa-deploy');BASE=pathlib.Path('/var/lib/qorbaa-deploy')
USER='qorbaa-deploy';HOME=BASE/'ssh';PRIVATE=pathlib.Path('/opt/qurba/.deploy/github-actions')
RUNTIME_FILES=['public-release.py','mvp-upgrade.py','public/cloudflare-networks.txt','public/dns_check.py',
'mvp/Dockerfile','mvp/Dockerfile.dockerignore','mvp/Caddyfile','mvp/check-all.cjs','mvp/load-lineage.cjs','mvp/founding-check.cjs','mvp/browser.mjs']
D=['docker','--host=unix:///var/run/docker.sock'];PROJECT='qorbaa-pilot'
def run(args,**kwargs):return subprocess.run([str(x) for x in args],check=True,**kwargs)
def out(args):return run(args,stdout=subprocess.PIPE).stdout.decode()
def active_compose_files():
    """The Compose files the running stack was started from, as Docker Compose labels every container. The deploy kit's
    original /opt/qurba/deploy-kit/compose.yaml is never assumed: it can hold an old image, old settings and networks."""
    seen=set()
    for c in out(D+['ps','-q','--filter','label=com.docker.compose.project='+PROJECT]).split():
        labels=json.loads(out(D+['inspect',c]))[0]['Config'].get('Labels') or {}
        if labels.get('com.docker.compose.project.config_files'):seen.add(labels['com.docker.compose.project.config_files'])
    if len(seen)>1:raise SystemExit('Running services were started from different Compose files; refusing to choose one.')
    if seen:paths=[pathlib.Path(p) for p in seen.pop().split(',')]
    else:
        current=LIB/'runtime'/'compose.yaml'
        if not current.is_file():raise SystemExit('No running '+PROJECT+' services and no installed runtime Compose file; refusing to guess the active configuration.')
        paths=[current.resolve()]
    for p in paths:
        if not p.is_file():raise SystemExit('Active Compose file is missing: '+str(p))
    return paths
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
def install_text(path,text,mode):path.write_text(text);os.chown(path,0,0);path.chmod(mode)
def directory(path,mode):path.mkdir(parents=True,exist_ok=True);os.chown(path,0,0);path.chmod(mode)
if __name__=='__main__':
 if os.geteuid()!=0:raise SystemExit('Run this initial setup command with sudo.')
 for exe in ['sudo','visudo','systemd-run','docker','ssh-keygen']:
  if not shutil.which(exe):raise SystemExit('Required existing host tool missing: '+exe)
 directory(BASE,0o755)
 setup_lock=(BASE/'control.lock').open('a');fcntl.flock(setup_lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
 active=BASE/'active'
 if active.exists() and re.fullmatch('[0-9a-f]{24}',active.read_text().strip()):
  unit='qorbaa-release-'+active.read_text().strip()+'.service'
  if subprocess.run(['systemctl','is-active','--quiet',unit]).returncode==0:raise SystemExit('An approved deployment is active; setup makes no changes during it.')
 directory(LIB,0o755);directory(BASE/'jobs',0o700);directory(PRIVATE,0o700)
 try:
  account=pwd.getpwnam(USER)
  if account.pw_dir!=str(HOME):raise SystemExit('Existing account differs; refusing to take over it.')
  groups=subprocess.check_output(['id','-Gn',USER],text=True).strip().split()
  if any(g in groups for g in ['sudo','docker','adm']):raise SystemExit('Dedicated account must not have privileged groups.')
 except KeyError:
  run(['useradd','--system','--home-dir',HOME,'--shell','/bin/sh',USER])
 directory(HOME,0o755);directory(HOME/'.ssh',0o755)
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
 shutil.copyfile(HERE/'control.py',LIB/'control.py');os.chown(LIB/'control.py',0,0);(LIB/'control.py').chmod(0o644)
 install_text(pathlib.Path('/usr/local/sbin/qorbaa-deploy-control'),'#!/bin/sh\nexec /usr/bin/python3 -I /usr/local/lib/qorbaa-deploy/control.py control\n',0o755)
 install_text(pathlib.Path('/usr/local/bin/qorbaa-deploy-ssh'),'#!/bin/sh\nexec /usr/bin/python3 -I /usr/local/lib/qorbaa-deploy/control.py ssh\n',0o755)
 key=PRIVATE/'id_ed25519'
 if not key.exists():run(['ssh-keygen','-q','-t','ed25519','-N','','-C','qorbaa-github-actions-to-oracle','-f',key])
 os.chown(key,0,0);key.chmod(0o600)
 public=(PRIVATE/'id_ed25519.pub').read_text().strip()
 install_text(HOME/'.ssh/authorized_keys','restrict,command="/usr/local/bin/qorbaa-deploy-ssh" '+public+'\n',0o644)
 # An explicit empty-argument rule: no generic sudo/python/docker/systemctl access.
 sudoers=pathlib.Path('/etc/sudoers.d/qorbaa-deploy')
 candidate=PRIVATE/'sudoers.candidate'
 install_text(candidate,USER+' ALL=(root) NOPASSWD: /usr/local/sbin/qorbaa-deploy-control ""\n',0o440)
 run(['visudo','-cf',candidate]);shutil.copyfile(candidate,sudoers);sudoers.chmod(0o440)
 run(['visudo','-cf',sudoers])
 hostkey=pathlib.Path('/etc/ssh/ssh_host_ed25519_key.pub').read_text().split()
 known='84.13.138.215 '+hostkey[0]+' '+hostkey[1]+'\n'
 install_text(PRIVATE/'known_hosts',known,0o644)
 # Exercise exact sudo permission and command rejection without starting deployment.
 req=b'{"action":"status","id":"000000000000000000000000"}'
 run(['runuser','-u',USER,'--','sudo','-n','--','/usr/local/sbin/qorbaa-deploy-control'],input=req)
 # Verify real SSH key authentication and forced-command rejection on loopback.
 ssh=['ssh','-F','/dev/null','-T','-i',str(key),'-o','BatchMode=yes','-o','IdentitiesOnly=yes','-o','StrictHostKeyChecking=yes','-o','HostKeyAlias=84.13.138.215','-o','UserKnownHostsFile='+str(PRIVATE/'known_hosts'),'-o','ConnectTimeout=10',USER+'@127.0.0.1']
 result=run(ssh+['status 000000000000000000000000'],stdout=subprocess.PIPE)
 if json.loads(result.stdout).get('status')!='unknown':raise SystemExit('Unexpected local SSH protocol response')
 denied=subprocess.run(ssh+['id'],stdout=subprocess.PIPE,stderr=subprocess.PIPE)
 if denied.returncode==0:raise SystemExit('SSH must reject arbitrary commands')
 print('PASS: dedicated key authenticates; arbitrary SSH commands are rejected.')
 print('SETUP COMPLETE. No deployment or Caddy reload performed.')
 print('GitHub secret ORACLE_DEPLOY_KEY: copy private key locally from '+str(key)+' (never paste into chat/logs).')
 print('GitHub variable ORACLE_KNOWN_HOSTS (public host-key pin):')
 print(known.strip())
 print('Dedicated key has forced-command restrictions; account has no Docker group or general sudo.')
