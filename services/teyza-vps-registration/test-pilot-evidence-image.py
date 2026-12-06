import importlib.util
import io
from pathlib import Path
import unittest
from PIL import Image, PngImagePlugin

spec=importlib.util.spec_from_file_location('worker',Path(__file__).with_name('pilot-evidence-image.py'))
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
class EvidenceImageTests(unittest.TestCase):
    def fixture(self,format='PNG',size=(400,480)):
        im=Image.new('RGB',size,(200,220,230))
        out=io.BytesIO()
        if format=='PNG':
            meta=PngImagePlugin.PngInfo()
            meta.add_text('Private','synthetic hidden metadata')
            im.save(out,format=format,pnginfo=meta)
        else:
            exif=Image.Exif();exif[270]='synthetic hidden metadata'
            im.save(out,format=format,exif=exif)
        return out.getvalue()
    def test_both_formats_are_scanned_twice_and_metadata_is_discarded(self):
        for fmt,mime in [('PNG','image/png'),('JPEG','image/jpeg')]:
            scanned=[]
            image=self.fixture(fmt)
            result=m.normalize(image,mime,lambda data:scanned.append(data) or True)
            self.assertEqual(scanned,[image,result])
            self.assertNotIn(b'synthetic hidden metadata',result)
            with Image.open(io.BytesIO(result)) as im:
                self.assertEqual(im.format,'JPEG')
                self.assertEqual(im.size,(400,480))
                self.assertEqual(len(im.getexif()),0)
                self.assertNotIn('icc_profile',im.info)
    def test_mismatch_size_corruption_and_scanner_failure(self):
        im=self.fixture()
        for raw,mime in [(im,'image/jpeg'),(b'not image','image/png'),
                         (self.fixture(size=(10,10)),'image/png'),
                         (im[:40],'image/png'),(b'x'*(m.MAX_BYTES+1),'image/png')]:
            with self.assertRaises(m.EvidenceError):
                m.normalize(raw,mime,lambda _:True)
        for result in (False,None):
            with self.assertRaises(m.EvidenceError):
                m.normalize(im,'image/png',lambda _:result)
        calls=[]
        with self.assertRaises(m.EvidenceError):
            m.normalize(im,'image/png',lambda _:calls.append(1) or len(calls)==1)
        self.assertEqual(len(calls),2)
    def test_missing_scanner_never_accepts(self):
        with self.assertRaisesRegex(m.EvidenceError,'SCANNER_UNAVAILABLE'):
            m.scan_local('/nonexistent/clamd.sock',self.fixture())
if __name__=='__main__':unittest.main()
