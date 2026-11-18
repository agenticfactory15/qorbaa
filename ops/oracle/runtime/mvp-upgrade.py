#!/usr/bin/env python3
"""Oracle MVP upgrade. Infrastructure only; never edit application source."""
import base64, datetime, hashlib, http.client, importlib.util, json, os, pathlib, pwd, re, secrets, shutil, socket, ssl, subprocess, sys, time, fcntl
ROOT=pathlib.Path('/opt/qurba');KIT=pathlib.Path(os.environ.get('QORBAA_DEPLOY_KIT',str(ROOT/'deploy-kit')));MVP=KIT/'mvp';SOURCE=ROOT/'source';STATE=ROOT/'.deploy/mvp-upgrade';HOST=pathlib.Path('/etc/caddy/Caddyfile');ORIGIN='https://qorbaa.com'
CURRENT_STAGE='initialization'
EXPECTED_MIGRATIONS=16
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
    return original[:match.start()]+'qorbaa.com {\n'+old[begin:tlsend+1]+'\n'+route+'\n}\n'+original[end+1:]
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
 # Trust Cloudflare's client header ONLY on actual Cloudflare connections.
 request_header X-Qorbaa-Client-IP {http.request.remote.host}
 @cloudflare remote_ip '''+' '.join(ranges)+'''
 request_header @cloudflare X-Qorbaa-Client-IP {http.request.header.CF-Connecting-IP}
 request_body {
  max_size 51MB
 }
 reverse_proxy https://127.0.0.1:3443 {
  header_up Host localhost:8443
  header_up X-Forwarded-Host qorbaa.com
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
def health(host='qorbaa.com',path='/readyz',remote=False):
    conn=http.client.HTTPSConnection(host,443,context=ssl.create_default_context(),timeout=20)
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
OPTIONAL=lambda k:k.startswith(('GOOGLE_','VAPID_')) or k=='MAIL_TRANSPORT'
FORCED_ENV={'NODE_ENV','APP_ORIGIN','HOST','PORT','TRUST_PROXY','MAINTENANCE_WORKER','PUSH_WORKER'}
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

def compose(api_image,web_image,subnet,analytics_env=None,raw=None):
    # Keep all other services, existing project/network/volume names and port mapping.
    raw=raw if raw is not None else raw_config()
    data=json.loads(out(P+['config','--format','json']))
    for s,image in [('api',api_image),('web',web_image)]:data['services'][s]['image']=image;data['services'][s].pop('build',None)
    api=data['services']['api'];api.setdefault('environment',{}).update({'NODE_ENV':'production','APP_ORIGIN':ORIGIN,'HOST':'0.0.0.0','PORT':'3000','TRUST_PROXY':subnet,'MAINTENANCE_WORKER':'on','PUSH_WORKER':'on'})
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
    return json.dumps(data,indent=2)

