#!/usr/bin/env python3
"""Run every minute on the isolated host. Remove public pointer on missing/expired lease."""
import fcntl, json, pathlib, time
ROOT=pathlib.Path("/srv/bkt-marketing")
for target in ("brand-public","brand-staff","bio-public"):
    d=ROOT/target
    if not d.is_dir(): continue
    with (d/".publish.lock").open("a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        current=d/"current"
        try:
            meta=json.loads((d/".lease.json").read_text())
            valid=current.is_symlink() and current.readlink()==pathlib.Path("releases")/meta["release"] and int(time.time()*1000)<meta["expiresAt"]
        except (OSError, ValueError, KeyError, TypeError):
            valid=False
        if not valid and current.is_symlink(): current.unlink()
