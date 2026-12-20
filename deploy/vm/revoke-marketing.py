#!/usr/bin/env python3
"""Emergency fail-closed revocation on the separate publication host."""
import argparse, fcntl, json, os, pathlib, time
parser=argparse.ArgumentParser()
parser.add_argument("target",choices=("brand-public","brand-staff","bio-public"))
target=parser.parse_args().target
dest=pathlib.Path("/srv/bkt-marketing")/target
dest.mkdir(parents=True,exist_ok=True)
with (dest/".publish.lock").open("a") as lock:
    fcntl.flock(lock,fcntl.LOCK_EX)
    current=dest/"current"
    if current.is_symlink(): current.unlink()
    # Watermark prevents replay of packages created before the emergency block.
    state=dest/".lease.json"
    prior=0
    if state.exists():
        try: prior=int(json.loads(state.read_text())["issuedAt"])
        except (OSError,ValueError,KeyError,TypeError): pass
    pending=dest/".revoked.tmp"
    pending.write_text(json.dumps({"issuedAt":max(prior,int(time.time()*1000)),"expiresAt":0,"release":""}))
    pending.chmod(0o600);os.replace(pending,state)
    print("Revoked",target)
