#!/usr/bin/env python3
"""Deploy an approved static Marketing Studio ZIP; no access to the RevOps API or database."""
import argparse, fcntl, json, os, pathlib, re, shutil, stat, subprocess, tempfile, uuid, zipfile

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
        if entry.is_dir() or n in files or not (n in {"index.html", "style.css", "release.json", "kit-bkt.zip"} or re.fullmatch(r"assets/[1-9][0-9]{0,2}\.(png|jpe?g|webp|pdf)", n) or re.fullmatch(r"go/[a-f0-9]{16}\.html", n)):
            raise ValueError("Unexpected ZIP entry: " + n)
        mode = entry.external_attr >> 16
        if stat.S_ISLNK(mode) or (mode and stat.S_IFMT(mode) not in (0, stat.S_IFREG)):
            raise ValueError("Non-regular ZIP entry")
        if entry.file_size > MAX_BYTES or entry.flag_bits & 1:
            raise ValueError("Oversized or encrypted file")
        files[n] = entry
    if not {"index.html", "style.css", "release.json"} <= files.keys() or sum(x.file_size for x in files.values()) > MAX_BYTES or len(files) > 105:
        raise ValueError("Invalid package")
    if files["release.json"].file_size > 1024:
        raise ValueError("Invalid manifest")
    manifest = json.loads(z.read(files["release.json"]))
    audience, surface = TARGETS[target]
    if manifest != {"format": 1, "audience": audience, "surface": surface}:
        raise ValueError("Audience/surface does not match destination")
    if target != "brand-public" and "kit-bkt.zip" in files:
        raise ValueError("Unexpected public kit")
    if target != "bio-public" and any(n.startswith("go/") for n in files):
        raise ValueError("Unexpected links in material package")
    if "kit-bkt.zip" in files and not any(n.startswith("assets/") for n in files):
        raise ValueError("Kit without assets")
    if target == "bio-public" and any(n.startswith("assets/") for n in files):
        raise ValueError("Bio must not contain files")
    return files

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
            files = safe_names(z, target)
            for name, entry in files.items():
                if name == "release.json":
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
            os.replace(new, dest / "current")
            print("Published", target, revision)
    # Previous directories are not served by nginx; retain for operational investigation and prune by policy.

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("package", type=pathlib.Path)
    parser.add_argument("target", choices=TARGETS)
    args = parser.parse_args()
    deploy(args.package, args.target, pathlib.Path("/srv/bkt-marketing"))
