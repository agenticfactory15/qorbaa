import re,sys,os,json
P=sys.argv[1]; out={}
for f in sorted(x for x in os.listdir(P) if x.endswith('.dc.html')):
    s=open(os.path.join(P,f),encoding='utf8').read()
    tpl,_,js=s.partition('<script type="text/x-dc"')
    st=re.search(r'this\.state\s*=\s*(\{.*?\});',js)
    out[f]=dict(
      links=sorted(set(re.findall(r'href="([A-Za-z]+\.dc\.html)"',s))|set(re.findall(r"'([A-Za-z]+\.dc\.html)'",js))),
      handlers=len(re.findall(r'on[A-Z]\w*="\{\{',tpl)),
      state=st.group(1) if st else None,
      inputs=len(re.findall(r'<(input|textarea|select)\b',tpl)),
      wa='wa.me' in s, clipboard='clipboard' in js, file_input='type="file"' in tpl,
      tel='tel:' in s, avatars=len(re.findall(r'<dc-import name="Avatar"',tpl)))
json.dump(out,open(sys.argv[2],'w'),ensure_ascii=False,indent=1)
for k,v in out.items(): print(f"{k:24} links={len(v['links']):2} h={v['handlers']:2} in={v['inputs']} wa={int(v['wa'])} clip={int(v['clipboard'])} file={int(v['file_input'])} state={v['state']}")
