#!/usr/bin/env python3
"""Forced SSH command, restricted to three signed packet destinations; never invokes a shell."""
import os,pathlib,signal,subprocess,sys,tempfile
MAX_BYTES=64*1024*1024
TARGETS={"brand-public","brand-staff","bio-public"}
def main():
    command=os.environ.get("SSH_ORIGINAL_COMMAND","").split()
    if len(command)!=2 or command[0]!="publish" or command[1] not in TARGETS: return 64
    signal.alarm(85)
    with tempfile.TemporaryDirectory(prefix="bkt-receive-") as tmp:
        packet=pathlib.Path(tmp)/"command.zip"
        total=0
        with packet.open("xb") as out:
            while True:
                data=sys.stdin.buffer.read(65536)
                if not data: break
                total+=len(data)
                if total>MAX_BYTES: return 65
                out.write(data)
        if not total: return 65
        completed=subprocess.run(["/usr/bin/python3","/usr/local/lib/bkt-marketing/publish-marketing.py",str(packet),command[1]],timeout=75,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        return completed.returncode
if __name__=="__main__":
    try: sys.exit(main())
    except (OSError,ValueError,subprocess.SubprocessError): sys.exit(1)
