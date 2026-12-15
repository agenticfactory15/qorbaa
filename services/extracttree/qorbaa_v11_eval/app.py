from fresh import extract,render,BASE,cv
from flask import Flask,request,send_file,abort,jsonify
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from threading import Lock
import os,json,secrets,re,webbrowser,logging
app=Flask(__name__)
app.config.update(MAX_CONTENT_LENGTH=100*1024**2,TRUSTED_HOSTS=['127.0.0.1','localhost'])
projects=BASE/'projects'
projects.mkdir(exist_ok=True)
worker=ThreadPoolExecutor(1)
lock=Lock()
def write(path,obj):
    tmp=path.with_suffix('.tmp')
    tmp.write_text(json.dumps(obj,ensure_ascii=False),'utf8')
    tmp.replace(path)
def load(p):return json.loads(p.read_text('utf8'))
def folder(key):
    if not re.fullmatch('[a-z0-9]{1,40}',key) or not (projects/key).is_dir():abort(404)
    return projects/key
@app.before_request
def protect():
    if request.method!='GET' and (request.headers.get('Sec-Fetch-Site')=='cross-site' or request.headers.get('Origin',request.host_url.rstrip('/'))!=request.host_url.rstrip('/')):abort(403)
@app.get('/')
def index():return send_file(BASE/'index.html')
@app.get('/jobs')
def jobs():return jsonify([p.name for p in projects.iterdir() if p.is_dir() and (p/'status.json').exists()])
def process(p,page,mode,orient):
    try:
        im=render(p/'input',page)
        if not cv.imwrite(str(p/'page.png'),im):raise IOError()
        t=extract(im,mode,orient,p/'clean.png')
        from audit_shapes import scan
        t['suspects']=scan(im,t['rows'])
        from hybrid import improve
        t=improve(im,t,p/'input',page,orient)
        write(p/'tree.json',t)
        write(p/'status.json',{'state':'ready'})
    except Exception:
        logging.exception('extraction')
        write(p/'status.json',{'state':'failed'})
@app.post('/jobs')
def upload():
    f=request.files['file']
    page=request.form.get('page',1,type=int)
    if page<1:abort(400)
    p=projects/secrets.token_hex(6);p.mkdir()
    f.save(p/'input')
    write(p/'status.json',{'state':'running'})
    worker.submit(process,p,page-1,request.form.get('mode','auto'),request.form.get('direction','auto'))
    return jsonify(p.name)
@app.get('/jobs/<key>')
def get(key):
    p=folder(key);status=load(p/'status.json')
    if status['state']=='ready':status.update(load(p/'tree.json'))
    return jsonify(status)
@app.get('/jobs/<key>/clean')
def clean(key):return send_file(folder(key)/'clean.png')
@app.get('/jobs/<key>/page')
def page(key):return send_file(folder(key)/'page.png')
@app.post('/jobs/<key>/edit')
def edit(key):
    p=folder(key);v=request.get_json()
    with lock:
        tree=load(p/'tree.json')
        if v.get('rev')!=tree.get('rev',0):abort(409)
        rows=tree['rows'];i=v['id'];j=v['parent']
        if type(i)!=int or not 0<=i<len(rows) or (j!=None and (type(j)!=int or not 0<=j<len(rows))):abort(400)
        name=' '.join(str(v['name']).split())
        if not name or len(name)>120 or any(x in name for x in '@/'):abort(400)
        a=j
        while a!=None:
            if a==i:abort(400)
            a=rows[a]['parent']
        row=rows[i]
        if row['parent']!=j:row['path']=[]
        row.update(name=name,parent=j,approved=True)
        if v.get('root') and j==None:tree['root']=i
        if not row['path']:row.pop('branch11',None)
        from decisions import priority
        priority(tree)
        tree['rev']=v['rev']+1
        write(p/'tree.json',tree)
    return jsonify(tree)
@app.get('/jobs/<key>/ged')
def export(key):
    tree=load(folder(key)/'tree.json');rows=tree['rows']
    keep=set()
    for row in rows:
        j=row['id'];chain=[]
        while j!=None and rows[j].get('approved'):
            chain.append(j);j=rows[j]['parent']
        if chain and chain[-1]==tree['root']:keep.update(chain)
    if not keep:return 'Approve the root and a complete lineage first.',409
    families={}
    for j in sorted(keep):
        father=rows[j]['parent']
        if father in keep:families.setdefault(father,[]).append(j)
    out=['0 HEAD','1 SOUR QorbaaFresh','1 GEDC','2 VERS 5.5.1','2 FORM LINEAGE-LINKED','1 CHAR UTF-8']
    for j in sorted(keep):
        out.extend([f'0 @I{j+1}@ INDI','1 NAME '+rows[j]['name']])
        if j in families:out.append(f'1 FAMS @F{j+1}@')
        if rows[j]['parent'] in keep:out.append(f"1 FAMC @F{rows[j]['parent']+1}@")
    for j,kids in families.items():
        out.extend([f'0 @F{j+1}@ FAM',f'1 HUSB @I{j+1}@']+[f'1 CHIL @I{x+1}@' for x in kids])
    return '\n'.join(out+['0 TRLR','']),200,{'Content-Disposition':'attachment; filename=approved.ged','Content-Type':'text/plain; charset=utf-8'}
if __name__=='__main__':
    from werkzeug.serving import make_server
    with make_server('127.0.0.1',int(os.getenv('PORT',0)),app,threaded=True) as http:
        url=f'http://127.0.0.1:{http.server_port}/';print(url,flush=True)
        if not os.getenv('NO_BROWSER'):webbrowser.open(url)
        http.serve_forever()


