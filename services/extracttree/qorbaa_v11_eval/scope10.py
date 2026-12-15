def scope(rows,baseline):
 # Only alter established links on a path affected by a newly attached
 # segment or a corrected crop. Keep unrelated hypotheses in options10.
 keep=set()
 for i,p in enumerate(rows):
    if i>=len(baseline) or p.get('recut') or (baseline[i]['parent']==None and p['parent']!=None):
        j=i
        while j!=None and j not in keep:
            keep.add(j);j=rows[j]['parent']
 for i,old in enumerate(baseline):
    if i in keep or not rows[i].get('local10'):continue
    for k in ['parent','path','local10','recoveredEdge','flag','stop','probe']:
        if k in old:rows[i][k]=old[k]
        else:rows[i].pop(k,None)
