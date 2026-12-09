#!/usr/bin/env python3
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch
p=Path(__file__).resolve()
spec=importlib.util.spec_from_file_location("release",p.with_name("install-independent-admin-ads.py"))
release=importlib.util.module_from_spec(spec);spec.loader.exec_module(release)
class ReleaseTest(unittest.TestCase):
    def test_pins_and_sql_replacements(self):
        root=p.parents[2]
        for k,(path,pin) in release.PINS.items():
            self.assertEqual(release.blob((root/path).read_bytes()),pin,k)
        data={k:(root/v[0]).read_bytes() for k,v in release.PINS.items()}
        for sig,key in release.REPLACED.items():
            self.assertNotEqual(release.function_hash(data["sql"],sig),release.function_hash(data[key],sig))
        self.assertIn(b"ALTER COLUMN registration_id DROP NOT NULL",data["sql"])
        self.assertIn(b"admin_ad_advertiser_choice",data["sql"])
        self.assertIn(b"BEGIN;",data["sql"])
        self.assertTrue(data["sql"].strip().endswith(b"COMMIT;"))
    def test_bundle_gateway_and_index(self):
        root=p.parents[2]
        old=(root/"services/teyza-vps-registration/commerce/admin-ad-navigation-ui-v4.js").read_bytes()
        ui=(root/release.PINS["ui"][0]).read_bytes()
        shell=b"function isVerificationAdmin(){return !!token&&identity?.role==='admin'&&identity.scope==='full';}\n"
        self.assertEqual(release.bundle_candidate(shell+old,ui),shell+ui)
        with self.assertRaises(RuntimeError):release.bundle_candidate(shell+old+b"bad",ui)
        g=b"'"+release.OLD_ROUTE+b"':['"+release.OLD_ASSET.encode()+b"','text/javascript; charset=utf-8']"
        mapped=release.gateway_candidate(g)
        self.assertIn(release.OLD_ROUTE,mapped);self.assertIn(release.NEW_ROUTE,mapped)
        self.assertEqual(release.gateway_candidate(mapped),mapped)
        html=b'<section id="advertising-studio"></section><script src="'+release.OLD_ROUTE+b'"></script>'
        page=release.index_candidate(html)
        self.assertIn(release.NEW_ROUTE,page);self.assertNotIn(release.OLD_ROUTE,page)
        self.assertEqual(release.index_candidate(page),page)
        with self.assertRaises(RuntimeError):release.index_candidate(b"<html></html>")
    def test_existing_source_guards(self):
        for pin in release.OLD_ASSETS.values():self.assertRegex(pin,r"^[0-9a-f]{40}$")
        with self.assertRaises(RuntimeError):release.one(b"foofoo",b"foo",b"bar")
if __name__=="__main__":unittest.main()