def rollback(state=None):
    state=state or json.loads((STATE/'current.json').read_text())
    # Restore images/previous runtime config, but NEVER re-enable Basic Authentication.
    old=json.loads(pathlib.Path(state['old_compose']).read_text())
    for s in ['api','web']:old['services'][s].pop('build',None);old['services'][s]['image']=state['images'][s]
    for s in ['api','web']:old['services'][s].pop('healthcheck',None)
    if state.get('old_compose_raw'):
        raw=json.loads(pathlib.Path(state['old_compose_raw']).read_text())
        for s,svc in old['services'].items():restore_env_files(svc,raw['services'].get(s,{}))
    rollback_file=RUN/'rollback-compose.json';write(rollback_file,json.dumps(old))
    shutil.copyfile(rollback_file,KIT/'compose.yaml')
    # The private proxy can retain its health/ready routes; old API still has healthz.
    run(P+['up','-d','--no-build','--no-deps','api','web'])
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
    imageids={c['Config']['Labels']['com.docker.compose.service']:c['Image'] for c in inspect(list(ids.values()))}
    oldcompose=RUN/'old-compose.json';write(oldcompose,out(P+['config','--format','json']))
    oldraw=RUN/'old-compose.raw.json';write(oldraw,json.dumps(raw_config()))
    oldcaddy=RUN/'old.Caddyfile';write(oldcaddy,HOST.read_text())
    old_commit=inspect([ids['api']])[0]['Config'].get('Labels',{}).get('org.opencontainers.image.revision',old_commit)
    state={'target':target,'previous_commit':old_commit,'images':imageids,'old_compose':str(oldcompose),'old_compose_raw':str(oldraw),'old_caddy':str(oldcaddy),'run':str(RUN),'phase':'preparing'}
    write(RUN/'state.json',json.dumps(state,indent=2))
    # Candidate host change touches only qorbaa.com; other virtual hosts are preserved.
    candidate=RUN/'candidate.Caddyfile';write(candidate,host_config(HOST.read_text(),route_text()))
    run(['caddy','adapt','--config',candidate,'--adapter','caddyfile'],stdout=subprocess.DEVNULL)
    backup=RUN/'before-upgrade.dump'
    with backup.open('wb') as stream:run(P+['exec','-T','db','pg_dump','-U','qorbaa_pilot','-d','qorbaa_pilot','-Fc'],stdout=stream)
    with backup.open('rb') as stream:run(P+['exec','-T','db','pg_restore','--list'],stdin=stream,stdout=subprocess.DEVNULL)
    tag=target[:12];images={x:'qorbaa-mvp-'+x+':'+tag for x in ['check','api','web','browser']}
    analytics=['--build-arg','WEB_ANALYTICS='+web_analytics]+(['--secret','id=posthog_web,src='+str(web_secret)] if web_secret else [])
    try:
        for stage in ['check','api','web','browser']:
            log_run('build-'+stage,D+['build','--platform','linux/arm64','--build-arg','REVISION='+target]+analytics+['-f',MVP/'Dockerfile','--target',stage,'-t',images[stage],SOURCE],env={**os.environ,'DOCKER_BUILDKIT':'1'})
    finally:
        if web_secret:web_secret.unlink(missing_ok=True)
    testnet='qorbaa-mvp-check-'+secrets.token_hex(4);containers=[]
    teststate=RUN/'browser-state';teststate.mkdir();teststate.chmod(0o755)
    testpass=RUN/'test-password';write(testpass,'disposable-mvp-test\n',0o644)
    testnotes=RUN/'test-notes';write(testnotes,base64.b64encode(bytes([1])*32).decode()+'\n',0o644)
    run(D+['network','create','--internal',testnet],stdout=subprocess.DEVNULL)
    def start(args):
        value=out(D+['run','-d']+args);containers.append(value);return value
    def testapi(image,name,dbname='qorbaa_pilot',old=False):
        args=['--name',name,'--network',testnet,'--network-alias','api','--mount',f'type=bind,src={testpass},dst=/run/secrets/db_password,readonly']
        args+=['--mount',f'type=bind,src={testnotes},dst=/run/secrets/notes_key,readonly','-e','APP_ORIGIN=https://web:8443','-e','NODE_ENV=production','-e','DB_NAME='+dbname,'-e','MAINTENANCE_WORKER=off','-e','PUSH_WORKER=off']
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
        pg=start(['--network',testnet,'--network-alias','db','--tmpfs','/var/lib/postgresql/data','-e','POSTGRES_USER=qorbaa_pilot','-e','POSTGRES_PASSWORD=disposable-mvp-test','-e','POSTGRES_DB=qorbaa_pilot','postgres:16-bookworm'])
        for _ in range(60):
            if subprocess.run(D+['exec',pg,'pg_isready','-U','qorbaa_pilot'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0:break
            time.sleep(1)
        else:raise RuntimeError('Isolated PostgreSQL failed')
        with backup.open('rb') as stream:run(D+['exec','-i',pg,'pg_restore','-U','qorbaa_pilot','-d','qorbaa_pilot','--exit-on-error'],stdin=stream)
        log_run('restore-migrate-to-016',D+['run']+common+wrapper+[images['api'],'dist/db/migrate-cli.js'])
        assert out(D+['exec',pg,'psql','-U','qorbaa_pilot','-d','qorbaa_pilot','-Atc','select count(*) from schema_migration'])==str(EXPECTED_MIGRATIONS)
        for name in ['qorbaa_ci_test','qorbaa_browser_test']:run(D+['exec',pg,'createdb','-U','qorbaa_pilot',name])
        log_run('all-workspace-tests',D+['run']+common+['--entrypoint','node',images['check'],'/checks/check-all.cjs'])
        log_run('founding-100000',D+['run']+common+['--entrypoint','node',images['check'],'/checks/founding-check.cjs'])
        # Prove previous image still starts against the upgraded additive schema.
        old=testapi(imageids['api'],testnet+'-old',old=True);ready(old,'/healthz');run(D+['rm','-f',old],stdout=subprocess.DEVNULL);containers.remove(old)
        log_run('browser-migrate',D+['run']+common+wrapper+['-e','DB_NAME=qorbaa_browser_test',images['api'],'dist/db/migrate-cli.js'])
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
    newcompose=compose(images['api'],images['web'],subnet,analytics_env)
    newfile=RUN/'compose.new.json';write(newfile,newcompose)
    run(D+['compose','-p','qorbaa-pilot','-f',newfile,'config','-q'])
    state['phase']='switching';write(STATE/'current.json',json.dumps(state))
    try:
        # Stop only this API during schema changes. The old database and volume remain.
        run(P+['stop','api'])
        shutil.copyfile(newfile,KIT/'compose.yaml')
        log_run('live-migrations',P+['run','--rm','--no-deps','api','dist/db/migrate-cli.js'])
        run(P+['up','-d','--no-build','--no-deps','--wait','--wait-timeout','180','api','web'])
        # Install only the reviewed domain block; preserve IP/www/other host services.
        run(['caddy','validate','--config',candidate,'--adapter','caddyfile'])
        shutil.copyfile(candidate,HOST);HOST.chmod(0o644)
        run(['systemctl','reload','caddy'])
        for attempt in range(30):
            try:smoke();break
            except (AssertionError,OSError,ValueError):
                if attempt==29:raise
                time.sleep(2)
        state.update(phase='complete',deployed_commit=target,completed_at=datetime.datetime.now(datetime.timezone.utc).isoformat())
        write(STATE/'current.json',json.dumps(state,indent=2))
        report={'commit':target,'migrations':EXPECTED_MIGRATIONS,'basic_auth':False,'passed':['ARM64 builds','all workspace tests','backup restore','migration to 016','real Chromium core journeys','synthetic GEDCOM preview/commit/rollback','100000-person founding trial/commit/rollback','old-image start on schema 16','public/direct readiness','anonymous API privacy'], 'pending':['real phone/WhatsApp/Safari device checks','Google OAuth unless configured','mail delivery: adapter/provider not configured','Web Push unless configured'], 'notes':'No application code changes; synthetic automated data only.'}
        write(RUN/'report.json',json.dumps(report,indent=2))
        write(MVP/'LAST-REPORT.json',json.dumps(report,indent=2),0o644)
        print('MVP V3 READY: '+ORIGIN+' — commit '+target+' — migrations '+str(EXPECTED_MIGRATIONS)+' — no Basic Authentication. Report: '+str(RUN/'report.json'),flush=True)
    except Exception:
        rollback(state);raise
if __name__=='__main__':
    if os.geteuid()!=0:sys.exit('Run with sudo from the Ubuntu terminal.')
    os.umask(0o077);STATE.mkdir(parents=True,mode=0o700,exist_ok=True)
    mode=sys.argv[1] if len(sys.argv)>1 else 'upgrade'
    RUN=STATE/(datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')+'-'+secrets.token_hex(2));RUN.mkdir(mode=0o700)
    with (STATE/'lock').open('w') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        try:
            if mode=='rollback':rollback()
            elif mode in ['upgrade','prepare']:upgrade(mode=='prepare')
            else:raise RuntimeError('Unknown mode')
        except Exception as error:
            failure='# Upgrade incomplete\n\nNo application code modified.\nStage: '+CURRENT_STAGE+'\nException: '+type(error).__name__+'\nProtected evidence directory: '+str(RUN)+'\nReview the named test/build log locally and redact any credentials/tokens before sharing. No production data is included in this summary.\n'
            write(RUN/'PROGRAMMER-REPORT.md',failure)
            write(MVP/'PROGRAMMER-REPORT.md',failure,0o644)
            write(MVP/'LAST-REPORT.json',json.dumps({'status':'failed','stage':CURRENT_STAGE,'exception':type(error).__name__,'evidence':str(RUN),'application_code_modified':False}),0o644)
            print('UPGRADE STOPPED: '+(str(error) if isinstance(error,(AssertionError,RuntimeError)) else type(error).__name__)+'. Protected evidence: '+str(RUN),file=sys.stderr)
            sys.exit(1)
