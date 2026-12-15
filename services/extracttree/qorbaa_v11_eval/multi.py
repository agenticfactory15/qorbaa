from pathlib import Path
import cv2 as cv, numpy as np,math
from collections import Counter

def repeat_shapes(im,rows,u):
    h,s,v=cv.split(cv.cvtColor(im,cv.COLOR_BGR2HSV))
    # Estimate badge diameter from repeated high-chroma shapes independent of background.
    bright=((h>19)&(h<35)&(s>130)&(v>221)).astype('uint8')
    shapes=cv.findContours(bright,cv.RETR_EXTERNAL,cv.CHAIN_APPROX_SIMPLE)[0]
    ds=[w for c in shapes for x,y,w,t in [cv.boundingRect(c)] if .65*u<w<1.35*u and .92<w/t<1.1 and cv.contourArea(c)>.55*w*t]
    if len(ds)<18:return False
    D=float(np.median(ds))
    if np.median(abs(np.array(ds)-D))>.12*D:return False
    def center(p):
        x,y,x2,y2=p['bbox'];return (x+x2)/2,(y+y2)/2
    def update(c,kind):
        hull=cv.convexHull(c)
        x,y,w,t=cv.boundingRect(hull);cx=x+w/2;cy=y+t/2
        p=min(rows,key=lambda r:math.dist(center(r),(cx,cy)))
        if math.dist(center(p),(cx,cy))>.48*D:
            p={'recovered':True};rows.append(p)
        if p.get('kind')=='annotation':return
        p.update(kind=kind,bbox=[x,y,x+w,y+t],contour=hull,repeated=True)
    # Separate elongated leaves from round waypoints, including yellow leaves.
    for c in shapes:
        x,y,w,t=cv.boundingRect(c)
        if not .77*D<=w<=1.19*D or not .72*D<=t<=1.84*D:continue
        if cv.contourArea(cv.convexHull(c))<.50*w*t:continue
        if t>1.31*w:
            update(c,'leaf')
        elif t>.82*w:
            if w<.94*D:
                x0=int(x+w/2);y0=int(y+t/2);rad=int(.53*D)
                c=cv.ellipse2Poly((x0,y0),(rad,rad),0,0,360,12).reshape(-1,1,2)
            update(c,'round')
    for c in cv.findContours(((h>34)&(s>155)&(v>110)).astype('uint8'),cv.RETR_EXTERNAL,cv.CHAIN_APPROX_SIMPLE)[0]:
        if .77*u*u<cv.contourArea(c)<1.2*u*u:update(c,'leaf')
    return True

def strokes(im,rows,u):
    b,g,r=cv.split(im)
    # Brown is a chromatic family. Include sunlit twigs, reject pale sand, sky, text and shadows.
    m=((cv.subtract(r,g)>22)&(cv.subtract(r,b)>32)&(g<132)&(b<93)&(r>37)&(g.astype(float)<r*.70)).astype('uint8')
    m |= ((cv.subtract(r,g)>15)&(cv.subtract(r,b)>21)&(g<120)&(b<96)&(r>22)).astype('uint8')
    # A connected limb may pass behind a name. Keep labels separate in the mask.
    for p in rows:
        cv.fillConvexPoly(m,p['contour'],0)
    m=cv.morphologyEx(m,cv.MORPH_CLOSE,cv.getStructuringElement(cv.MORPH_ELLIPSE,(3,3)))
    n,cc,stats,_=cv.connectedComponentsWithStats(m)
    keep=stats[:,4]>max(6,u*u*.013);keep[0]=False
    m=keep[cc].astype('uint8')
    show=m.copy()
    for p in rows:cv.fillConvexPoly(show,p['contour'],1)
    out=im.copy();out[show==0]=255
    return out,m
import re,unicodedata
def norm(x):
    return ''.join(c for c in unicodedata.normalize('NFKC',x) if 'ء'<=c<='ي' and c!='ـ')
