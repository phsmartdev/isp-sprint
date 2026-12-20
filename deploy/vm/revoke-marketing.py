#!/usr/bin/env python3
"""Emergency block local to the external host. Does not replace the automatic signed withdrawal."""
import argparse,fcntl,json,os,pathlib,time
parser=argparse.ArgumentParser();parser.add_argument("target",choices=("brand-public","brand-staff","bio-public"))
target=parser.parse_args().target;dest=pathlib.Path("/srv/bkt-marketing")/target
dest.mkdir(parents=True,exist_ok=True)
with (dest/".publish.lock").open("a") as lock:
    fcntl.flock(lock,fcntl.LOCK_EX)
    (dest/".emergency-stop").touch(mode=0o644,exist_ok=True)
    current=dest/"current";state=dest/".lease.json";prior={}
    if state.exists(): prior=json.loads(state.read_text())
    pending=dest/".revoked.tmp"
    # Preserve highest sequence. No renewal can reactivate this pointer.
    pending.write_text(json.dumps({"format":3,"target":target,"kind":"withdraw","sequence":prior.get("sequence",0),"generation":prior.get("generation",0),"expiresAt":0,"release":None}))
    pending.chmod(0o644);os.replace(pending,state)
    if current.is_symlink(): current.unlink()
    print("Revoked",target)
