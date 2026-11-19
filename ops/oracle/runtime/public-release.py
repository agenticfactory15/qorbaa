#!/usr/bin/env python3
"""Permanent MVP release entrypoint: no HTTP Basic Authentication or account API."""
import os
from pathlib import Path
import sys
kit=Path(__file__).resolve().parent
mode=sys.argv[1] if len(sys.argv)>1 else 'deploy'
if mode=='dns':
    os.execv(sys.executable,[sys.executable,str(kit/'public/dns_check.py')])
command={'deploy':'upgrade','upgrade':'upgrade','prepare':'prepare','rollback':'rollback','review-rollback':'review-rollback'}.get(mode)
if command is None:raise SystemExit('Use deploy, prepare, rollback, review-rollback or dns')
# Only review-rollback takes arguments (a commit and two image IDs); they are checked again in mvp-upgrade.py.
extra=sys.argv[2:5] if command=='review-rollback' else []
os.execv(sys.executable,[sys.executable,str(kit/'mvp-upgrade.py'),command]+extra)