# Only rank readings actually supported by the pixels. Never copy from a reference tree.
common=set("""محمد علي خالد فيصل عبدالعزيز عبدالله فهد ناصر أحمد يوسف إبراهيم صالح عبدالرحمن سليمان عمر سلطان عبدالمجيد عبدالكريم سعود سعد مشعل عادل مانع زيد سالم جابر حسن حسين راشد سعيد ثامر طلال نواف حمد مبارك عبداللطيف عبدالإله مساعد عايض شاهر ماهر ساهر عامر بندر تركي أسامة منصور نورة سارة فاطمة منيرة الجوهرة حصة هدى هيا ريم مريم عبدالملك بدر مشاري عبدالهادي حاتم جاسم فواز فايز يزن يزيد عبدالمحسن عبدالسلام وليد راكان نايف معاذ غانم متعب هادي سيف عبدالواحد جميل رايد عبدالعالي سلمان عيسى إسماعيل عبدالوهاب عوض طارق حمود نهار عبدالقادر ماجد عبدالحكيم عايد يحيى عبدالحليم سعدان معن مازن حمدان فارس ممدوح عثمان حامد شريف عائشة مضاوي موضي نوف فهدة لطيفة خلود حنان سعاد مسفر مشعي عصام سامي جعفر ياسر وائل عبدالمطلب عماد""".split())

