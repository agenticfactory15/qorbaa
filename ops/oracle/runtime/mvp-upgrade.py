#!/usr/bin/env python3
"""Oracle MVP upgrade. Infrastructure only; never edit application source."""
import base64, datetime, hashlib, http.client, importlib.util, json, os, pathlib, pwd, re, secrets, shutil, socket, ssl, subprocess, sys, time, fcntl
ROOT=pathlib.Path('/opt/qurba');KIT=pathlib.Path(os.environ.get('QORBAA_DEPLOY_KIT',str(ROOT/'deploy-kit')));MVP=KIT/'mvp';SOURCE=ROOT/'source';STATE=ROOT/'.deploy/mvp-upgrade';HOST=pathlib.Path('/etc/caddy/Caddyfile');ORIGIN='https://qorbaa.com'
CURRENT_STAGE='initialization'
EXPECTED_MIGRATIONS=16
FAMILY_TLS=pathlib.Path('/etc/caddy/family-tls')
FAMILY_BEGIN='# BEGIN QORBAA MANAGED FAMILY HOSTS'
FAMILY_END='# END QORBAA MANAGED FAMILY HOSTS'
D=['docker','--host=unix:///var/run/docker.sock'];P=D+['compose','-p','qorbaa-pilot','-f',str(KIT/'compose.yaml')]
for key in ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH','COMPOSE_PROJECT_NAME','COMPOSE_FILE','COMPOSE_PROFILES']:os.environ.pop(key,None)
# PostHog (D-098): settings live only in the server's private store, never in Git, compose files, image history or logs.
POSTHOG_HOST='https://us.i.posthog.com'
POSTHOG_STORE=ROOT/'.deploy/pilot-secrets/posthog.env'
POSTHOG_KEYS=('POSTHOG_KEY','POSTHOG_HOST','ANALYTICS_SALT')
def run(args,**kw):return subprocess.run([str(x) for x in args],check=True,**kw)
def out(args):return run(args,stdout=subprocess.PIPE).stdout.decode().strip()
def write(path,text,mode=0o600):path=pathlib.Path(path);path.write_text(text);path.chmod(mode)
def inspect(ids):return json.loads(out(D+['inspect']+ids))
def cid(service):return out(P+['ps','-q',service])
def log_run(name,args,**kwargs):
    global CURRENT_STAGE
    CURRENT_STAGE=name
    print('RUN: '+name,flush=True)
    with (RUN/(name+'.log')).open('wb') as log:run(args,stdout=log,stderr=log,**kwargs)
    print('PASS: '+name,flush=True)
def stage(name):
    """Names the step a failure is reported under (LAST-REPORT.json, PROGRAMMER-REPORT.md)."""
    global CURRENT_STAGE
    CURRENT_STAGE=name
    print('STAGE: '+name,flush=True)

def storage_maintenance(keep=(),minimum_free=0):
    """upgrade() owns STATE/lock throughout; standalone maintenance acquires that same lock."""
    spec=importlib.util.spec_from_file_location('qorbaa_storage',pathlib.Path(__file__).with_name('image-maintenance.py'))
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    return module.cleanup(apply=True,state_dir=STATE,keep=keep,minimum_free=minimum_free)

# ---- Image identity ------------------------------------------------------------------------------------------------
# A tag is only a name: a rebuild of the same commit moved `qorbaa-mvp-api:<sha12>` to the new image and left the live
# one untagged, where a cleanup could remove it. Candidates now get a tag of their own run; the images the site runs
# are validated and pinned under rollback tags before anything is built, and every use checks the exact image ID.
BUILD_STAGES=('check','api','web','browser')
# The standalone extractor (#273) is optional: built after every Qorbaa check has passed, started after Qorbaa is
# live, and never able to fail, block or roll back a Qorbaa release. Its data stays outside Qorbaa's database.
EXTRACTTREE_DATA=pathlib.Path(os.environ.get('QORBAA_EXTRACTTREE_DATA','/var/lib/qorbaa-extracttree'))
def build_extracttree(target,run_id):
    """Returns the built extractor tag, or None (with a warning) when it cannot be built here."""
    tag='qorbaa-mvp-extracttree:'+target[:12]+'-'+run_id
    try:
        (EXTRACTTREE_DATA/'outputs').mkdir(parents=True,exist_ok=True)
        log_run('build-extracttree',D+['build','--platform','linux/arm64','--build-arg','REVISION='+target,'-f',MVP/'Dockerfile','--target','extracttree','-t',tag,SOURCE],env={**os.environ,'DOCKER_BUILDKIT':'1'})
        if revision_of(image_info(tag))!=target:raise RuntimeError('extracttree image is missing or has another revision')
        return tag
    except Exception as e:
        print('WARNING: extracttree skipped; Qorbaa is unaffected: '+str(e),flush=True)
        return None
