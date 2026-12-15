import pypdfium2 as pdf,cv2 as cv, numpy as np
def foreground(src,page,shape):
    with open(src,'rb') as f:
        if f.read(5)!=b'%PDF-':return
    with pdf.PdfDocument(str(src)) as doc:
        p=doc[page];w,h=p.get_size();obs=list(p.get_objects(max_depth=1))
        if sum(o.type==2 for o in obs)<100:return
        ims=[o for o in obs if o.type==3 and (lambda x,y,a,b:(a-x)*(b-y)>.04*w*h and a-x>.85*w)(*o.get_bounds())]
        if not ims:return
        for o in ims:p.remove_obj(o)
        p.gen_content()
        a=p.render(scale=shape[0]/h).to_numpy()[:,:,:3].copy()
        return cv.resize(a,shape[::-1])
