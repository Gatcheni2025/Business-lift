import importlib.util
from pathlib import Path
import unittest
import struct
from unittest.mock import patch,MagicMock
p=Path(__file__).resolve().parent/"install-public-business-photos.py"
s=importlib.util.spec_from_file_location("photos",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class PhotoTests(unittest.TestCase):
    def test_route_only_augments_existing_read_only_directory(self):
        old=b"server {\n    location = /api/registration/v1/approved-listings { limit_req zone=teyza_approved_listings; proxy_pass http://127.0.0.1:8794; }\n}\n"
        new=m.candidate(old)
        self.assertEqual(m.candidate(new),new)
        self.assertIn(b'proxy_set_header Authorization "";',new)
        self.assertIn(b'proxy_set_header Cookie "";',new)
        self.assertIn(b'limit_except GET { deny all; }',new)
        with self.assertRaises(RuntimeError):m.candidate(old.replace(b"8794",b"18792"))
    def test_upload_is_real_image_only(self):
        self.assertEqual(m.photo_type(b'\xff\xd8\xffrest'),1)
        self.assertEqual(m.photo_type(b'\x89PNG\r\n\x1a\nrest'),2)
        with self.assertRaises(RuntimeError):m.photo_type(b'PDF or ID document')
    def test_scanner_framing_and_reject_truncation(self):
        data=b'\xff\xd8\xff'+b'x'*150+b'\xff\xd9'
        sock=MagicMock();sock.recv.side_effect=[struct.pack(">I",len(data)),data,b'']
        stat=MagicMock(st_mode=0o140660,st_uid=0)
        with patch.object(m.Path,"lstat",return_value=stat),patch.object(m.socket,"socket") as connect:
            connect.return_value.__enter__.return_value=sock
            self.assertEqual(m.scan(data),data)
            sock.sendall.assert_called_once_with(struct.pack(">BI",1,len(data))+data)
        sock.recv.side_effect=[b'']
        with self.assertRaises(RuntimeError):m.exact(sock,4)
    def test_safe_audit_literal(self):
        self.assertEqual(m.literal("Owner's image"),"'Owner''s image'")
        with self.assertRaises(RuntimeError):m.literal("a\0b")
if __name__=="__main__":unittest.main()