REVIEWED_PAIR=STATE/'reviewed-rollback.json'
def image_info(ref):
    """`docker image inspect` of one reference, or None when no such image is present locally."""
    r=subprocess.run([str(x) for x in D+['image','inspect',ref]],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    if r.returncode!=0:return None
    data=json.loads(r.stdout.decode() or '[]')
    return data[0] if data else None
def revision_of(info):return ((info or {}).get('Config') or {}).get('Labels',{}).get('org.opencontainers.image.revision') or None
def candidate_tags(target,run_id):
    """One tag per run: rebuilding a commit never moves a tag the site or a rollback relies on."""
    assert re.fullmatch(r'[0-9a-f]{40}',target),'Invalid target commit'
    assert re.fullmatch(r'[A-Za-z0-9_.-]{1,80}',run_id),'Invalid run id'
    return {x:'qorbaa-mvp-'+x+':'+target[:12]+'-'+run_id for x in BUILD_STAGES}
def pin_image(image_id,service,label):
    """Tags an exact image ID under a rollback name and proves the tag resolves to it."""
    tag='qorbaa-mvp-rollback-'+service+':'+label
    run(D+['tag',image_id,tag])
    info=image_info(tag)
    if not info or info.get('Id')!=image_id:raise RuntimeError('Rollback pin '+tag+' does not resolve to '+image_id)
    return tag
def check_pair(images,expect_commit=None):
    """Both rollback images present with exactly these IDs, built for ARM64, from one commit. Returns that commit."""
    revs={}
    for service in ('api','web'):
        iid=images.get(service)
        if not (isinstance(iid,str) and re.fullmatch(r'sha256:[0-9a-f]{64}',iid)):raise RuntimeError('Rollback '+service+' image must be a full sha256 image ID')
        info=image_info(iid)
        if not info:raise RuntimeError('Rollback '+service+' image '+iid[:19]+' is not present on this server')
        if info.get('Id')!=iid:raise RuntimeError('Rollback '+service+' image resolves to a different ID')
        if info.get('Architecture') not in ('arm64','aarch64'):raise RuntimeError('Rollback '+service+' image is not ARM64')
        revs[service]=revision_of(info)
    if not revs['api'] or revs['api']!=revs['web']:raise RuntimeError('Rollback api and web images must carry one commit revision')
    if expect_commit and not revs['api'].startswith(expect_commit):raise RuntimeError('Rollback images are from '+revs['api'][:12]+', not '+expect_commit)
    return revs['api']
def rollback_images(live,run_id,reviewed_path=None):
    """Before building: the images the live api and web containers run, validated and pinned. When they are no longer
    present, only an operator-reviewed pair recorded for exactly these live IDs (`review-rollback`) may stand in;
    a candidate is never used. Returns {'source', 'commit', 'images': {service: id}, 'pins': {service: tag}}."""
    reviewed_path=pathlib.Path(reviewed_path or REVIEWED_PAIR)
    missing=[s for s in ('api','web') if not image_info(live[s])]
    if not missing:
        commit=check_pair(live);source='live';images={s:live[s] for s in ('api','web')}
    else:
        if not reviewed_path.exists():
            raise RuntimeError('The live '+'/'.join(missing)+' image is not present, so the site has no rollback image. Nothing was built. Review a rollback pair first: public-release.py review-rollback')
        rec=json.loads(reviewed_path.read_text())
        if rec.get('for_live')!={s:live[s] for s in ('api','web')}:
            raise RuntimeError('The reviewed rollback pair was recorded for other live images; review it again: public-release.py review-rollback')
        images={s:rec['images'][s] for s in ('api','web')}
        commit=check_pair(images,rec.get('commit'));source='reviewed'
    pins={s:pin_image(images[s],s,run_id) for s in ('api','web')}
    return {'source':source,'commit':commit,'images':images,'pins':pins}
def check_candidates(tags,previous,target):
    """Right after the build: each candidate exists under its run's tag, carries the target revision, and is not one
    of the rollback images. Returns the candidate image IDs."""
    built={}
    for x in BUILD_STAGES:
        info=image_info(tags[x])
        if not info:raise RuntimeError('Candidate '+x+' image is missing right after its build')
        if revision_of(info)!=target:raise RuntimeError('Candidate '+x+' image does not carry the target revision')
        built[x]=info['Id']
    if {built['api'],built['web']}&set(previous['images'].values()):raise RuntimeError('A candidate is the same image as the rollback pair')
    return built
def compatibility_check(previous,start_api,ready,remove):
    """Its own failure stage: the pinned rollback API image (never a candidate) starts on the upgraded schema."""
    stage('old-image-compatibility')
    old=start_api(previous['pins']['api'])
    try:
        if inspect([old])[0]['Image']!=previous['images']['api']:raise RuntimeError('Compatibility check did not run the rollback image')
        ready(old,'/healthz')
    finally:remove(old)
def verify_running(expected):
    """After `up`: the api and web containers run exactly the expected image IDs."""
    for service in ('api','web'):
        got=inspect([cid(service)])[0]['Image']
        if got!=expected[service]:raise RuntimeError('The running '+service+' container is not the expected image')

def closing_brace(text,opening):
    depth=0;quote=None;comment=False;escaped=False
    for i in range(opening,len(text)):
        c=text[i]
        if comment:
            if c=='\n':comment=False
            continue
        if quote:
            if escaped:escaped=False
            elif c=='\\':escaped=True
            elif c==quote:quote=None
            continue
        if c in ('"',"'",'`'):quote=c;continue
        if c=='#':comment=True;continue
        if c=='{':depth+=1
        if c=='}':
            depth-=1
            if not depth:return i
    raise RuntimeError('Unbalanced host Caddy config')
def host_config(original,route):
    match=re.search(r'(?m)^qorbaa\.com\s*\{',original)
    if not match:raise RuntimeError('Existing qorbaa.com virtual host not found')
    opening=original.index('{',match.start());end=closing_brace(original,opening)
    old=original[match.start():end+1];tls=re.search(r'\btls\s*\{',old)
    if not tls:raise RuntimeError('Cannot preserve existing domain TLS block safely')
    begin=tls.start();tlsend=closing_brace(old,old.index('{',tls.start()))
    return original[:match.start()]+'qorbaa.com {\n'+old[begin:tlsend+1]+'\n'+route+'\n}'+original[end+1:]
def route_text():
    ranges=[x for x in (KIT/'public/cloudflare-networks.txt').read_text().splitlines() if x and not x.startswith('#')]
    return '''route {
 header {
  Referrer-Policy same-origin
  X-Content-Type-Options nosniff
  X-Frame-Options DENY
  Permissions-Policy "camera=(), microphone=(), geolocation=()"
  Content-Security-Policy "default-src 'self'; script-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self' '''+POSTHOG_HOST+'''; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
 }
 @extracttree path /extracttree /extracttree/*
 header @extracttree Content-Security-Policy "default-src 'self'; script-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
 # Trust Cloudflare's client header ONLY on actual Cloudflare connections.
 request_header X-Qorbaa-Client-IP {http.request.remote.host}
 @cloudflare remote_ip '''+' '.join(ranges)+'''
 request_header @cloudflare X-Qorbaa-Client-IP {http.request.header.CF-Connecting-IP}
 request_body {
  max_size 51MB
 }
 reverse_proxy https://127.0.0.1:3443 {
  header_up Host localhost:8443
  header_up X-Forwarded-Host {http.request.host}
  header_up X-Forwarded-Proto https
  header_up X-Forwarded-For {http.request.header.X-Qorbaa-Client-IP}
  header_up -X-Qorbaa-Client-IP
  transport http {
   tls_server_name localhost
   tls_trust_pool file /etc/caddy/qorbaa-pilot/pilot-root.crt
   dial_timeout 5s
   read_timeout 310s
   response_header_timeout 310s
  }
 }
}'''
def family_host_config(original,route):
    """Only replace our own marked block; preserve explicit hosts and apex TLS."""
    if original.count(FAMILY_BEGIN)!=original.count(FAMILY_END) or original.count(FAMILY_BEGIN)>1:
        raise RuntimeError('Ambiguous managed family Caddy block')
    if FAMILY_BEGIN in original:
        start=original.index(FAMILY_BEGIN);end=original.index(FAMILY_END,start)+len(FAMILY_END)
        original=original[:start]+original[end:]
    if re.search(r'(?m)^\s*(?:https://)?\*\.qorbaa\.com\b',original):
        raise RuntimeError('Existing unmanaged wildcard host; operator review required')
    return host_config(original,route).rstrip()+'\n\n'+FAMILY_BEGIN+'\n*.qorbaa.com {\n tls '+str(FAMILY_TLS/'origin.pem')+' '+str(FAMILY_TLS/'origin.key')+'\n'+route+'\n}\n'+FAMILY_END+'\n'

def family_preflight():
    cert=FAMILY_TLS/'origin.pem';key=FAMILY_TLS/'origin.key'
    for p in (cert,key):
        if not p.is_file() or p.is_symlink() or p.stat().st_uid!=0 or p.stat().st_mode & 0o027:
            raise RuntimeError('Family TLS files must be root-owned, non-symlink and private')
    run(['openssl','x509','-in',cert,'-noout','-checkend','604800'],stdout=subprocess.DEVNULL)
    sans=out(['openssl','x509','-in',cert,'-noout','-ext','subjectAltName'])
    if 'DNS:*.qorbaa.com' not in re.split(r'[,\s]+',sans):
        raise RuntimeError('Family TLS certificate lacks wildcard SAN')
    if out(['openssl','x509','-in',cert,'-pubkey','-noout'])!=out(['openssl','pkey','-in',key,'-pubout']):
        raise RuntimeError('Family TLS key mismatch')
    user=out(['systemctl','show','caddy','-p','User','--value']) or 'root'
    run(['runuser','-u',user,'--','test','-r',key])
    run(['runuser','-u',user,'--','test','-r',cert])
    # Random label exercises wildcard DNS without assuming any registered family.
    probe='r1-probe-'+secrets.token_hex(8)+'.qorbaa.com'
    socket.getaddrinfo(probe,443)
    return probe

def family_smoke(probe):
    status,headers,body=health(host=probe,path='/manifest.webmanifest',remote=True)
    assert status==404 and json.loads(body).get('error')=='app_unavailable','Unknown family host must not get the general manifest'
    assert 'no-store' in headers.get('cache-control',''),'Family manifest must not be cached'
    status,headers,body=health(path='/manifest.webmanifest',remote=True)
    assert status==200 and json.loads(body).get('name'),'General manifest unavailable'
    assert 'no-store' in headers.get('cache-control',''),'General manifest must not be cached'

def health(host='qorbaa.com',path='/readyz',remote=False):
    context=ssl.create_default_context()
    # Cloudflare Origin CA is intentionally not in browser/public CA stores.
    # Pin the operator-installed certificate for loopback-origin probes only;
    # keep hostname/expiry checks and public trust unchanged at the edge.
    origin_cert=FAMILY_TLS/'origin.pem'
    if not remote and origin_cert.is_file():
        if origin_cert.is_symlink() or origin_cert.stat().st_uid!=0 or origin_cert.stat().st_mode & 0o022:
            raise RuntimeError('Origin TLS probe certificate must be root-owned and non-writable by others')
        context.load_verify_locations(cafile=str(origin_cert))
        context.verify_flags |= ssl.VERIFY_X509_PARTIAL_CHAIN
    conn=http.client.HTTPSConnection(host,443,context=context,timeout=20)
    if not remote:conn._create_connection=lambda address,timeout=None,source_address=None:socket.create_connection(('127.0.0.1',443),timeout,source_address)
    try:
        conn.request('GET',path);r=conn.getresponse();return r.status,dict((k.lower(),v) for k,v in r.getheaders()),r.read()
    finally:conn.close()
def smoke():
    for remote in [False,True]:
        status,h,body=health(path='/',remote=remote);assert status==200 and 'www-authenticate' not in h and b'<div id="root"' in body,'Anonymous homepage failed'
        assert "connect-src 'self' "+POSTHOG_HOST in h.get('content-security-policy',''),'CSP does not allow the PostHog host'
        status,_,body=health(remote=remote);assert status==200 and json.loads(body)=={'status':'ready','migrations':EXPECTED_MIGRATIONS},'Readiness migration count does not match requested release'
        for path in ['/api/auth/me','/api/tree/focus/me','/api/imports']:
            assert health(path=path,remote=remote)[0]==401,'Anonymous private API access: '+path
        # Actual edge path is checked explicitly, not only direct Oracle.
        assert health(path='/',remote=remote)[0]==200
    print('PASS: direct-origin and Cloudflare public homepage; readiness='+str(EXPECTED_MIGRATIONS)+'; anonymous private APIs denied.',flush=True)
def git(args):
    owner=pwd.getpwuid(SOURCE.stat().st_uid).pw_name
    ssh='ssh -i /opt/qurba/.deploy/qorbaa_ed25519 -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=/opt/qurba/.deploy/known_hosts -o ConnectTimeout=15'
    return out(['runuser','-u',owner,'--','env','GIT_SSH_COMMAND='+ssh,'git','-C',SOURCE]+args)
def posthog_settings(path=None,require_root=True):
    """The private PostHog store (KEY=value lines; only POSTHOG_KEY, POSTHOG_HOST, ANALYTICS_SALT). Absent: analytics
    stay off. Every check names the setting, never its value."""
    path=pathlib.Path(path or POSTHOG_STORE)
    if not path.exists():return {}
    st=path.stat()
    if require_root and st.st_uid!=0:raise PermissionError('PostHog store must be owned by root')
    if st.st_mode & 0o077:raise PermissionError('PostHog store must be private (chmod 600)')
    values={}
    for n,line in enumerate(path.read_text().splitlines(),1):
        line=line.strip()
        if not line or line.startswith('#'):continue
        k,sep,v=line.partition('=');k=k.strip();v=v.strip()
        if len(v)>=2 and v[0]==v[-1] and v[0] in '"\'':v=v[1:-1]
        if not sep or k not in POSTHOG_KEYS:raise ValueError('PostHog store line '+str(n)+': only '+', '.join(POSTHOG_KEYS)+' are allowed')
        if k in values:raise ValueError('PostHog store: '+k+' is set twice')
        values[k]=v
    missing=[k for k in POSTHOG_KEYS if not values.get(k)]
    if missing:raise ValueError('PostHog store is missing '+', '.join(missing))
    if not re.fullmatch(r'phc_[A-Za-z0-9]{20,80}',values['POSTHOG_KEY']):raise ValueError('POSTHOG_KEY must be a PostHog project key (phc_...)')
    if values['POSTHOG_HOST']!=POSTHOG_HOST:raise ValueError('POSTHOG_HOST must be '+POSTHOG_HOST+' (the address allowed by the CSP)')
    try:salt=base64.b64decode(values['ANALYTICS_SALT'],validate=True)
    except ValueError:salt=b''
    if len(salt)<32:raise ValueError('ANALYTICS_SALT must be at least 32 random bytes, base64')
    return values
def write_posthog_files(values,secret_dir,run_dir):
    """From the checked store: the API's env file (private store) and the web build's BuildKit secret (this run only).
    Returns (api env file or None, web secret file or None, a cache tag that never contains the key)."""
    if not values:return None,None,'off'
    api=pathlib.Path(secret_dir)/'analytics.env'
    write(api,''.join(k+'='+values[k]+'\n' for k in POSTHOG_KEYS))
    web=pathlib.Path(run_dir)/'posthog-web.env'
    write(web,'VITE_POSTHOG_KEY='+values['POSTHOG_KEY']+'\nVITE_POSTHOG_HOST='+values['POSTHOG_HOST']+'\n')
    return api,web,'on-'+hashlib.sha256((values['POSTHOG_KEY']+'|'+values['POSTHOG_HOST']).encode()).hexdigest()[:16]
OPTIONAL=lambda k:k.startswith(('GOOGLE_','VAPID_','SMTP_','MAIL_'))  # mail: MAIL_TRANSPORT, MAIL_FROM, SMTP_* (D-301)
FORCED_ENV={'NODE_ENV','APP_ORIGIN','HOST','PORT','TRUST_PROXY','MAINTENANCE_WORKER','PUSH_WORKER','FAMILY_APPS_ENABLED'}
def raw_config(compose_cmd=None):
    """The project as written: env_file references kept, nothing expanded (`config` alone inlines every env_file value
    and drops the references). Fails closed rather than lose them."""
    try:return json.loads(out((compose_cmd or P)+['config','--no-normalize','--no-interpolate','--format','json']))
    except subprocess.CalledProcessError as e:raise RuntimeError('Cannot read the original env_file references (docker compose config --no-normalize); refusing to drop them') from e
def inline_keys(raw_service):
    env=(raw_service or {}).get('environment') or {}
    return {str(e).split('=',1)[0] for e in env} if isinstance(env,list) else set(env)
def env_file_list(value):
    if not value:return []
    return [value] if isinstance(value,(str,dict)) else list(value)
def env_path(e):return str(e.get('path','')) if isinstance(e,dict) else str(e)
def api_env_files(api,secret_dir,analytics_env=None,original=None):
    """Carries the API's original env_file references (from `raw_config`, before Compose normalization) into the
    generated service, in their order and form, and keeps out of the compose file every value that came from them.
    Optional integrations (Google, Web Push, mail) written inline move to the private integrations file with their
    effective values; PostHog values never stay inline. Only analytics.env is managed: added when on, dropped when off.
    Without `original` (unit tests on already-raw input) the service's own env_file entries are used."""
    env=api.setdefault('environment',{})
    if original is not None:
        keep=inline_keys(original)|FORCED_ENV
        from_files={k:env.pop(k) for k in list(env) if k not in keep}
        existing=env_file_list(original.get('env_file'))
    else:
        from_files={};existing=env_file_list(api.get('env_file'))
    inline_optional=[k for k in env if OPTIONAL(k)]
    effective={k:v for k,v in {**from_files,**env}.items() if OPTIONAL(k)}
    for k in inline_optional+[k for k in POSTHOG_KEYS if k in env]:env.pop(k,None)
    analytics_path=str(pathlib.Path(secret_dir)/'analytics.env')
    files=[e for e in existing if env_path(e)!=analytics_path]
    if inline_optional:
        envfile=pathlib.Path(secret_dir)/'integrations.env'
        write(envfile,''.join(k+'='+json.dumps(v)+'\n' for k,v in effective.items()))
        if str(envfile) not in map(env_path,files):files.append(str(envfile))
    if analytics_env and str(analytics_env) not in map(env_path,files):files.append(str(analytics_env))
    if files:api['env_file']=files
    else:api.pop('env_file',None)
    return api
def restore_env_files(service,raw_service):
    """Rollback: the service's env_file references exactly as they were, and none of their values inline."""
    keep=inline_keys(raw_service)
    service['environment']={k:v for k,v in (service.get('environment') or {}).items() if k in keep}
    refs=env_file_list((raw_service or {}).get('env_file'))
    if refs:service['env_file']=refs
    else:service.pop('env_file',None)
    return service
def secret_files(existing_env):
    secret=ROOT/'.deploy/pilot-secrets';secret.mkdir(mode=0o700,exist_ok=True)
    notes=secret/'notes_key'
    if not notes.exists():write(notes,existing_env.get('NOTES_KEY',base64.b64encode(secrets.token_bytes(32)).decode())+'\n',0o644)
    if existing_env.get('NOTES_KEY'):assert notes.read_text().strip()==existing_env['NOTES_KEY'],'Existing NOTES_KEY conflicts; refusing to rotate encryption key'
    assert len(base64.b64decode(notes.read_text().strip(),validate=True))==32,'NOTES_KEY must be 32 bytes; existing key is never rotated'
    backup=ROOT/'.deploy/mvp-notes-key.backup'
    if not backup.exists():shutil.copyfile(notes,backup);backup.chmod(0o600)
    else:assert backup.read_text().strip()==notes.read_text().strip(),'NOTES_KEY backup conflicts; refusing key rotation'
    return secret

def compose(api_image,web_image,subnet,analytics_env=None,raw=None,extracttree_image=None):
    # Keep all other services, existing project/network/volume names and port mapping.
    raw=raw if raw is not None else raw_config()
    data=json.loads(out(P+['config','--format','json']))
    for s,image in [('api',api_image),('web',web_image)]:data['services'][s]['image']=image;data['services'][s].pop('build',None)
    api=data['services']['api'];api.setdefault('environment',{}).update({'NODE_ENV':'production','APP_ORIGIN':ORIGIN,'HOST':'0.0.0.0','PORT':'3000','TRUST_PROXY':subnet,'MAINTENANCE_WORKER':'on','PUSH_WORKER':'on'})
    if EXPECTED_MIGRATIONS>=75:api['environment']['FAMILY_APPS_ENABLED']='1'
    api_env_files(api,ROOT/'.deploy/pilot-secrets',analytics_env,raw['services']['api'])
    # The other services (database, web, ...) keep their env_file references too, and none of their values inline.
    for name,svc in data['services'].items():
        if name!='api':restore_env_files(svc,raw['services'].get(name,{}))
    api['environment'].pop('NOTES_KEY',None)
    api['environment'].pop('DATABASE_URL',None)
    api['secrets']=[{'source':'db_password'},{'source':'notes_key'}]
    api['healthcheck']={'test':['CMD','node','-e',"fetch('http://127.0.0.1:3000/readyz').then(async r=>{const b=await r.json();process.exit(r.ok&&b.migrations==="+str(EXPECTED_MIGRATIONS)+"?0:1)}).catch(()=>process.exit(1))"],'interval':'10s','timeout':'5s','retries':18,'start_period':'10s'}
    data['secrets']['notes_key']={'file':str(ROOT/'.deploy/pilot-secrets/notes_key')}
    web=data['services']['web'];web['volumes']=[v for v in web['volumes'] if not (isinstance(v,dict) and v.get('target')=='/etc/caddy/Caddyfile')]+[{'type':'bind','source':str(MVP/'Caddyfile'),'target':'/etc/caddy/Caddyfile','read_only':True}]
    if extracttree_image:
        # Its own internal network shared only with web (Caddy): no route to the database or the API, no egress.
        data.setdefault('networks',{})['extracttree']={'internal':True}
        nets=web.get('networks') or {'default':None}
        if isinstance(nets,list):nets=nets+['extracttree']
        else:nets={**nets,'extracttree':None}
        web['networks']=nets
        data['services']['extracttree']={
            'image':extracttree_image,
            'restart':'unless-stopped',
            'networks':['extracttree'],
            'cpus':'1.0','mem_limit':'2g','pids_limit':256,
            'volumes':[{'type':'bind','source':str(EXTRACTTREE_DATA/'outputs'),'target':'/app/outputs'}],
            'healthcheck':{'test':['CMD','python3','-c',"import urllib.request; urllib.request.urlopen('http://127.0.0.1:8085/healthz', timeout=3)"],"interval":'15s','timeout':'5s','retries':12,'start_period':'10s'},
        }
    return json.dumps(data,indent=2)

def rollback(state=None):
    state=state or json.loads((STATE/'current.json').read_text())
    # Restore images/previous runtime config, but NEVER re-enable Basic Authentication.
    old=json.loads(pathlib.Path(state['old_compose']).read_text())
    # The exact previous images: by their pinned tags when this run pinned them, and each must still resolve to the
    # recorded image ID. Never a tag that a later build could have moved, never the candidate.
    ids=state['images'];refs=state.get('rollback_pins') or ids
    for s in ['api','web']:
        info=image_info(refs[s])
        if not info or info.get('Id')!=ids[s]:raise RuntimeError('Rollback image for '+s+' is missing or no longer '+ids[s][:19]+'; nothing was switched. Operator review required (public-release.py review-rollback).')
    for s in ['api','web']:old['services'][s].pop('build',None);old['services'][s]['image']=refs[s]
    for s in ['api','web']:old['services'][s].pop('healthcheck',None)
    # web may depend on api:service_healthy. The old schema-count readiness
    # check cannot be reused after an additive upgrade, but liveness can.
    old['services']['api']['healthcheck']={'test':['CMD','node','-e',"fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"],'interval':'10s','timeout':'5s','retries':18,'start_period':'10s'}
    if state.get('old_compose_raw'):
        raw=json.loads(pathlib.Path(state['old_compose_raw']).read_text())
        for s,svc in old['services'].items():restore_env_files(svc,raw['services'].get(s,{}))
    rollback_file=RUN/'rollback-compose.json';write(rollback_file,json.dumps(old))
    shutil.copyfile(rollback_file,KIT/'compose.yaml')
    # The private proxy can retain its health/ready routes; old API still has healthz.
    run(P+['up','-d','--no-build','--no-deps','--pull','never','api','web'])
    verify_running(ids)
    # Restore prior wildcard block, if any, rather than leaving candidate routing behind.
    write(HOST,host_config(pathlib.Path(state['old_caddy']).read_text(),route_text()),0o644)
    run(['caddy','validate','--config',HOST,'--adapter','caddyfile'])
    run(['systemctl','reload','caddy'])
    for attempt in range(30):
        try:
            if health(path='/healthz')[0]==200:break
        except OSError:pass
        time.sleep(1)
    else:raise RuntimeError('Previous API did not recover; preserved backup and images require operator review')
    state['phase']='rolled_back'
    write(STATE/'current.json',json.dumps(state,indent=2))
    write(MVP/'LAST-REPORT.json',json.dumps({'status':'rolled_back','commit':state.get('previous_commit'),'basic_auth':False}),0o644)
    print('ROLLED BACK to prior images; additive schema/data retained; Basic Authentication remains removed. Backup retained; no volume deletion.',flush=True)

def service_of(info):
    """'api' or 'web' from the image's own tags (qorbaa-mvp-api / qorbaa-mvp-rollback-api, ...), else None."""
    kinds={t.split(':',1)[0].replace('qorbaa-mvp-rollback-','').replace('qorbaa-mvp-','') for t in (info.get('RepoTags') or []) if t.startswith('qorbaa-mvp-')}
    kinds&={'api','web'}
    return kinds.pop() if len(kinds)==1 else None
def review_rollback(args):
    """Operator recovery when the live images are gone. Without arguments: what the site runs and every complete
    api/web pair still on the server, by commit (read-only). With `<commit> <api-image> <web-image>`: checks that
    pair (present, exact IDs, ARM64, one commit, an api and a web image) and records it, pinned, as the rollback pair
    for exactly the current live images. Builds, switches and deletes nothing."""
    live={s:inspect([cid(s)])[0]['Image'] for s in ('api','web')}
    if not args:
        print('Live images:')
        for s in ('api','web'):
            info=image_info(live[s]);print('  '+s+': '+live[s]+('  present, revision '+str(revision_of(info))[:12] if info else '  MISSING'))
        pairs={}
        for line in sorted(set(out(D+['image','ls','--no-trunc','--format','{{.ID}}']).split())):
            info=image_info(line)
            if not info:continue
            kind,rev=service_of(info),revision_of(info)
            if kind and rev:pairs.setdefault(rev,{}).setdefault(kind,[]).append((info['Id'],info.get('Created','')[:19],info.get('Architecture')))
        print('Complete pairs on this server (newest first):')
        for rev,k in sorted(pairs.items(),key=lambda x:max(i[1] for v in x[1].values() for i in v),reverse=True):
            if 'api' in k and 'web' in k:
                a=sorted(k['api'],key=lambda i:i[1])[-1];w=sorted(k['web'],key=lambda i:i[1])[-1]
                print('  '+rev[:12]+'  api '+a[0]+' ('+a[1]+', '+str(a[2])+')\n                web '+w[0]+' ('+w[1]+', '+str(w[2])+')')
                print('    record: public-release.py review-rollback '+rev[:12]+' '+a[0]+' '+w[0])
        return
    if len(args)!=3:raise RuntimeError('Use: review-rollback <commit> <api-image-id> <web-image-id>')
    commit,a,w=args
    if not re.fullmatch(r'[0-9a-f]{7,40}',commit):raise RuntimeError('Invalid commit')
    full={}
    for service,ref in (('api',a),('web',w)):
        if not re.fullmatch(r'(sha256:)?[0-9a-f]{12,64}',ref):raise RuntimeError('Give the '+service+' image by its ID')
        info=image_info(ref)
        if not info:raise RuntimeError('No '+service+' image '+ref[:19]+' on this server')
        if service_of(info)!=service:raise RuntimeError('Image '+ref[:19]+' is not a Qurba '+service+' image')
        full[service]=info['Id']
    rev=check_pair(full,commit)
    pins={s:pin_image(full[s],s,'reviewed-'+rev[:12]) for s in ('api','web')}
    write(REVIEWED_PAIR,json.dumps({'commit':rev,'images':full,'pins':pins,'for_live':live,'reviewed_at':datetime.datetime.now(datetime.timezone.utc).isoformat()},indent=2))
    print('Recorded rollback pair '+rev[:12]+': api '+full['api'][:19]+', web '+full['web'][:19]+'; pinned as '+', '.join(pins.values())+'. It applies only while the site runs the current (missing) images.',flush=True)

def upgrade(check_only=False):
    global EXPECTED_MIGRATIONS
    assert os.uname().machine=='aarch64','Must build on Oracle ARM64'
    if git(['status','--porcelain']):raise RuntimeError('Source has edits; no application code will be overwritten')
    old_commit=git(['rev-parse','HEAD']);git(['fetch','origin','main']);target=git(['rev-parse','origin/main'])
    requested=os.environ.get('QORBAA_EXPECTED_SHA')
    if requested:
        assert re.fullmatch(r'[0-9a-f]{40}',requested),'Invalid requested commit'
        git(['merge-base','--is-ancestor',requested,'origin/main'])
        target=requested
    git(['checkout','--detach',target])
    migrations=sorted((SOURCE/'services/api/migrations').glob('*.sql'))
    EXPECTED_MIGRATIONS=len(migrations)
    assert EXPECTED_MIGRATIONS>=16 and [int(x.name.split('_')[0]) for x in migrations]==list(range(1,EXPECTED_MIGRATIONS+1)),'Migration set must be contiguous and cannot downgrade below MVP v3'
    ids={s:cid(s) for s in ['db','api','web']};assert all(ids.values()),'Existing services missing'
    live_count=int(out(P+['exec','-T','db','psql','-U','qorbaa_pilot','-d','qorbaa_pilot','-Atc','select count(*) from schema_migration']))
    assert live_count<=EXPECTED_MIGRATIONS,'Requested release cannot downgrade the database migration set'
    existing_env=dict(x.split('=',1) for x in inspect([ids['api']])[0]['Config']['Env'] if '=' in x)
    secret=secret_files(existing_env)
    analytics_env,web_secret,web_analytics=write_posthog_files(posthog_settings(),secret,RUN)
    print('PostHog analytics: '+('on' if web_secret else 'off (no private store)'),flush=True)
    live={c['Config']['Labels']['com.docker.compose.service']:c['Image'] for c in inspect(list(ids.values()))}
    stage('rollback-images')
    previous=rollback_images(live,RUN.name)
    print('Rollback pair: '+previous['source']+' images of '+previous['commit'][:12]+' pinned as '+', '.join(previous['pins'].values()),flush=True)
    oldcompose=RUN/'old-compose.json';write(oldcompose,out(P+['config','--format','json']))
    oldraw=RUN/'old-compose.raw.json';write(oldraw,json.dumps(raw_config()))
    oldcaddy=RUN/'old.Caddyfile';write(oldcaddy,HOST.read_text())
    old_commit=previous['commit']
    state={'target':target,'previous_commit':old_commit,'images':previous['images'],'rollback_pins':previous['pins'],'rollback_source':previous['source'],'live_images':{s:live[s] for s in ('api','web')},'old_compose':str(oldcompose),'old_compose_raw':str(oldraw),'old_caddy':str(oldcaddy),'run':str(RUN),'phase':'preparing'}
    write(RUN/'state.json',json.dumps(state,indent=2))
    stage('storage-preflight')
    storage_maintenance(keep=list(previous['pins'].values()),minimum_free=8*1024**3)
    # Family cutover is fail-closed before any build or live change.
    family_probe=None
    if EXPECTED_MIGRATIONS>=75:
        stage('family-ingress-preflight');family_probe=family_preflight()
    candidate=RUN/'candidate.Caddyfile';write(candidate,(family_host_config if family_probe else host_config)(HOST.read_text(),route_text()))
    run(['caddy','adapt','--config',candidate,'--adapter','caddyfile'],stdout=subprocess.DEVNULL)
    backup=RUN/'before-upgrade.dump'
    with backup.open('wb') as stream:run(P+['exec','-T','db','pg_dump','-U','qorbaa_pilot','-d','qorbaa_pilot','-Fc'],stdout=stream)
    with backup.open('rb') as stream:run(P+['exec','-T','db','pg_restore','--list'],stdin=stream,stdout=subprocess.DEVNULL)
    images=candidate_tags(target,RUN.name)
    recorded={}
    analytics=['--build-arg','WEB_ANALYTICS='+web_analytics]+(['--secret','id=posthog_web,src='+str(web_secret)] if web_secret else [])
    try:
        for part in BUILD_STAGES:
            labels={'io.qorbaa.deploy.run':RUN.name,'io.qorbaa.deploy.stage':part}
            args=[a for k,v in labels.items() for a in ('--label',k+'='+v)]
            log_run('build-'+part,D+['build','--platform','linux/arm64','--build-arg','REVISION='+target]+args+analytics+['-f',MVP/'Dockerfile','--target',part,'-t',images[part],SOURCE],env={**os.environ,'DOCKER_BUILDKIT':'1'})
            info=image_info(images[part])
            if not info or not re.fullmatch(r'sha256:[a-f0-9]{64}', info.get('Id','')) or not all(
                (info.get('Config',{}).get('Labels') or {}).get(k)==v for k,v in labels.items()
            ):raise RuntimeError('Built image identity or provenance could not be recorded')
            recorded[part]=info['Id']
            write(RUN/'built-images.tmp', json.dumps(recorded))
            (RUN/'built-images.tmp').replace(RUN/'built-images.json')
    finally:
        if web_secret:web_secret.unlink(missing_ok=True)
    built=check_candidates(images,previous,target)
    state['candidate_images']={x:built[x] for x in ('api','web')};state['candidate_tags']={x:images[x] for x in ('api','web')}
    write(RUN/'state.json',json.dumps(state,indent=2))
    testnet='qorbaa-mvp-check-'+secrets.token_hex(4);containers=[]
    teststate=RUN/'browser-state';teststate.mkdir();teststate.chmod(0o755)
    testpass=RUN/'test-password';write(testpass,'disposable-mvp-test\n',0o644)
    testnotes=RUN/'test-notes';write(testnotes,base64.b64encode(bytes([1])*32).decode()+'\n',0o644)
    run(D+['network','create','--internal',testnet],stdout=subprocess.DEVNULL)
    testsubnet=json.loads(out(D+['network','inspect',testnet]))[0]['IPAM']['Config'][0]['Subnet']
    def start(args):
        value=out(D+['run','-d']+args);containers.append(value);return value
    def testapi(image,name,dbname='qorbaa_pilot',old=False):
        args=['--name',name,'--network',testnet,'--network-alias','api','--mount',f'type=bind,src={testpass},dst=/run/secrets/db_password,readonly']
        args+=['--mount',f'type=bind,src={testnotes},dst=/run/secrets/notes_key,readonly','-e','APP_ORIGIN=https://web:8443','-e','NODE_ENV=production','-e','DB_NAME='+dbname,'-e','TRUST_PROXY='+testsubnet,'-e','MAINTENANCE_WORKER=off','-e','PUSH_WORKER=off']
        return start(args+[image])
    def ready(id,path='/readyz'):
        for _ in range(90):
            r=subprocess.run(D+['exec',id,'node','-e',"fetch('http://127.0.0.1:3000"+path+"').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            if r.returncode==0:return
            time.sleep(1)
        raise RuntimeError('Isolated API readiness failed (application code unchanged)')
    common=['--rm','--network',testnet,'--mount',f'type=bind,src={MVP},dst=/checks,readonly']
    wrapper=['--mount',f'type=bind,src={testpass},dst=/run/secrets/db_password,readonly','--mount',f'type=bind,src={testnotes},dst=/run/secrets/notes_key,readonly','-e','APP_ORIGIN=https://web:8443','-e','MAINTENANCE_WORKER=off','-e','PUSH_WORKER=off']
    try:
        stage('isolated-database')
        pg=start(['--network',testnet,'--network-alias','db','--tmpfs','/var/lib/postgresql/data','-e','POSTGRES_USER=qorbaa_pilot','-e','POSTGRES_PASSWORD=disposable-mvp-test','-e','POSTGRES_DB=qorbaa_pilot','postgres:16-bookworm'])
        # The image's initialization server listens only on a Unix socket and shuts down before the final server starts.
        for _ in range(60):
            if subprocess.run(D+['exec',pg,'pg_isready','-h','127.0.0.1','-U','qorbaa_pilot','-d','qorbaa_pilot','-t','1'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0:break
            time.sleep(1)
        else:raise RuntimeError('Isolated PostgreSQL did not become ready over TCP')
        with backup.open('rb') as stream:
            # This disposable clone tests migrations and runtime compatibility, not operational grants.
            # Do not import production-only GRANT/REVOKE entries; still fail on every other restore error.
            log_run('isolated-restore',D+['exec','-i',pg,'pg_restore','-U','qorbaa_pilot','-d','qorbaa_pilot','--no-privileges','--exit-on-error'],stdin=stream)
        log_run('restore-migrate-to-016',D+['run']+common+wrapper+[images['api'],'dist/db/migrate-cli.js'])
        assert out(D+['exec',pg,'psql','-U','qorbaa_pilot','-d','qorbaa_pilot','-Atc','select count(*) from schema_migration'])==str(EXPECTED_MIGRATIONS)
        for name in ['qorbaa_ci_test','qorbaa_browser_test']:run(D+['exec',pg,'createdb','-U','qorbaa_pilot',name])
        log_run('all-workspace-tests',D+['run']+common+['--entrypoint','node',images['check'],'/checks/check-all.cjs'])
        log_run('founding-100000',D+['run']+common+['--entrypoint','node',images['check'],'/checks/founding-check.cjs'])
        # Prove the pinned previous image (never a candidate) still starts against the upgraded additive schema.
        def remove(c):
            run(D+['rm','-f',c],stdout=subprocess.DEVNULL)
            if c in containers:containers.remove(c)
        compatibility_check(previous,lambda image:testapi(image,testnet+'-old',old=True),ready,remove)
        log_run('browser-migrate',D+['run']+common+wrapper+['-e','DB_NAME=qorbaa_browser_test',images['api'],'dist/db/migrate-cli.js'])
        stage('browser-api')
        browserapi=testapi(images['api'],testnet+'-api',dbname='qorbaa_browser_test')
        ready(browserapi)
        seed=out(D+['run']+common+wrapper+['-e','DB_NAME=qorbaa_browser_test','-e','WEB_ORIGIN=https://web:8443',images['api'],'dist/dev/seed-demo.js'])
        token=re.search(r'/i/([A-Za-z0-9_-]{43})',seed);assert token,'Synthetic browser invitation not generated'
        write(teststate/'invite.json',json.dumps({'token':token[1]}),0o644)
        webcfg=RUN/'browser.Caddyfile';write(webcfg,(MVP/'Caddyfile').read_text().replace('https://localhost:8443','https://web:8443'),0o644)
        web=start(['--network',testnet,'--network-alias','web','--mount',f'type=bind,src={webcfg},dst=/etc/caddy/Caddyfile,readonly',images['web']])
        log_run('real-browser',D+['run']+common+['--mount',f'type=bind,src={teststate},dst=/state,readonly','--entrypoint','node',images['browser'],'/checks/browser.mjs'])
    finally:
        for id in reversed(containers):subprocess.run(D+['rm','-f',id],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        subprocess.run(D+['network','rm',testnet],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    print('PASS: verified backup restore, migrations 16, full tests, browser/GEDCOM, 100k founding import, and old-image rollback readiness.',flush=True)
    if check_only:return
    subnet=json.loads(out(D+['network','inspect','qorbaa-pilot_backend']))[0]['IPAM']['Config'][0]['Subnet']
    extracttree_image=build_extracttree(target,RUN.name)
    newcompose=compose(images['api'],images['web'],subnet,analytics_env,extracttree_image=extracttree_image)
    newfile=RUN/'compose.new.json';write(newfile,newcompose)
    run(D+['compose','-p','qorbaa-pilot','-f',newfile,'config','-q'])
    state['phase']='switching';write(STATE/'current.json',json.dumps(state))
    try:
        # Stop only this API during schema changes. The old database and volume remain.
        run(P+['stop','api'])
        shutil.copyfile(newfile,KIT/'compose.yaml')
        log_run('live-migrations',P+['run','--rm','--no-deps','api','dist/db/migrate-cli.js'])
        stage('switch')
        run(P+['up','-d','--no-build','--no-deps','--pull','never','--wait','--wait-timeout','180','api','web'])
        verify_running(state['candidate_images'])
        # Install only the reviewed domain block; preserve IP/www/other host services.
        run(['caddy','validate','--config',candidate,'--adapter','caddyfile'])
        shutil.copyfile(candidate,HOST);HOST.chmod(0o644)
        run(['systemctl','reload','caddy'])
        stage('smoke')
        for attempt in range(30):
            try:
                smoke()
                if family_probe:family_smoke(family_probe)
                break
            except (AssertionError,OSError,ValueError):
                if attempt==29:raise
                time.sleep(2)
        if extracttree_image and subprocess.run(P+['up','-d','--no-build','--no-deps','--pull','never','extracttree']).returncode:
            print('WARNING: extracttree did not start; Qorbaa is live and unaffected',flush=True)
        state.update(phase='complete',deployed_commit=target,completed_at=datetime.datetime.now(datetime.timezone.utc).isoformat())
        write(STATE/'current.json',json.dumps(state,indent=2))
        report={'commit':target,'migrations':EXPECTED_MIGRATIONS,'basic_auth':False,'passed':['ARM64 builds','all workspace tests','backup restore','migration to 016','real Chromium core journeys','synthetic GEDCOM preview/commit/rollback','100000-person founding trial/commit/rollback','old-image start on schema 16','public/direct readiness','anonymous API privacy'], 'pending':['real phone/WhatsApp/Safari device checks','Google OAuth unless configured','mail delivery: adapter/provider not configured','Web Push unless configured'], 'notes':'No application code changes; synthetic automated data only.'}
        write(RUN/'report.json',json.dumps(report,indent=2))
        write(MVP/'LAST-REPORT.json',json.dumps(report,indent=2),0o644)
        print('MVP V3 READY: '+ORIGIN+' — commit '+target+' — migrations '+str(EXPECTED_MIGRATIONS)+' — no Basic Authentication. Report: '+str(RUN/'report.json'),flush=True)
    except Exception as error:
        # Keep the triggering gate failure even if rollback itself fails.
        write(RUN/'switch-failure.json',json.dumps({'stage':CURRENT_STAGE,'exception':type(error).__name__,'assertion':str(error) if isinstance(error,AssertionError) else None}))
        rollback(state);raise
    # A maintenance failure after a healthy deployment is a warning, never a reason to roll it back.
    stage('storage-after-deploy')
    try:storage_maintenance(keep=list(images.values()))
    except Exception as error:
        write(RUN/'storage-warning.json',json.dumps({'status':'maintenance_failed','exception':type(error).__name__}))
        print('WARNING: storage maintenance incomplete; review protected storage-warning.json',flush=True)
if __name__=='__main__':
    if os.geteuid()!=0:sys.exit('Run with sudo from the Ubuntu terminal.')
    os.umask(0o077);STATE.mkdir(parents=True,mode=0o700,exist_ok=True)
    mode=sys.argv[1] if len(sys.argv)>1 else 'upgrade'
    RUN=STATE/(datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')+'-'+secrets.token_hex(2));RUN.mkdir(mode=0o700)
    with (STATE/'lock').open('w') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        try:
            if mode=='rollback':rollback()
            elif mode=='review-rollback':stage('review-rollback');review_rollback(sys.argv[2:])
            elif mode in ['upgrade','prepare']:upgrade(mode=='prepare')
            else:raise RuntimeError('Unknown mode')
        except Exception as error:
            if mode=='review-rollback':
                # A review never touches the deployment reports.
                print('REVIEW STOPPED: '+(str(error) if isinstance(error,(AssertionError,RuntimeError)) else type(error).__name__),file=sys.stderr);sys.exit(1)
            failure='# Upgrade incomplete\n\nNo application code modified.\nStage: '+CURRENT_STAGE+'\nException: '+type(error).__name__+'\nProtected evidence directory: '+str(RUN)+'\nReview the named test/build log locally and redact any credentials/tokens before sharing. No production data is included in this summary.\n'
            write(RUN/'PROGRAMMER-REPORT.md',failure)
            write(MVP/'PROGRAMMER-REPORT.md',failure,0o644)
            write(MVP/'LAST-REPORT.json',json.dumps({'status':'failed','stage':CURRENT_STAGE,'exception':type(error).__name__,'evidence':str(RUN),'application_code_modified':False}),0o644)
            print('UPGRADE STOPPED: '+(str(error) if isinstance(error,(AssertionError,RuntimeError)) else type(error).__name__)+'. Protected evidence: '+str(RUN),file=sys.stderr)
            sys.exit(1)
