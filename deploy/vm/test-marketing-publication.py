#!/usr/bin/env python3
"""Integration suite: real signatures, exact files, revocation, lease gate, replay, failure and audience."""
import argparse,base64,hashlib,importlib.util,json,pathlib,subprocess,tempfile,time,unittest,zipfile, threading, urllib.request, urllib.error
DIR=pathlib.Path(__file__).resolve().parent
def module(name,file):
    spec=importlib.util.spec_from_file_location(name,DIR/file);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
pub=module("bkt_publish","publish-marketing.py");gate=module("bkt_gate","marketing-lease.py")
NODE=False
def node(code,*args): return subprocess.check_output(["node","-e",code,*map(str,args)])
def now(): return int(time.time()*1000)
class PublicationTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=pathlib.Path(self.tmp.name);self.private=self.root/"key.pem";self.public=self.root/"public.pem";self.packet=self.root/"packet.zip"
        if NODE:
            node("const c=require('crypto'),f=require('fs');const k=c.generateKeyPairSync('ed25519');f.writeFileSync(process.argv[1],k.privateKey.export({type:'pkcs8',format:'pem'}));f.writeFileSync(process.argv[2],k.publicKey.export({type:'spki',format:'pem'}))",self.private,self.public)
        else:
            subprocess.run(["openssl","genpkey","-algorithm","ED25519","-out",str(self.private)],check=True,stdout=subprocess.DEVNULL)
            subprocess.run(["openssl","pkey","-in",str(self.private),"-pubout","-out",str(self.public)],check=True,stdout=subprocess.DEVNULL)
    def tearDown(self): self.tmp.cleanup()
    def sign(self,raw):
        path=self.root/"manifest";path.write_bytes(raw)
        if NODE:return node("const c=require('crypto'),f=require('fs');process.stdout.write(c.sign(null,f.readFileSync(process.argv[1]),f.readFileSync(process.argv[2])))",path,self.private)
        return subprocess.check_output(["openssl","pkeyutl","-sign","-inkey",str(self.private),"-rawin","-in",str(path)])
    def verify(self,raw,sig,key):
        if not NODE:return pub.verify_signature(raw,sig,key)
        data=self.root/"verify.msg";signature=self.root/"verify.sig";data.write_bytes(raw);signature.write_bytes(sig)
        node("const c=require('crypto'),f=require('fs');if(!c.verify(null,f.readFileSync(process.argv[1]),f.readFileSync(process.argv[2]),f.readFileSync(process.argv[3])))process.exit(1)",data,key,signature)
    def make(self,seq=1,gen=1,kind="publish",target="brand-public",files=None,expire=None,tamper=False,extra=None):
        if files is None:files={"index.html":b"approved","style.css":b""} if kind=="publish" else {}
        aud,surface=pub.TARGETS[target];issued=now()
        manifest={"format":3,"target":target,"audience":aud,"surface":surface,"kind":kind,"sequence":seq,"generation":gen,"issuedAt":issued,"expiresAt":expire if expire is not None else issued+300000,"files":{k:hashlib.sha256(v).hexdigest() for k,v in files.items()}}
        raw=json.dumps(manifest,separators=(",",":")).encode();sig=self.sign(raw)
        if tamper:raw=raw.replace(b'"generation":1',b'"generation":9')
        with zipfile.ZipFile(self.packet,"w") as z:
            for k,v in files.items():z.writestr(k,v)
            if extra:z.writestr(*extra)
            z.writestr("release.json",raw);z.writestr("release.sig",base64.b64encode(sig))
        return self.packet
    def deliver(self,target="brand-public",scan=lambda _:None):
        pub.deploy(self.packet,target,self.root,self.public,self.verify,scan)
    def test_publish_renew_withdraw_replay_and_rebuild(self):
        self.make();self.deliver();self.assertTrue(gate.valid_lease(self.root,"brand-public"))
        path=self.root/"brand-public"/"current"/"index.html";self.assertEqual(path.read_bytes(),b"approved")
        self.make(2,1,"renew");self.deliver();self.assertTrue(gate.valid_lease(self.root,"brand-public"))
        self.make(3,2,"withdraw");self.deliver();self.assertFalse(gate.valid_lease(self.root,"brand-public"));self.assertFalse(path.exists())
        self.make(2,1);self.assertRaises(ValueError,self.deliver)
        self.make(4,1);self.assertRaises(ValueError,self.deliver)
        self.make(4,2,files={"index.html":b"remaining","style.css":b""});self.deliver();self.assertEqual(path.read_bytes(),b"remaining")
        self.assertFalse(gate.valid_lease(self.root,"brand-public",now()+301000))
    def test_invalid_signature_cross_audience_and_traversal(self):
        self.make(tamper=True);self.assertRaises(subprocess.CalledProcessError,self.deliver)
        self.make(target="brand-staff");self.assertRaises(ValueError,self.deliver)
        self.make(extra=("../escape",b"bad"));self.assertRaises(ValueError,self.deliver)
        self.make(expire=now()-1000);self.assertRaises(ValueError,self.deliver)
        self.make(extra=("assets/1.pdf",b"unsigned file"));self.assertRaises(ValueError,self.deliver)
        self.assertFalse(gate.valid_lease(self.root,"brand-public"))
    def test_bio_signed_image_only_and_scanned(self):
        target="bio-public"
        files={"index.html":b"approved","style.css":b"","assets/1.jpg":b"\xff\xd8\xff\xe0"}
        self.make(target=target,files=files);scanned=[]
        self.deliver(target,scan=lambda path:scanned.append(path))
        self.assertTrue(scanned);self.assertTrue(gate.valid_lease(self.root,target))
        for bad in ("assets/1.pdf","assets/1.jpg"):
            self.make(seq=2,target=target,files={"index.html":b"approved","style.css":b"",bad:b"%PDF-1.7"})
            self.assertRaises(ValueError,lambda:self.deliver(target))
    def test_renew_missing_and_scanner_failure(self):
        self.make(1,1,"renew");self.assertRaises(ValueError,self.deliver)
        self.make(2,1,files={"index.html":b"approved","style.css":b"","assets/1.pdf":b"unsafe"})
        def fail(_): raise RuntimeError("scanner unavailable")
        self.assertRaises(RuntimeError,lambda:self.deliver(scan=fail));self.assertFalse(gate.valid_lease(self.root,"brand-public"))
        self.make(3,1,"withdraw");self.deliver(scan=fail);self.assertFalse(gate.valid_lease(self.root,"brand-public"))
    def test_access_handler_without_socket(self):
        gate.ROOT=self.root
        class Request:
            path="/brand-public"
            def send_response(self,code):self.status=code
            def end_headers(self):pass
        req=Request();gate.Handler.do_GET(req);self.assertEqual(req.status,403)
        self.make();self.deliver();gate.Handler.do_GET(req);self.assertEqual(req.status,204)
        self.make(2,2,"withdraw");self.deliver();gate.Handler.do_GET(req);self.assertEqual(req.status,403)
    def test_emergency_stop_blocks_renew_and_publication(self):
        self.make();self.deliver();(self.root/"brand-public"/".emergency-stop").touch()
        self.assertFalse(gate.valid_lease(self.root,"brand-public"))
        self.make(2,1,"renew");self.assertRaises(ValueError,self.deliver)
        self.make(3,2);self.assertRaises(ValueError,self.deliver)
        self.make(4,2,"withdraw");self.deliver()
        (self.root/"brand-public"/".emergency-stop").unlink()
        self.make(5,2);self.deliver();self.assertTrue(gate.valid_lease(self.root,"brand-public"))
    def test_http_gate_fails_closed(self):
        gate.ROOT=self.root
        try: server=gate.ThreadingHTTPServer(("127.0.0.1",0),gate.Handler)
        except PermissionError:
            if NODE: self.skipTest("Local sandbox cannot bind a socket; CI runs real HTTP")
            raise
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        try:
            url="http://127.0.0.1:"+str(server.server_port)+"/brand-public"
            with self.assertRaises(urllib.error.HTTPError) as ex:urllib.request.urlopen(url,timeout=2)
            self.assertEqual(ex.exception.code,403)
            self.make();self.deliver()
            with urllib.request.urlopen(url,timeout=2) as r:self.assertEqual(r.status,204)
            self.make(2,2,"withdraw");self.deliver()
            with self.assertRaises(urllib.error.HTTPError) as ex:urllib.request.urlopen(url,timeout=2)
            self.assertEqual(ex.exception.code,403)
        finally:server.shutdown();server.server_close();thread.join()
if __name__=="__main__":
    parser=argparse.ArgumentParser();parser.add_argument("--node-verifier",action="store_true");args=parser.parse_args();NODE=args.node_verifier
    unittest.main(argv=["test-marketing-publication.py"],verbosity=2)
