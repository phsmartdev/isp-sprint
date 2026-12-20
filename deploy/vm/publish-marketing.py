#!/usr/bin/env python3
"""Deploy an approved static Marketing Studio ZIP; no access to the RevOps API or database."""
import argparse, base64, fcntl, hashlib, json, os, pathlib, re, shutil, stat, subprocess, tempfile, time, uuid, zipfile

TARGETS = {
    "brand-public": ("externo", "material"),
    "brand-staff": ("colaborador", "material"),
    "bio-public": ("externo", "bio"),
}
MAX_BYTES = 64 * 1024 * 1024

def safe_names(z, target):
    files = {}
    for entry in z.infolist():
        n = entry.filename
        if entry.is_dir() and n in {"assets/", "go/"}:
            continue
        if entry.is_dir() or n in files or not (n in {"index.html", "style.css", "release.json", "release.sig", "kit-bkt.zip"} or re.fullmatch(r"assets/[1-9][0-9]{0,2}\.(png|jpe?g|webp|pdf)", n) or re.fullmatch(r"go/[a-f0-9]{16}\.html", n)):
            raise ValueError("Unexpected ZIP entry: " + n)
        mode = entry.external_attr >> 16
        if stat.S_ISLNK(mode) or (mode and stat.S_IFMT(mode) not in (0, stat.S_IFREG)):
            raise ValueError("Non-regular ZIP entry")
        if entry.file_size > MAX_BYTES or entry.flag_bits & 1:
            raise ValueError("Oversized or encrypted file")
        files[n] = entry
    if not {"index.html", "style.css", "release.json", "release.sig"} <= files.keys() or sum(x.file_size for x in files.values()) > MAX_BYTES or len(files) > 106:
        raise ValueError("Invalid package")
    if files["release.json"].file_size > 32768 or files["release.sig"].file_size > 128:
        raise ValueError("Invalid manifest")
    raw = z.read(files["release.json"])
    manifest = json.loads(raw)
    signature = base64.b64decode(z.read(files["release.sig"]), validate=True)
    if len(signature) != 64: raise ValueError("Invalid signature")
    with tempfile.TemporaryDirectory(prefix="bkt-signature-") as tmp:
        data, sig = pathlib.Path(tmp)/"data", pathlib.Path(tmp)/"signature"
        data.write_bytes(raw); sig.write_bytes(signature)
        subprocess.run(["openssl","pkeyutl","-verify","-pubin","-inkey","/etc/bkt-marketing/public.pem","-rawin","-in",str(data),"-sigfile",str(sig)], check=True, timeout=10, stdout=subprocess.DEVNULL)
    now = int(time.time()*1000)
    issued, expires = manifest.get("issuedAt"), manifest.get("expiresAt")
    if type(issued) is not int or type(expires) is not int or not issued <= now+60000 or not now < expires <= issued+86400000:
        raise ValueError("Expired or invalid lease")
    expected = {n: hashlib.sha256(z.read(f)).hexdigest() for n,f in files.items() if n not in {"release.json","release.sig"}}
    if manifest.get("files") != expected: raise ValueError("Package hash mismatch")
    audience, surface = TARGETS[target]
    if manifest.get("format") != 2 or manifest.get("audience") != audience or manifest.get("surface") != surface:
        raise ValueError("Audience/surface does not match destination")
    if target != "brand-public" and "kit-bkt.zip" in files:
        raise ValueError("Unexpected public kit")
    if target != "bio-public" and any(n.startswith("go/") for n in files):
        raise ValueError("Unexpected links in material package")
    if "kit-bkt.zip" in files and not any(n.startswith("assets/") for n in files):
        raise ValueError("Kit without assets")
    if target == "bio-public" and any(n.startswith("assets/") for n in files):
        raise ValueError("Bio must not contain files")
    return files, manifest

def deploy(package, target, root):
    dest = root / target
    dest.mkdir(parents=True, exist_ok=True, mode=0o755)
    releases = dest / "releases"
    releases.mkdir(exist_ok=True, mode=0o755)
    scanner = shutil.which("clamscan")
    if not scanner:
        raise RuntimeError("Install and update ClamAV before any publication")
    with (dest / ".publish.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        with tempfile.TemporaryDirectory(prefix=".staging-", dir=releases) as tmp, zipfile.ZipFile(package) as z:
            staging = pathlib.Path(tmp)
            files, manifest = safe_names(z, target)
            state = dest / ".lease.json"
            if state.exists() and manifest["issuedAt"] <= json.loads(state.read_text())["issuedAt"]:
                raise ValueError("Replay or older package")
            for name, entry in files.items():
                if name in {"release.json","release.sig"}:
                    continue
                out = staging / name
                out.parent.mkdir(exist_ok=True)
                with z.open(entry) as src, out.open("xb") as dst:
                    shutil.copyfileobj(src, dst, 65536)
                out.chmod(0o644)
            if any(name.startswith("assets/") or name == "kit-bkt.zip" for name in files):
                subprocess.run([scanner, "--recursive", "--infected", str(staging)], check=True, timeout=180)
            revision = uuid.uuid4().hex
            final = releases / revision
            os.rename(staging, final)
            final.chmod(0o755)
            new = dest / (".next-" + revision)
            new.symlink_to(pathlib.Path("releases") / revision)
            # Persist the lease before switching the visible pointer. No unsigned files are served.
            pending = dest / (".lease-"+revision)
            pending.write_text(json.dumps({"issuedAt":manifest["issuedAt"],"expiresAt":manifest["expiresAt"],"release":revision}))
            pending.chmod(0o600)
            os.replace(pending,state)
            os.replace(new, dest / "current")
            print("Published", target, revision)
    # Previous directories are not served by nginx; retain for operational investigation and prune by policy.

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("package", type=pathlib.Path)
    parser.add_argument("target", choices=TARGETS)
    args = parser.parse_args()
    deploy(args.package, args.target, pathlib.Path("/srv/bkt-marketing"))
