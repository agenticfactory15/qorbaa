"""Adaptive segmentation of repeated coloured labels and geodesic branch paths."""
import cv2 as cv, numpy as np, json, math, sys
from pathlib import Path
from collections import Counter
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra

def components(mask):
    return cv.findContours(mask.astype('uint8'),cv.RETR_EXTERNAL,cv.CHAIN_APPROX_SIMPLE)[0]

from PIL import Image,ImageOps
import pypdfium2 as pdf
def render(src,number=0):
    if Path(src).read_bytes()[:5]==b'%PDF-':
        with pdf.PdfDocument(str(src)) as doc:
            p=doc[number]
            from itertools import islice
            objects=list(islice(p.get_objects(),2))
            scale=min(3.5,8600/max(p.get_size()))
            if len(objects)==1 and objects[0].type==3:
                scale=min(8600/max(p.get_size()),objects[0].get_px_size()[0]/p.get_width())
            img=p.render(scale=scale).to_pil().convert('RGB')
    else:
        with Image.open(src) as im:
            im.seek(number)
            img=ImageOps.exif_transpose(im).convert('RGB')
            img.thumbnail((8600,8600))
    return cv.cvtColor(np.asarray(img),cv.COLOR_RGB2BGR)

def center(row):
    a,b,c,d=row['bbox'];return ((a+c)//2,(b+d)//2)

def detect(img):
    H,W=img.shape[:2]
    hsv=cv.cvtColor(img,cv.COLOR_BGR2HSV)
    h,s,v=cv.split(hsv)
    green=cv.inRange(hsv,(36,76,40),(94,255,255))
    cc=components(green)
    sizes=[math.sqrt(cv.contourArea(c)) for c in cc if 60<cv.contourArea(c)<.012*W*H]
    unit=0
    if len(sizes)>=6:
        mode,count=Counter(round(math.log(a)*4) for a in sizes).most_common(1)[0]
        unit=float(np.median([a for a in sizes if round(math.log(a)*4)==mode]))
    if unit<9:return [],None,0
    rows=[]
    wood=(((h<23)|(h>163)|(s<62))&(v<146)).astype('uint8')
    wood[(img[:,:,2]>img[:,:,1]*1.45)&(v<170)]=1
    def close(mask,ratio):
        k=max(1,round(unit*ratio))|1
        return cv.morphologyEx(mask.astype('uint8'),cv.MORPH_CLOSE,cv.getStructuringElement(cv.MORPH_ELLIPSE,(k,k)))
    def add(c,kind):
        hull=cv.convexHull(c)
        x,y,w,t=cv.boundingRect(hull)
        rows.append(dict(bbox=[x,y,x+w,y+t],kind=kind,contour=hull))
    for c in components(green):
        area=cv.contourArea(c)
        if .46*unit**2<area<1.68*unit**2:add(c,'leaf')
    sunny=((h>13)&(h<36)&(s>94)&(v>154))
    terra=((h<=13)&(s>66)&(v>=158)&(v<244))
    mint=(h>=36)&(h<105)&(s>28)&(s<=85)&(v>118)
    for mask in (sunny,terra,mint):
        for c in cv.findContours(close(mask,.08),cv.RETR_LIST,cv.CHAIN_APPROX_SIMPLE)[0]:
            x,y,w,t=cv.boundingRect(c)
            if not (.46*unit<w<6.8*unit and .42*unit<t<6.8*unit and max(w/t,t/w)<2.35):continue
            if cv.contourArea(c)<.43*w*t:continue
            if w*t>3.7*unit**2 and abs(x+w/2-W/2)>.32*W:continue
            add(c,'badge' if w*t>2.25*unit**2 else 'round')
    pale=((v>151)&(s<125))|sunny
    for c in cv.findContours(close(pale,.085),cv.RETR_LIST,cv.CHAIN_APPROX_SIMPLE)[0]:
        x,y,w,t=cv.boundingRect(c)
        if not (1.25*unit<w<6*unit and .49*unit<t<2.1*unit and 1.35<w/t<5.6 and cv.contourArea(c)>.48*w*t):continue
        m=round(.22*unit)
        if wood[max(0,y-m):y+t+m,max(0,x-m):x+w+m].mean()>.115:add(c,'plaque')
    # Look for large dark gold or blue plaques on the central trunk.
    for c in cv.findContours(cv.inRange(hsv,(9,80,110),(39,255,255)),cv.RETR_LIST,cv.CHAIN_APPROX_SIMPLE)[0]:
        x,y,w,t=cv.boundingRect(c)
        if abs(x+w/2-W/2)<.095*W and 2.6*unit<w<9*unit and .69<w/t<1.45 and cv.contourArea(c)>.66*w*t:add(c,'badge')
    for c in components(cv.inRange(hsv,(97,32,142),(124,210,255))):
        x,y,w,t=cv.boundingRect(c)
        if abs(x+w/2-W/2)<.07*W and 2.5*unit<w<6*unit and 2<w/t<5:add(c,'annotation')
    for c in components(cv.inRange(hsv,(29,100,95),(47,255,255))):
        x,y,w,t=cv.boundingRect(c)
        if .78*unit<w<2.3*unit and .78*unit<t<2.3*unit and cv.contourArea(c)>.59*w*t:add(c,'round')
    # Recover separate lines of light calligraphy inside broad dark trunks.
    centerstrip=np.zeros_like(wood)
    centerstrip[:,int(W*.405):int(W*.595)]=1
    ink=(((s>43)&(v>185)&(h>=23)&(h<40))& (centerstrip>0)).astype(np.uint8)
    # Segment inscription lines by valleys in their horizontal ink projection.
    for tag in list(rows):
        a,b,c,d=tag['bbox']
        if c-a<5*unit or abs((a+c)/2-W/2)>.045*W or d-b<4*unit:continue
        top=max(0,b-round(11*unit))
        yscore=ink[top:b,a:c].sum(1)
        active=np.flatnonzero(yscore>unit*.205)
        if not len(active):continue
        for band in np.split(active,np.flatnonzero(np.diff(active)>unit*.255)+1):
            y=top+int(band.min());end=top+int(band.max())+1
            if end>b-.75*unit or not .65*unit<end-y<3.7*unit or wood[y:end,a:c].mean()<.45:continue
            x=np.flatnonzero(ink[y:end,a:c].sum(0)>2)
            if len(x)<unit*2:continue
            x1,x2=int(x.min()+a),int(x.max()+a)
            pad=int(.13*unit)
            add(np.array([[[x1-pad,y-pad],[x2+pad,y-pad],[x2+pad,end+pad],[x1-pad,end+pad]]],np.int32).reshape(-1,1,2),'script')
    out=[];cells={};large=[]
    for p in sorted(rows,key=lambda p:-cv.contourArea(p['contour'])):
        x,y=center(p); i,j=int(x/unit),int(y/unit)
        if any(a<x<c and b<y<d for a,b,c,d in large):continue
        if p['kind']=='plaque':
            a,b,c,d=p['bbox']
            if np.median(s[b:d,a:c])<60:continue
        if any((x-a)**2+(y-b)**2<(.56*unit)**2 for k in range(i-1,i+2) for l in range(j-1,j+2) for a,b in cells.get((k,l),[])):continue
        if cv.contourArea(p["contour"])>unit**2*2:large.append(p["bbox"])
        cells.setdefault((i,j),[]).append((x,y));out.append(p)
    return out,wood,unit


import re, unicodedata
cv.setNumThreads(4)
from functools import lru_cache
BASE=Path(__file__).resolve().parent
@lru_cache
def model():

    s=cv.dnn.readNetFromONNX(str(BASE/'arabic_PP-OCRv5_mobile_rec.onnx'))
    abc=['']+(BASE/'arabic_PP-OCRv5_mobile_rec_dict.txt').read_text('utf8').splitlines()+[' ']
    return s,abc

def patches(im,p):
    a,b,c,d=p['bbox'];tile=im[b:d,a:c];h,w=tile.shape[:2]
    inside=cv.fillConvexPoly(np.zeros((h,w),np.uint8),p['contour']-(a,b),1)
    k=max(1,round(min(h,w)*.055))
    inside=cv.erode(inside,np.ones((2*k+1,2*k+1),np.uint8),borderType=cv.BORDER_CONSTANT,borderValue=0)
    val=tile.max(axis=2).astype('float32')
    low=tile.min(axis=2).astype('float32')
    bg=np.median(val[inside>0]) if inside.any() else 180
    light=(low>174)|((tile[:,:,2]>178)&(tile[:,:,1]>150))
    white=p['kind']=='leaf' and np.mean(light[inside>0])>.055 and np.median(tile[:,:,2][inside>0])<148
    dark_text=False
    (_,_),(rw,rh),_=cv.minAreaRect(p['contour']);disc=min(rw,rh)>.77*max(rw,rh)
    if p.get('paint'):
        if p['kind']!='line':
            # Morphological white top-hat + saturation-drop removes 3D glossy leaf highlight on painted leaves!
            up_t=cv.resize(tile,None,fx=2.0,fy=2.0,interpolation=cv.INTER_CUBIC) if max(h,w)<120 else tile
            lab_t=cv.cvtColor(up_t,cv.COLOR_BGR2LAB)[:,:,0].astype('float32')
            sat_t=cv.cvtColor(up_t,cv.COLOR_BGR2HSV)[:,:,1].astype('float32')
            k_th=cv.getStructuringElement(cv.MORPH_ELLIPSE,(15,15))
            # Pale leaves and yellow discs carry dark lettering: use a black top-hat for them.
            dark_text=inside.any() and np.median(cv.cvtColor(tile,cv.COLOR_BGR2LAB)[:,:,0][inside>0])>135
            if dark_text:
                sc_th=np.clip(cv.morphologyEx(lab_t,cv.MORPH_CLOSE,k_th)-lab_t,0,255)
            else:
                dL=np.clip(lab_t-cv.morphologyEx(lab_t,cv.MORPH_OPEN,k_th),0,255)
                dS=np.clip(cv.morphologyEx(sat_t,cv.MORPH_CLOSE,k_th)-sat_t,0,255)
                sc_th=dL+.35*dS
            if up_t is not tile:sc_th=cv.resize(sc_th,(w,h),interpolation=cv.INTER_AREA)
            mx_th=float(np.percentile(sc_th[inside>0],99.5)) if inside.any() else 0.0
            ink=np.clip((sc_th-.22*mx_th)/max(.70*mx_th,10.0)*255.0,0,255) if mx_th>=14.0 else np.clip((.76*bg-val)*2.4,0,255) if dark_text else np.clip((low-135)*2.7,0,255)
        else:
            ink=np.clip((tile[:,:,1].astype(float)-139)*3,0,255)
    elif p['kind']=='script':
        ink=np.clip((tile[:,:,1].astype(float)-148)*3,0,255)
    elif white:
        ink=np.clip((tile[:,:,2].astype(float)-127)*2,0,255) if np.median(low[inside>0])<60 else np.clip((low-96)*2,0,255)
    else:ink=np.clip((.76*bg-val)*2.4,0,255)
    ink[inside==0]=0
    yy,xx=np.where(ink>95)
    if len(xx)<6:return []
    axis=np.linalg.eigh(np.cov(xx,yy))[1][:,-1]
    angle=(math.degrees(math.atan2(axis[1],axis[0]))+90)%180-90
    if p["kind"] in ("line","script","badge","plaque","box") or (p["kind"]=="leaf" and np.median(tile[:,:,2][inside>0])>105 and np.median(tile[:,:,0][inside>0])<95 and min(h,w)/max(h,w)>.72) or abs(angle)<8 or white and np.mean(low[inside>0]>175)>.04 or (not p.get("paint") and w>1.48*h) or (dark_text and disc):angle=0
    if (white or dark_text and disc and angle==0 or p['kind']=='badge' or p['kind']=='round' or p['kind']=='leaf' and angle==0 and np.median(tile[:,:,0][inside>0])<95) and (yy.max()-yy.min())>.48*h:
        top,bottom=yy.min(),yy.max()+1
        z=np.sum(ink>110,axis=1)
        gap=min(range(top+int(.32*(bottom-top)),top+int(.7*(bottom-top))+1),key=lambda i:z[i])
        if z[gap]<=max(1,.055*w) and min(z[top:gap].sum(),z[gap:bottom].sum())>.18*z.sum():
            pieces=[]
            for seg in [ink[top:gap],ink[gap:bottom]]:
                y,x=np.where(seg>105)
                tmp=seg[y.min():y.max()+1,x.min():x.max()+1]
                pieces.append(cv.resize(tmp,(round(tmp.shape[1]*48/tmp.shape[0]),48)))
            combined=np.hstack((pieces[1],np.zeros((48,9)),pieces[0]))
            return [cv.copyMakeBorder(255-combined.astype('uint8'),6,6,6,6,cv.BORDER_CONSTANT,value=255)]
    out=[]
    for theta in ([0] if angle==0 else [angle,angle+180]):
        L=math.ceil(math.hypot(w,h))
        M=cv.getRotationMatrix2D((w/2,h/2),theta,1);M[:,2]+=[(L-w)/2,(L-h)/2]
        mat=cv.warpAffine(ink.astype('uint8'),M,(L,L))
        y,x=np.where(mat>86)
        if not len(x):continue
        q=255-mat[y.min():y.max()+1,x.min():x.max()+1]
        pad=max(1,int(q.shape[0]*.13))
        out.append(cv.copyMakeBorder(q,pad,pad,pad,pad,cv.BORDER_CONSTANT,value=255))
        if p['kind'] in ('badge','script','box'):
            out.append(cv.resize(out[-1],None,fx=1.45,fy=1))
    return out

_PROGRESS_CB = None

def infer(items):
    if not items:
        return
    net,abc=model()
    # Sort by aspect-ratio width so short Arabic first names are batched together; cap width at 192px (Arabic names rarely exceed this)
    indexed=[(max(12,min(192,round(48*q.shape[1]/max(1,q.shape[0])))), p, q) for p,q in items]
    indexed.sort(key=lambda t: t[0])
    total_n = len(indexed)
    for i in range(0,total_n,32):
        batch=indexed[i:i+32]
        w_max=max(128, ((batch[-1][0] + 15) // 16) * 16)
        X=np.zeros((len(batch),3,48,w_max),np.float32)
        for j,(w,p,q) in enumerate(batch):
            X[j,:,:,:w]=cv.resize(q,(w,48),interpolation=cv.INTER_CUBIC)/127.5-1
        net.setInput(X);res=net.forward()
        for (_,p,q),z in zip(batch,res):
            ids=z.argmax(1); keep=(ids>0)&(ids!=np.r_[-1,ids[:-1]])
            txt=unicodedata.normalize('NFKC',''.join(abc[j] for j in ids[keep])).replace('ـ','').strip()[::-1]
            if txt.split()==['الله','عبد']:txt='عبدالله'
            txt=re.sub('[A-Za-z]','',txt)
            if len(re.findall('[ء-ي]',txt))<2:continue
            conf=float(z.max(1)[keep].mean())
            p.setdefault('votes',[]).append((round(conf,4),txt))
        if _PROGRESS_CB is not None:
            try:
                _PROGRESS_CB(min(i + 32, total_n), total_n)
            except Exception:
                pass
def read(im,rows):
    infer([(r,q) for r in rows for q in patches(im,r)])
    for r in rows:
        r['score'],r['name']=max(r.get('votes',[(0,'')]))


from multi import repeat_shapes,strokes

def isolate(im,rows,wood,u):
    """Separate ink-bearing shapes from the traversable branch network."""
    H,W=wood.shape
    fixed=sum(r['kind']=='leaf' for r in rows)>.83*len(rows)
    if rows[0]['kind'] in ('box','marker'):return im,wood
    b,g,r=cv.split(im)
    # Pick the colour model using thick, warm strokes, never text readings.
    warm=(r>g)&(g>=b)&(cv.subtract(r,g)>16)&(r<190)
    sample=cv.distanceTransform((wood & warm).astype('uint8'),cv.DIST_L2,3)
    brown=np.count_nonzero(sample>2)>H*W*.002
    sky=(cv.subtract(b,r)>16)&(b>150)&(b>=g)
    if brown and np.mean(sky)>.15 and not fixed:
        # Repeated bright oval badges with red/gold gradients in the trunk.
        hsv=cv.cvtColor(im,cv.COLOR_BGR2HSV)
        candidates=[]
        for q in components(cv.inRange(hsv,(0,185,177),(37,255,255))):
            x,y,w,h=cv.boundingRect(q)
            if 1.55*u<w<4*u and .8*u<h<2*u and 1.3<w/h<2.6 and cv.contourArea(q)>.61*w*h:
                candidates.append(q)
        if len(candidates)>=2:
            for q in candidates:
                x,y,w,h=cv.boundingRect(q)
                if not any(math.dist(center(p),(x+w/2,y+h/2))<.65*u for p in rows):
                    rows.append(dict(kind='badge',bbox=[x,y,x+w,y+h],contour=cv.convexHull(q)))
        wood[sky]=0
        # Reject cool shadow, blue background, vegetation and dark green ink.
        branch=((r>=g)&(r>=b)&(cv.subtract(r,g)>8)&(r<183)&(g<123)&(b<112))
        if fixed:branch|=(r<55)&(g<55)&(b<55)
        wood=((branch|((r>=g)&(r>=b)&(r<60)&(wood>0)))&~sky).astype('uint8')
    if brown and np.mean(sky)>.15 and not fixed and repeat_shapes(im,rows,u):
        return strokes(im,rows,u)
    # Keep coherent strokes and detected labels, suppress floating text and speckles.
    network=wood.copy()
    for p in rows:
        cv.fillConvexPoly(network,p['contour'],1)
    _,labels_cc,stats,_=cv.connectedComponentsWithStats(network)
    counts=Counter(int(labels_cc[y,x]) for x,y in map(center,rows))
    good=np.zeros(len(stats),np.uint8)
    for label,n in counts.items():
        if label and n>=2:good[label]=1
    keep=good[labels_cc]
    if brown and np.mean(sky)>.15 and not fixed:wood &= keep
    else:keep |= wood
    for p in rows:
        cv.fillConvexPoly(keep,p['contour'],1)
    cleaned=im.copy();cleaned[keep==0]=255
    return cleaned,wood



def trace(rows,wood,u,root=None,im=None,direction="auto"):
    H,W=wood.shape
    repeated=any(p.get('repeated') for p in rows)
    scale=min(1,32/u,3100/max(H,W)) if repeated else min(1,18/u,2350/max(H,W))
    m=(cv.resize(wood*255,None,fx=scale,fy=scale,interpolation=cv.INTER_AREA)>52).astype(np.uint8)
    ids=np.zeros(m.shape,np.int32)
    leaf=np.zeros_like(m)
    fixed=sum(r['kind']=='leaf' for r in rows)>.83*len(rows)
    for i,r in enumerate(rows):
        c=np.rint(r['contour']*scale).astype(np.int32)
        cv.fillConvexPoly(m,c,1)
        cv.fillConvexPoly(ids,c,i+1)
        if r['kind']=='leaf' and (not fixed or cv.contourArea(c)<.97*u*u*scale**2) and cv.contourArea(c)<u*u*scale**2*1.45:cv.fillConvexPoly(leaf,c,1)
        r.update(id=i,parent=None,path=[])
    # For painted trees with a vertical trunk-neck limb directly above horizontal trunk lines,
    # extend its horizontal span across the trunk width (clipped to wood mask) so side limbs don't bypass it.
    line_ids=[i for i,r in enumerate(rows) if r['kind']=='line']
    if line_ids:
        top_line=min(line_ids,key=lambda i:center(rows[i])[1])
        lx,ly=center(rows[top_line])
        neck_limbs=[i for i,r in enumerate(rows) if r['kind']=='limb' and abs(center(r)[0]-lx)<u*1.4 and center(r)[1]<ly and ly-center(r)[1]<u*3.6]
        if neck_limbs:
            nk=min(neck_limbs,key=lambda i:ly-center(rows[i])[1])
            mask_nk=(ids==nk+1).astype(np.uint8)
            rad=max(3,int(u*scale*.55))
            dil_nk=cv.dilate(mask_nk,np.ones((3,rad*2+1),np.uint8))
            ids[(dil_nk>0)&(m>0)&(ids==0)]=nk+1
    boxes_mode=rows[0]['kind'] in ('box','marker')
    palette=np.zeros(m.shape,np.float32)
    if not boxes_mode:
        # Learn dominant colours from thick continuous strokes beyond the labels.
        raw=cv.resize(im,(m.shape[1],m.shape[0]),interpolation=cv.INTER_AREA)
        labim=cv.cvtColor(raw,cv.COLOR_BGR2LAB)
        outside=(ids==0)&(m>0)
        width=cv.distanceTransform(outside.astype(np.uint8),cv.DIST_L2,3)
        seeds=labim[(width>=2)&(width<10)]
        if len(seeds)>40:
            from scipy.spatial import cKDTree
            bins,n=np.unique(seeds//14,axis=0,return_counts=True)
            order=n.argsort()[::-1];top=order[:min(20,1+np.searchsorted(n[order].cumsum(),n.sum()*.94))]
            colors=bins[top].astype(float)*14+7
            palette[outside]=np.minimum(4,cKDTree(colors).query(labim[outside])[0]/22)
            for p in rows[:1]:p['branchLab']=colors.astype(int).tolist()
        # Count distinct stem contacts around each label. A single attachment is terminal.
        for i,r in enumerate(rows):
            if r['kind']!='leaf':continue
            x,y,w,h=cv.boundingRect(np.rint(r['contour']*scale).astype(np.int32))
            cut=np.s_[max(0,y-5):y+h+5,max(0,x-5):x+w+5]
            region=(ids[cut]==i+1).astype(np.uint8)
            ring=(cv.dilate(region,np.ones((9,9),np.uint8))>0)&(cv.dilate(region,np.ones((3,3),np.uint8))==0)
            n,_,stats,_=cv.connectedComponentsWithStats((ring&outside[cut]&(palette[cut]<2)).astype(np.uint8))
            contacts=int(sum(stats[1:,4]>=4))
            r['contacts']=contacts
            r['terminal']=contacts==1
            if contacts==1:leaf[cut][region>0]=2
            elif fixed and contacts>=2:leaf[cut][region>0]=0
    # In mixed leaf/badge drawings leaves are endpoint-only. Dijkstra
    # expands from the trunk and cannot exit a leaf into a different stroke.
    if not fixed and any(p['kind']=='annotation' for p in rows):
        for p in rows:
            if p['kind']=='leaf':p['terminal']=True
    before=m.copy()
    m=cv.morphologyEx(m,cv.MORPH_CLOSE,cv.getStructuringElement(cv.MORPH_ELLIPSE,(3,3)))
    if not boxes_mode:m[(ids==0)&(cv.resize(((cv.subtract(im[:,:,0],im[:,:,2])>14)&(im[:,:,0]>155)).astype(np.uint8),(m.shape[1],m.shape[0]),interpolation=cv.INTER_NEAREST)>0)]=0
    if repeated:m=cv.morphologyEx(before,cv.MORPH_CLOSE,cv.getStructuringElement(cv.MORPH_ELLIPSE,(7,7)));m[(ids==0) & (cv.resize(((cv.subtract(im[:,:,0],im[:,:,2])>16)&(im[:,:,0]>150)).astype(np.uint8),(m.shape[1],m.shape[0]))>0)]=0
    palette[before==0]=5
    # Restrict to the largest connected region by number of labels.
    _,lab=cv.connectedComponents(m)
    pts=np.rint(np.array([center(r) for r in rows])*scale).astype(int)
    tags=lab[pts[:,1],pts[:,0]]
    group,n=Counter(tags.tolist()).most_common(1)[0]
    if not group or n<4:return None
    for idx,tag in enumerate(tags):
        if tag!=group:rows[idx]['stop']='component'
    valid=np.flatnonzero(tags==group)
    m=(lab==group).astype('uint8')
    if root is None:
        # Branch mass above each candidate, measured in multiple radial sectors.
        def support(i):
            x,y=pts[i];L=scale*u
            dx,dy=pts[valid,0]-x,y-pts[valid,1]
            above=(dy>0)&(dy<12*L)&(abs(dx)<dy+2*L)
            return int(above.sum())
        major=[int(i) for i in valid if rows[i]['kind']=='badge' and abs(center(rows[i])[0]-W/2)<W*.065 and cv.contourArea(rows[i]['contour'])>18*u*u]
        if major:root=max(major,key=lambda i:cv.contourArea(rows[i]['contour'])*(1+math.log1p(support(i))))
    if root is None:
        def rank(i):
            x,y=center(rows[i]);a,b,c,d=rows[i]['bbox']
            return .09*math.log1p(support(i))+y/H-1.4*abs(x/W-.5)+.13*min(2,math.log(max(.1,(c-a)*(d-b)/u**2)))
        root=int(max(valid,key=rank))
    if tags[root]!=group:return None
    thickness=cv.distanceTransform(m,cv.DIST_L2,3)
    Y,X=np.nonzero(m);count=len(X)
    grid=np.full(m.shape,-1,np.int32);grid[Y,X]=np.arange(count)
    src=[];dst=[];cost=[]
    for dy,dx in [(1,0),(0,1),(1,1),(1,-1)]:
        a=grid[:-dy or None,max(0,-dx):min(grid.shape[1],grid.shape[1]-dx)]
        b=grid[dy:,max(0,dx):grid.shape[1]+min(0,dx)]
        ok=(a>=0)&(b>=0)
        src.append(a[ok]);dst.append(b[ok])
        cost.append(np.full(ok.sum(),math.hypot(dx,dy),np.float32))
    A,B=np.concatenate(src),np.concatenate(dst)
    c=1+3/(.3+thickness[Y,X])
    c+=palette[Y,X]**2*1.6
    c[leaf[Y,X]==1]*=15
    c[leaf[Y,X]==2]*=65
    weights=np.concatenate(cost)*(c[A]+c[B])/2
    # Search outward from the trunk. Penalize descent without prohibiting curves.
    sign=-1 if direction=='top' else 1
    delta=sign*(Y[B]-Y[A])
    penalty=0 if boxes_mode else (3.0 if fixed or any(p['kind']=='annotation' for p in rows) else .6)
    graph=coo_matrix((np.r_[weights*(1+penalty*(delta>0)),weights*(1+penalty*(delta<0))],
                      (np.r_[A,B],np.r_[B,A])),shape=(count,count)).tocsr()
    end=np.array([False]+[bool(r.get('terminal')) for r in rows])
    owner=ids[Y,X]
    if not boxes_mode:
        rr=np.repeat(np.arange(count),np.diff(graph.indptr))
        blocked=end[owner[rr]] & (owner[rr]!=owner[graph.indices])
        # Enter terminal leaves only through the long axis, toward the rounded
        # base. A broadside touch is usually an unrelated passing limb.
        gates=np.zeros(m.shape,np.uint8)
        for i,p in enumerate(rows):
            if not p.get('terminal'):continue
            hull=p['contour'].reshape(-1,2).astype(np.float32)*scale
            (cx,cy),(w,h),ang=cv.minAreaRect(hull)
            if max(w,h)<min(w,h)*1.22:continue
            theta=math.radians(ang+(90 if h>w else 0))
            dx,dy=math.cos(theta),math.sin(theta)
            x,y,a,b=cv.boundingRect(hull)
            yy,xx=np.ogrid[y:y+b,x:x+a]
            along=(xx-cx)*dx+(yy-cy)*dy
            weak=np.abs(along)<max(w,h)*.36
            gates[y:y+b,x:x+a][weak & (ids[y:y+b,x:x+a]==i+1)]=1
        veto=gates[Y,X]>0
        if not fixed:blocked |= veto[graph.indices] & (owner[rr]!=owner[graph.indices])
        if any(p["kind"]=="annotation" for p in rows):blocked |= end[owner[graph.indices]] & (owner[rr]!=0) & (owner[rr]!=owner[graph.indices])
        solid=(ids>0)&~end[ids]
        near=cv.dilate(solid.astype(np.uint8),np.ones((5,5),np.uint8))
        if any(p["kind"]=="annotation" for p in rows):blocked |= end[owner[graph.indices]] & (owner[rr]==0) & (near[Y[rr],X[rr]]>0)
        graph.data[blocked]=0
        graph.eliminate_zeros()
        del rr,blocked
    nodes=grid[pts[:,1],pts[:,0]]
    dist,prev=dijkstra(graph,directed=True,indices=nodes[root],return_predecessors=True)
    labels=ids[Y,X]-1
    for i in valid:
        if i==root:continue
        v=nodes[i];track=[]
        if not np.isfinite(dist[v]):
            rows[i]['stop']='gate'
            continue
        while v>=0:
            track.append((X[v],Y[v]))
            j=int(labels[v])
            if j>=0 and j!=i and rows[j].get('terminal'):
                rows[i].update(stop='terminal',candidate=j,probe=(np.array(track)/scale).round().astype(int).tolist())
                break
            if j>=0 and j!=i and (fixed or leaf[Y[v],X[v]]==0) and dist[nodes[j]]<dist[nodes[i]]:
                track.append(tuple(pts[j]))
                poly=cv.approxPolyDP(np.array(track,np.float32)/scale,max(1,u*.025),False)
                points=poly.reshape(-1,2).round().astype(int)
                # Recheck the simplified line at source resolution. Only the
                # two endpoint labels can cover missing wood on a proposed edge.
                lo=np.maximum(0,points.min(0)-2);hi=points.max(0)+3
                area=wood[lo[1]:hi[1],lo[0]:hi[0]].copy()
                for idx in (i,j):cv.fillConvexPoly(area,rows[idx]['contour']-lo,1)
                if not boxes_mode:
                    length=0;gap=0
                    for p,q in zip(points,points[1:]):
                        xy=np.linspace(p,q,int(max(abs(q-p)))+1).round().astype(int)-lo
                        for z in area[xy[:,1],xy[:,0]]:
                            length=0 if z else length+1
                            gap=max(gap,length)
                    skytest=im[lo[1]:hi[1],lo[0]:hi[0]]
                    blues=cv.subtract(skytest[:,:,0],skytest[:,:,2])>14
                    line=cv.polylines(np.zeros_like(area),[points-lo],False,1)
                    if (gap>max(2,u*.055) and np.any((area==0)&blues&(line>0))) or gap>u*.55:
                        rows[i].update(gap=gap,stop='gap',probe=points.tolist(),candidate=j)
                        break
                rows[i].update(parent=j,path=points.tolist())
                break
            v=prev[v]
    return root


def boxes(im):
    # Uncoloured pedigree charts. Accept repeated rectangular interiors only.
    mono=(cv.cvtColor(im,cv.COLOR_BGR2GRAY)<145).astype('uint8')
    regions=[]
    for c in cv.findContours(mono,cv.RETR_LIST,cv.CHAIN_APPROX_SIMPLE)[0]:
        x,y,w,h=cv.boundingRect(c)
        if 1.15<w/h<7 and h>=18 and w<im.shape[1]*.53 and cv.contourArea(c)>.88*w*h:
            regions.append((x,y,w,h))
    # Recover rectangular frames split by diagonal strokes through the interior.
    horiz=cv.morphologyEx(mono,cv.MORPH_OPEN,np.ones((1,32),np.uint8))
    vert=cv.morphologyEx(mono,cv.MORPH_OPEN,np.ones((16,1),np.uint8))
    for c in cv.findContours(horiz|vert,cv.RETR_LIST,cv.CHAIN_APPROX_SIMPLE)[0]:
        x,y,w,h=cv.boundingRect(c)
        if 1.15<w/h<7 and h>=18 and w<im.shape[1]*.53 and cv.contourArea(c)>.92*w*h:
            regions.append((x,y,w,h))
    if len(regions)<3:return [],None,0
    ht=np.median([q[3] for q in regions]);rows=[]
    for x,y,w,h in sorted(regions,key=lambda q:q[2]):
        if not .64*ht<h<1.55*ht or any(math.dist(center(p),(x+w/2,y+h/2))<ht*.5 for p in rows):continue
        rows.append(dict(kind='box',bbox=[x,y,x+w,y+h],contour=np.array([[x,y],[x+w-1,y],[x+w-1,y+h-1],[x,y+h-1]],np.int32).reshape(-1,1,2)))
    return rows,mono,float(ht)

def extract(im,mode='auto',direction='auto',clean_path=None):
    original=im
    from multi import painted
    art=painted(im) if mode=='auto' else None
    rows,wood,u=art if art else detect(im) if mode!='boxes' else ([],None,0)
    from layouts import coloured,orient,review
    if len(rows)<6:
        boxes_found=boxes(im)
        if len(boxes_found[0])>=3 or mode=='boxes':rows,wood,u=boxes_found
        elif mode=='auto' and len(rows)<3:rows,wood,u=coloured(im)
    if rows and direction=='auto' and rows[0]['kind'] in ('box','marker'):
        direction=orient(rows,u,'top' if rows[0]['kind']=='box' else 'bottom')
    if len(rows)<3 or len(rows)>6000:raise ValueError('No reliable repeated shapes. Try a clearer crop or a different layout.')
    if art:
        mask=wood.copy()
        for p in rows:cv.fillConvexPoly(mask,p['contour'],1)
        im=im.copy()
        im[mask==0]=255
    else:im,wood=isolate(im,rows,wood,u)
    if clean_path:cv.imwrite(str(clean_path),im)
    read(im,rows)
    # Compare binary lettering within a page without a name dictionary or GEDCOM.
    consensus(im,rows)
    from multi import reread
    reread(im,rows,infer,patches)
    if rows[0]['kind']=='box' and direction=='auto':direction='top'
    root=None
    if direction in ('top','bottom'):
        root=min(range(len(rows)),key=lambda i:(1 if direction=='top' else -1)*center(rows[i])[1]+abs(center(rows[i])[0]-im.shape[1]/2)*.18)
    if art:
        lines=sorted((p for p in rows if p['kind']=='line'),key=lambda p:center(p)[1],reverse=True)
        for p in lines:
            if p['name'].strip().startswith('من '):p['kind']='annotation'
        rows=[p for p in rows if p['kind']!='annotation']
        if any(p['kind']=='line' for p in rows):
            root=max((i for i,p in enumerate(rows) if p['kind']=='line'),key=lambda i:center(rows[i])[1])
    root=trace(rows,wood,u,root,im,direction)
    for i,p in enumerate(rows):
        p.pop('contour');p['id']=i
        if p['kind']=='annotation' or p['parent']!=None and rows[p['parent']]['kind']=='annotation':
            p.update(parent=None,path=[],flag='Review non-lineage marker')
    from chains import restore
    anchor=summarize(rows,root,im.shape[1],im.shape[0])['root']
    restore(rows,anchor,original)
    review(rows,anchor,u)
    from recover import repair
    from rosette import add_markers
    from refine import refine,extra_views
    from multi import common,norm
    result=summarize(rows,root,im.shape[1],im.shape[0])
    repair(original,result)
    add_markers(original,result)
    todo=[]
    for p in rows:
        if p['score']<.90 or norm(p['name']) not in common:
            todo.extend((p,q) for q in extra_views(original,p))
    if todo:infer(todo)
    for p in rows:
        votes=p.get('votes',[])
        if not votes:continue
        score,name=max(votes)
        if not p['name'] or score>p['score']+.04 and norm(name) in common:
            p.update(previous=p['name'],name=name,score=score)
        p['alternatives']=list(dict.fromkeys([n for _,n in sorted(votes,reverse=True)]+p.get('alternatives',[])))[:5]
    refine(original,result)
    for p in rows:
        if p.get('proposed'):p['suggestions']=list(dict.fromkeys([p['proposed']]+p.get('suggestions',[])))
    return summarize(rows,root,im.shape[1],im.shape[0])

def consensus(im,rows):
    from scipy.spatial import cKDTree
    refs=[];vectors=[]
    for p in rows:
        opts=patches(im,p)
        if not opts or not p['name']:continue
        a=cv.resize(opts[0],(48,26),interpolation=cv.INTER_AREA)
        vectors.append((255-a.astype(float)).flatten()/255)
        refs.append(p)
    if len(refs)<4:return
    vec=np.asarray(vectors)
    vec/=np.maximum(np.linalg.norm(vec,axis=1,keepdims=True),.01)
    tree=cKDTree(vec)
    for i,group in enumerate(tree.query_ball_point(vec,.36)):
        if len(group)<3:continue
        votes=Counter()
        for j in group:
            name=refs[j]['name']
            votes[name]+=refs[j]['score']**4
        best,weight=votes.most_common(1)[0]
        if weight>sum(votes.values())*.68 and best!=refs[i]['name'] and refs[i]['score']<.96:
            refs[i].update(name=best,consensus=len(group))


def summarize(rows,root,w,h):
    ends=Counter()
    for r in rows:
        j=r['id']
        while rows[j]['parent']!=None:j=rows[j]['parent']
        ends[j]+=1
    base=root
    if ends:
        best,n=ends.most_common(1)[0]
        if n>len(rows)*.5 and rows[best]['kind']!='annotation' and not rows[best].get('terminal'):root=best
    votes=ends.get(root,0)
    return dict(rows=rows,root=root,width=w,height=h,base=base,support=votes,converged=bool(root!=None and votes>len(rows)*.5 and votes>=3))


