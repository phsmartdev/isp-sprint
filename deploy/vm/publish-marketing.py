#!/usr/bin/env python3
"""Verify signed v3 commands and change only the isolated static publication root."""
import argparse, base64, fcntl, hashlib, json, os, pathlib, re, shutil, stat, subprocess, tempfile, time, uuid, zipfile
TARGETS={"brand-public":("externo","material"),"brand-staff":("colaborador","material"),"bio-public":("externo","bio")}
ROOT=pathlib.Path("/srv/bkt-marketing")
PUBLIC_KEY=pathlib.Path("/etc/bkt-marketing/public.pem")
MAX_BYTES=64*1024*1024
LEASE_MS=300_000
def verify_signature(raw,sig,key_path):
    with tempfile.TemporaryDirectory(prefix="bkt-signature-") as tmp:
        data, signature=pathlib.Path(tmp)/"data",pathlib.Path(tmp)/"signature"
        data.write_bytes(raw);signature.write_bytes(sig)
        subprocess.run(["openssl","pkeyutl","-verify","-pubin","-inkey",str(key_path),"-rawin","-in",str(data),"-sigfile",str(signature)],check=True,timeout=10,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
def safe_names(z,target,key_path=PUBLIC_KEY,verify=verify_signature,now_ms=None):
    files={}
    for info in z.infolist():
        n=info.filename
        if info.is_dir() and n in {"assets/","go/","fonts/"}: continue
        if info.is_dir() or n in files or not (n in {"index.html","style.css","release.json","release.sig","kit-bkt.zip","fonts/orbitron.woff2"} or re.fullmatch(r"assets/[1-9][0-9]{0,2}\.(png|jpe?g|webp|pdf|docx|pptx)",n) or re.fullmatch(r"go/[a-f0-9]{16}\.html",n)):
            raise ValueError("Unexpected entry")
        mode=info.external_attr >> 16
        if stat.S_ISLNK(mode) or (mode and stat.S_IFMT(mode) not in (0,stat.S_IFREG)) or info.flag_bits&1 or info.file_size>MAX_BYTES:
            raise ValueError("Unsafe entry")
        files[n]=info
    if not {"release.json","release.sig"}<=files.keys() or sum(x.file_size for x in files.values())>MAX_BYTES or len(files)>220:
        raise ValueError("Invalid package")
    if files["release.json"].file_size>32768 or files["release.sig"].file_size>128: raise ValueError("Invalid manifest")
    raw=z.read(files["release.json"]); sig=base64.b64decode(z.read(files["release.sig"]),validate=True)
    if len(sig)!=64: raise ValueError("Invalid signature")
    verify(raw,sig,key_path)
    manifest=json.loads(raw)
    audience,surface=TARGETS[target]
    expected_keys={"format","target","audience","surface","kind","sequence","generation","issuedAt","expiresAt","files"}
    if set(manifest)!=expected_keys or manifest["format"]!=3 or manifest["target"]!=target or manifest["audience"]!=audience or manifest["surface"]!=surface or manifest["kind"] not in {"publish","withdraw","renew"}:
        raise ValueError("Wrong destination or format")
    sequence,generation,issued,expires=(manifest[k] for k in ("sequence","generation","issuedAt","expiresAt"))
    now=int(time.time()*1000) if now_ms is None else now_ms
    if any(type(x) is not int for x in (sequence,generation,issued,expires)) or not 1<=sequence<=9007199254740991 or not 0<=generation<=2147483647 or not issued<=now+30000 or not now<expires<=issued+LEASE_MS:
        raise ValueError("Invalid sequence or lease")
    payload={n:f for n,f in files.items() if n not in {"release.json","release.sig"}}
    if manifest["files"]!={n:hashlib.sha256(z.read(f)).hexdigest() for n,f in payload.items()}: raise ValueError("Package hash mismatch")
    if manifest["kind"]!="publish":
        if payload: raise ValueError("Control commands cannot contain files")
        return files,manifest
    if not {"index.html","style.css"}<=payload.keys(): raise ValueError("Missing portal files")
    if target!="brand-public" and "kit-bkt.zip" in payload: raise ValueError("Unexpected kit")
    if target!="bio-public" and any(n.startswith("go/") for n in payload): raise ValueError("Unexpected redirect")
    if target=="bio-public":
        for n,f in payload.items():
            if not n.startswith("assets/"): continue
            if f.file_size>2*1024*1024: raise ValueError("Oversized Bio image")
            ext=n.rsplit(".",1)[-1]
            with z.open(f) as stream: head=stream.read(12)
            if not ((ext=="png" and head.startswith(b"\x89PNG\r\n\x1a\n")) or (ext in ("jpg","jpeg") and head.startswith(b"\xff\xd8\xff")) or (ext=="webp" and head[:4]==b"RIFF" and head[8:12]==b"WEBP")): raise ValueError("Invalid Bio image")
    if "fonts/orbitron.woff2" in payload:
        if payload["fonts/orbitron.woff2"].file_size>65536: raise ValueError("Oversized font")
        with z.open(payload["fonts/orbitron.woff2"]) as stream:
            if stream.read(4)!=b"wOF2": raise ValueError("Invalid font")
    if "kit-bkt.zip" in payload and not any(n.startswith("assets/") for n in payload): raise ValueError("Kit without files")
    return files,manifest
def write_state(dest,manifest,release):
    state={"format":3,"target":manifest["target"],"kind":manifest["kind"],"sequence":manifest["sequence"],"generation":manifest["generation"],"issuedAt":manifest["issuedAt"],"expiresAt":manifest["expiresAt"],"release":release}
    fd,temp=tempfile.mkstemp(prefix=".lease-",dir=dest)
    try:
        with os.fdopen(fd,"w") as f:
            json.dump(state,f,separators=(",",":"));f.flush();os.fsync(f.fileno())
        os.chmod(temp,0o644);os.replace(temp,dest/".lease.json")
        dfd=os.open(dest,os.O_RDONLY)
        try: os.fsync(dfd)
        finally: os.close(dfd)
    finally:
        if os.path.exists(temp): os.unlink(temp)
def scan_assets(staging):
    scanner=shutil.which("clamscan")
    if not scanner: raise RuntimeError("ClamAV unavailable")
    subprocess.run([scanner,"--recursive","--infected","--max-scansize=64M","--max-filesize=64M","--alert-exceeds-max=yes",str(staging)],check=True,timeout=45,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
def clean_releases(releases,keep=None):
    for item in releases.iterdir():
        if item.name!=keep and re.fullmatch("[0-9a-f]{32}",item.name) and item.is_dir() and not item.is_symlink(): shutil.rmtree(item)
def deploy(package,target,root=ROOT,key_path=PUBLIC_KEY,verify=verify_signature,scan=scan_assets):
    if target not in TARGETS: raise ValueError("Invalid target")
    if package.stat().st_size>MAX_BYTES: raise ValueError("Oversized packet")
    dest=root/target;dest.mkdir(parents=True,exist_ok=True,mode=0o755)
    releases=dest/"releases";releases.mkdir(exist_ok=True,mode=0o755)
    current=dest/"current"
    with (dest/".publish.lock").open("a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        with zipfile.ZipFile(package) as z:
            files,manifest=safe_names(z,target,key_path,verify)
            prior={}
            state_path=dest/".lease.json"
            if state_path.exists(): prior=json.loads(state_path.read_text())
            # v2 is never renewable; v3 sequence cannot regress, even after withdrawal.
            if prior.get("format")==3 and (manifest["sequence"]<=prior["sequence"] or manifest["generation"]<prior["generation"]):
                raise ValueError("Replay or older generation")
            if manifest["kind"]!="withdraw" and (dest/".emergency-stop").exists(): raise ValueError("Emergency block active")
            if manifest["kind"]=="withdraw":
                write_state(dest,manifest,None)
                if current.is_symlink(): current.unlink()
                clean_releases(releases)
                return
            if manifest["kind"]=="renew":
                release=prior.get("release")
                if prior.get("format")!=3 or prior.get("target")!=target or prior.get("kind") not in {"publish","renew"} or prior.get("generation")!=manifest["generation"] or not isinstance(release,str) or not re.fullmatch("[0-9a-f]{32}",release) or not current.is_symlink() or current.readlink()!=pathlib.Path("releases")/release or not current.is_dir() or int(time.time()*1000)>=prior["expiresAt"]:
                    raise ValueError("Cannot renew an absent or expired publication")
                write_state(dest,manifest,release)
                return
            with tempfile.TemporaryDirectory(prefix=".staging-",dir=releases) as tmp:
                staging=pathlib.Path(tmp)
                for name,info in files.items():
                    if name in {"release.json","release.sig"}: continue
                    out=staging/name;out.parent.mkdir(exist_ok=True)
                    with z.open(info) as src,out.open("xb") as dst: shutil.copyfileobj(src,dst,65536)
                    out.chmod(0o644)
                if any(n.startswith("assets/") or n=="kit-bkt.zip" for n in files): scan(staging)
                # Do not activate a packet that expired during scanning.
                if int(time.time()*1000)>=manifest["expiresAt"]: raise ValueError("Expired during validation")
                revision=uuid.uuid4().hex;final=releases/revision
                os.rename(staging,final);final.chmod(0o755)
                new=dest/(".next-"+revision);new.symlink_to(pathlib.Path("releases")/revision)
                write_state(dest,manifest,revision)
                os.replace(new,current)
                clean_releases(releases,revision)
if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("package",type=pathlib.Path)
    parser.add_argument("target",choices=TARGETS)
    args=parser.parse_args()
    deploy(args.package,args.target)