def reread(im,rows,infer,patches):
    native=Counter(norm(p['name']) for p in rows if p['score']>.90)
    known=common|{x for x,n in native.items() if n>=3}
    todo=[];groups=[]
    for p in rows:
        orig=norm(p['name'])
        if p['score']>=.85 and orig in known and p['kind'] not in ('box','limb','script','badge'):continue
        if p['score']>.92 and not p.get('recovered') and len(orig)>=3 and p['kind'] not in ('box','paint','marker'):continue
        a,b,c,d=p['bbox'];tile=im[b:d,a:c]
        opts=[]
        if p.get('repeated') and p['kind']=='round':
            for x,y,f in [(1,0,1),(2,1,1.25),(3,0,1.65)]:
                z=(tile[:,:,1] if y else tile.max(2)).copy()
                z[z>180]=255;z[z<64]=0
                z[:x]=255;z[-x:]=255;z[:,:x]=255;z[:,-x:]=255
                yy,xx=np.where(z<100)
                if len(xx)>4:
                    q=z[yy.min():yy.max()+1,xx.min():xx.max()+1]
                    opts.append(cv.resize(cv.copyMakeBorder(q,3,3,3,3,cv.BORDER_CONSTANT,value=255),None,fx=f,fy=1))
        else:
            for q in patches(im,p)[:1]:
                for f in (1.18,.85):
                    opts.append(cv.resize(q,None,fx=f,fy=1,interpolation=cv.INTER_CUBIC))
        if (p['kind'] in ('box','marker','limb','line') or not orig or p['score']<.72):
            # Restore the baseline margin lost when a short label has no ascenders.
            for q in patches(im,p)[:1]:
                h,w=q.shape
                opts.append(cv.copyMakeBorder(q,round(.4*h),round(.4*h),h//4,h//4,cv.BORDER_CONSTANT,value=255))
        if p['kind']=='box':
            gray=cv.cvtColor(tile,cv.COLOR_BGR2GRAY)
            for frac in (.07,.14,.20,.25,.27,.30):
                margin=max(1,round(min(gray.shape)*frac))
                opts.append(gray[margin:-margin,margin:-margin])
        rr={};groups.append((p,rr))
        todo.extend((rr,q) for q in opts)
    infer(todo)
    for p,rr in groups:
        vs=p.get('votes',[])+rr.get('votes',[])
        if not vs:continue
        acc=Counter();mx=Counter()
        for score,name in vs:
            k=norm(name)
            if len(k)<2:continue
            acc[k]+=score**3;mx[k]=max(mx[k],score)
        if not acc:continue
        def rank(n):return (acc[n]+mx[n]**3)*(1.9 if n in known else 1)
        best=max(acc,key=rank);old=norm(p['name'])
        p['alternatives']=sorted(acc,key=rank,reverse=True)[:4]
        if old!=best and (best in known and mx[best]>.52 or mx[best]>.74 and rank(best)>rank(old)*1.35):
            p.update(raw=p['name'],name=best,score=mx[best])
        if norm(p['name']) not in known and (len(acc)>2 or p['score']<.8):
            p['check_spelling']=True

def painted(im):
    H,W=im.shape[:2]
    small=cv.resize(im,(260,380))
    hh,ss,vv=cv.split(cv.cvtColor(small,cv.COLOR_BGR2HSV))
    if np.mean((hh<28)&(hh>8)&(ss>21)&(ss<150)&(vv>140))<.37:return
    h,s,v=cv.split(cv.cvtColor(im,cv.COLOR_BGR2HSV))
    cool=(h>32)&(h<125)&(s>100)&(v>50)
    def contours(a):return cv.findContours(a.astype('uint8'),cv.RETR_EXTERNAL,cv.CHAIN_APPROX_SIMPLE)[0]
    sizes=[cv.contourArea(c) for c in contours(cool) if cv.contourArea(c)>100]
    if len(sizes)<12:return
    top,n=Counter(round(math.log(a)*4) for a in sizes).most_common(1)[0]
    if n<9:return
    u=math.sqrt(np.median([a for a in sizes if round(math.log(a)*4)==top]))
    rows=[]
    def add(c,kind):
        c=cv.convexHull(c);x,y,w,t=cv.boundingRect(c)
        rows.append(dict(bbox=[x,y,x+w,y+t],kind=kind,contour=c,paint=True))
    warm=(h<=22)&(s>143)&(v>105)
    for c in contours(cool|warm):
        if not .53*u*u<cv.contourArea(c)<2.95*u*u:continue
        x,y,w,t=cv.boundingRect(c)
        if max(w,t)>2.55*u or min(w,t)<.6*u or cv.contourArea(c)<.62*cv.contourArea(cv.convexHull(c)):continue
        if np.count_nonzero((s[y:y+t,x:x+w]<47)&(v[y:y+t,x:x+w]>203))<9:continue
        add(c,'paint')
    if len(rows)<20:return
    # Locate the connected ink between the extremes of the repeated markers.
    coords=np.array([p['bbox'] for p in rows]);top=int(coords[:,1].min());base=int(coords[:,3].max())
    wood=((v<178)&(s>68))|cool|warm
    wood[:top]=0
    for p in rows:cv.fillConvexPoly(wood.view('uint8'),p['contour'],1)
    n,lab,stats,_=cv.connectedComponentsWithStats(wood.astype('uint8'))
    ids=[lab[(y+t)//2,(x+w)//2] for x,y,w,t in coords]
    main=Counter(ids).most_common(1)[0][0]
    wood=(lab==main).astype('uint8')
    x,y,w,t=stats[main,:4]
    full=wood.copy()
    cv.drawContours(full,contours(wood),-1,1,-1)
    base=int(np.percentile(coords[:,3],98))
    # Light calligraphy inside the actual trunk and limbs.
    body=cv.erode(full,np.ones((5,5),np.uint8))
    for p in rows:cv.fillConvexPoly(body,p['contour'],0)
    letters=(((v>199)&(s<49)|((np.arange(H)[:,None]>base)&(v>206)&(s<133)))&(body>0)).astype('uint8')
    for c in contours(cv.morphologyEx(letters,cv.MORPH_CLOSE,np.ones((int(.21*u),int(.41*u)),np.uint8))):
        a,b,cw,ch=cv.boundingRect(c)
        if max(cw,ch)<u*1.45 or min(cw,ch)<.38*u:continue
        if cw>ch and b>base:
            add(cv.boxPoints(((a+cw/2,b+ch/2),(cw+6,ch+6),0)).astype(np.int32),'line')
        elif ch>=cw and b>top+(base-top)*.5:
            add(c,'limb')
    rows=[p for p in rows if p['kind']!='limb']
    # Group light glyphs along the principal direction of each limb.
    white=((v>197)&(s<55)&(full>0)).astype(np.uint8)
    for p in rows:cv.fillConvexPoly(white,p['contour'],0)
    for c in contours(cv.dilate(white,cv.getStructuringElement(cv.MORPH_ELLIPSE,(15,15)))):
        x,y,cw,ch=cv.boundingRect(c)
        if ch>1.7*u and y>top and y<base+u and cw<5*u:add(c,'limb')
    if not any(p['kind']=='limb' for p in rows):return
    # Second pass: pale leaves with dark lettering and saturated yellow discs (fathers) that the white-text test
    # above rejects. Only shapes of leaf size that no earlier marker already covers are added.
    soft=(((h>30)&(h<95)&(s>35)&(v>60))|((h>=18)&(h<=32)&(s>110)&(v>170))).astype('uint8')
    taken=np.zeros((H,W),np.uint8)
    for p in rows:cv.fillConvexPoly(taken,p['contour'],1)
    # Components, not outer contours: a gold frame around the poster would enclose every leaf. A real leaf hangs
    # from a brown branch, which drops decorations in side panels and titles.
    branch=cv.dilate((((h<20)|(h>160))&(s>50)&(v<170)).astype('uint8'),np.ones((max(3,int(.5*u))|1,)*2,np.uint8))
    yellow=((h>=8)&(h<=34)&(s>100)&(v>165)).astype('uint8')
    ring=cv.getStructuringElement(cv.MORPH_ELLIPSE,(max(5,int(.3*u))|1,)*2)
    def whole_disc(c,x,y,w,t,i,lab):
        # Dark lettering cuts a yellow disc into pieces and only one piece is a component: regrow the disc locally.
        if np.mean(yellow[y:y+t,x:x+w][lab[y:y+t,x:x+w]==i])<.6:return c
        m=int(.8*u);X,Y=max(0,x-m),max(0,y-m);win=cv.morphologyEx(yellow[Y:y+t+m,X:x+w+m],cv.MORPH_CLOSE,ring)
        k,wl,ws,_=cv.connectedComponentsWithStats(win)
        j=wl[y+t//2-Y,x+w//2-X]
        if not j:return c
        a2=ws[j,4];w2,t2=ws[j,2],ws[j,3]
        if a2>3.6*u*u or max(w2,t2)>2.8*u or max(w2/t2,t2/w2)>1.5:return c
        g=max(contours(wl==j),key=cv.contourArea)+np.array([X,Y])
        if cv.contourArea(g)<.88*cv.contourArea(cv.convexHull(g)):return c  # two touching discs, not one
        return g if cv.contourArea(cv.convexHull(g))>cv.contourArea(cv.convexHull(c)) else c
    n,lab,st,_=cv.connectedComponentsWithStats(soft)
    for i in range(1,n):
        x,y,w,t,a=st[i]
        if not (.3*u*u<a<3.2*u*u and max(w,t)<2.8*u and min(w,t)>.5*u):continue
        if taken[y+t//2,x+w//2] or not branch[y:y+t,x:x+w].any():continue
        c=max(contours(lab[y:y+t,x:x+w]==i),key=cv.contourArea)+np.array([x,y])
        c=whole_disc(c,x,y,w,t,i,lab)
        if c is None:continue
        add(c.astype(np.int32),'paint');cv.fillConvexPoly(wood,rows[-1]['contour'],1);cv.fillConvexPoly(taken,rows[-1]['contour'],1)
    # Large gold discs (often the root's sons beside the trunk): brighter than the wood, round, several leaves big.
    gold=cv.morphologyEx(((h>=8)&(h<=32)&(s>110)&(v>175)).astype('uint8'),cv.MORPH_CLOSE,cv.getStructuringElement(cv.MORPH_ELLIPSE,(9,9)))
    n,lab,st,_=cv.connectedComponentsWithStats(gold)
    for i in range(1,n):
        x,y,w,t,a=st[i]
        if not (2.5*u*u<a<12*u*u and max(w,t)<4.6*u and max(w/t,t/w)<1.4) or taken[y+t//2,x+w//2]:continue
        c=max(contours(lab[y:y+t,x:x+w]==i),key=cv.contourArea)+np.array([x,y])
        if cv.contourArea(cv.convexHull(c))<.6*w*t:continue
        add(c.astype(np.int32),'paint');cv.fillConvexPoly(wood,rows[-1]['contour'],1);cv.fillConvexPoly(taken,rows[-1]['contour'],1)
    return rows,wood,float(u)


