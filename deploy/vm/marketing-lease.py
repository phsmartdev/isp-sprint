#!/usr/bin/env python3
"""Independent local access gate: every request needs a valid v3 lease. No RevOps connectivity."""
import json, pathlib, re, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
ROOT=pathlib.Path("/srv/bkt-marketing")
TARGETS={"brand-public","brand-staff","bio-public"}
def read_state(root,target):
    return json.loads((root/target/".lease.json").read_text())
def valid_lease(root,target,now=None):
    if target not in TARGETS or (root/target/".emergency-stop").exists(): return False
    try:
        state=read_state(root,target)
        release=state["release"]
        current=root/target/"current"
        return (state.get("format")==3 and state["target"]==target and
                state["kind"] in ("publish","renew") and isinstance(release,str) and re.fullmatch("[0-9a-f]{32}",release) is not None and
                type(state["expiresAt"]) is int and (int(time.time()*1000) if now is None else now)<state["expiresAt"] and
                current.is_symlink() and current.readlink()==pathlib.Path("releases")/release and current.is_dir())
    except (OSError,ValueError,KeyError,TypeError): return False
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        target=self.path.removeprefix("/")
        self.send_response(204 if valid_lease(ROOT,target) else 403)
        self.end_headers()
    def do_HEAD(self): self.do_GET()
    def log_message(self,*args): pass
if __name__=="__main__":
    ThreadingHTTPServer(("127.0.0.1",8799),Handler).serve_forever()
