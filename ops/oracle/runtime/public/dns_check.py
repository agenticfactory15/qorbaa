"""Read-only DNS readiness checks via independent resolvers and authoritative servers."""
import json, re, shlex, subprocess, ipaddress
from pathlib import Path
DOMAIN='qorbaa.com'
EXPECTED_IP='84.13.138.215'
HOSTS=[DOMAIN,'www.'+DOMAIN]
CF_NETWORKS=[ipaddress.ip_network(line) for line in (Path(__file__).parent/'cloudflare-networks.txt').read_text().splitlines() if line and not line.startswith('#')]
def proxied_addresses(a,aaaa):
    return bool(a) and all(any(ipaddress.ip_address(value) in network for network in CF_NETWORKS) for value in a+aaaa)
def query(server,name,kind,authoritative=False):
    cmd=['dig','@'+server,name,kind,'+time=3','+tries=1','+noall','+answer','+comments']
    if authoritative:cmd.append('+norecurse')
    result=subprocess.run(cmd,capture_output=True,text=True,timeout=8)
    status=re.search(r'status: ([A-Z]+)',result.stdout)
    if result.returncode or not status or status[1]!='NOERROR':
        raise RuntimeError(f'{server}: {name} {kind} DNS failed ({status[1] if status else "unavailable"})')
    if authoritative and not re.search(r'flags: [^;]*\baa\b',result.stdout):
        raise RuntimeError(server+': not an authoritative answer')
    values=[]
    for line in result.stdout.splitlines():
        if not line or line.startswith(';'):continue
        parts=line.split(None,4)
        if len(parts)==5 and parts[3]==kind and parts[0].rstrip('.').lower()==name.rstrip('.').lower():values.append(parts[4])
    return sorted(set(values))
def caa_allowed(records):
    issue=[]
    for record in records:
        parts=shlex.split(record)
        if len(parts)!=3:raise RuntimeError('Malformed CAA record')
        flags,tag,value=parts
        if int(flags)&128 and tag not in ('issue','issuewild','iodef'):raise RuntimeError('Unknown critical CAA tag')
        if tag=='issue':issue.append(value)
    return not issue or 'letsencrypt.org' in issue

def check():
    reports=[];errors=[];nameservers=set()
    for server in ['1.1.1.1','8.8.8.8']:
        for host in HOSTS:
            report={'server':server,'host':host}
            try:
                for kind in ['A','AAAA','CAA','CNAME','HTTPS']:
                    report[kind]=query(server,host,kind)
                if host==DOMAIN:
                    report['NS']=query(server,DOMAIN,'NS');nameservers.update(n.rstrip('.') for n in report['NS'])
                    if not report['NS']:errors.append(server+': missing NS delegation')
                effective=report['CAA'];owner=host
                if not effective:
                    parents=[DOMAIN,'com','.'] if host!=DOMAIN else ['com','.']
                    for owner in parents:
                        effective=query(server,owner,'CAA')
                        if effective:break
                report['effective_CAA']=effective;report['effective_CAA_owner']=owner
                if not proxied_addresses(report['A'],report['AAAA']):errors.append(server+': '+host+' must resolve only to Cloudflare edge IPs; underlying Oracle origin and Full (strict) are manually confirmed by the owner')
                # Cloudflare flattens proxied CNAMEs and can synthesize IPv6/HTTPS records.
                if not caa_allowed(effective):errors.append(server+': '+host+' effective CAA blocks Let\'s Encrypt')
            except Exception as exc:errors.append(str(exc))
            reports.append(report)
    for server in sorted(nameservers):
        for host in HOSTS:
            report={'authoritative':server,'host':host}
            try:
                for kind in ['A','AAAA','CAA']:report[kind]=query(server,host,kind,True)
                if not proxied_addresses(report['A'],report['AAAA']):errors.append(server+': '+host+' authoritative proxy addresses not ready')
                if not caa_allowed(report['CAA']):errors.append(server+': '+host+' authoritative CAA blocks Let\'s Encrypt')
            except Exception as exc:errors.append(str(exc))
            reports.append(report)
    print(json.dumps({'domain':DOMAIN,'mode':'cloudflare-proxied','answers':reports,'errors':errors,'ready':not errors},indent=2))
    if errors:raise RuntimeError('Proxied DNS not ready; no publishing permitted')
    return reports
if __name__=='__main__':
    try:check()
    except Exception as exc:raise SystemExit(str(exc))
