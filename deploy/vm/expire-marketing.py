#!/usr/bin/env python3
"""Noncritical cleanup; requests are independently blocked by the lease access gate."""
import fcntl,json,pathlib,time
ROOT=pathlib.Path("/srv/bkt-marketing")
for target in ("brand-public","brand-staff","bio-public"):
    d=ROOT/target
    if not d.is_dir(): continue
    with (d/".publish.lock").open("a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        current=d/"current"
        try:
            m=json.loads((d/".lease.json").read_text())
            valid=m.get("format")==3 and m.get("target")==target and m.get("kind") in ("publish","renew") and current.is_symlink() and current.readlink()==pathlib.Path("releases")/m["release"] and int(time.time()*1000)<m["expiresAt"]
        except (OSError,ValueError,KeyError,TypeError): valid=False
        if not valid and current.is_symlink(): current.unlink()
