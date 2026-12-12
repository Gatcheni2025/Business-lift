import importlib.util
from pathlib import Path
import hashlib
import json
import tempfile
import unittest
import zipfile

spec=importlib.util.spec_from_file_location("publish",Path(__file__).with_name("publish-referral-apk.py"))
p=importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)

class DirectInstall(unittest.TestCase):
    def test_pinned_archive_and_package(self):
        with tempfile.TemporaryDirectory() as d:
            d=Path(d);artifact=d/"artifact.zip";stage=d/"verified.apk"
            binary=b"A"*1000000
            sha=hashlib.sha256(binary).hexdigest()
            commit="a"*40
            manifest={"platform":"android","signing":"signed","commit":commit,"version":p.VERSION,
                "releasePurpose":"commerce_qa_only","applicationId":p.PACKAGE,"apkAlignment16KiBChecked":True,
                "androidStoreVerification":{"applicationId":p.PACKAGE,"versionName":p.VERSION.split("+")[0],
                "versionCode":int(p.VERSION.split("+")[1]),"certificateSha256":"b"*64},
                "sha256":{p.APK_NAME:sha}}
            with zipfile.ZipFile(artifact,"w") as z:
                z.writestr(p.APK_NAME,binary)
                z.writestr("release-manifest.json",json.dumps(manifest))
            self.assertEqual(p.validate_archive(artifact,p.sha(artifact),commit,stage),("b"*64,sha))
            with self.assertRaises(RuntimeError):p.validate_archive(artifact,"0"*64,commit,stage)
            with self.assertRaises(RuntimeError):p.validate_archive(artifact,p.sha(artifact),"c"*40,stage)
            manifest["androidStoreVerification"]["applicationId"]="other.app"
            with zipfile.ZipFile(artifact,"w") as z:
                z.writestr(p.APK_NAME,binary);z.writestr("release-manifest.json",json.dumps(manifest))
            with self.assertRaises(RuntimeError):p.validate_archive(artifact,p.sha(artifact),commit,stage)

    def test_exact_routes_and_certificate(self):
        config=b"server {\n location = /referral.html { return 200; }\n location = /api/commerce/v1 { return 401; }\n}"
        changed=p.candidate_proxy(config,Path("/opt/teyza-referrals"))
        self.assertIn(b"location = /referrals.html",changed)
        self.assertIn(b"return 302 /referral.html$is_args$args;",changed)
        self.assertIn(b"location = /app/teyza.apk",changed)
        self.assertIn(b"location = /.well-known/assetlinks.json",changed)
        self.assertIn(b'application/vnd.android.package-archive',changed)
        self.assertIn(b"location = /api/commerce/v1 { return 401; }",changed)
        self.assertEqual(p.fingerprint("ab"*32),":".join(["AB"]*32))
        with self.assertRaises(RuntimeError):p.candidate_proxy(changed,Path("/opt/teyza-referrals"))
        with self.assertRaises(RuntimeError):p.fingerprint("bad")

if __name__=="__main__":unittest.main()
