#!/usr/bin/env python3
import importlib.util
import sqlite3
import unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location("lookup",Path(__file__).with_name("resolve-approved-business-addresses.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class AddressTests(unittest.TestCase):
    def setUp(self):
        self.db=sqlite3.connect(":memory:")
        self.db.executescript("""CREATE TABLE places(name,address,area,province,latitude,longitude);
            CREATE VIRTUAL TABLE place_text USING fts5(address);""")
        rows=[
            ("Fixture matching shop","7 Example Drive, Example suburb","Example suburb","KwaZulu-Natal",-29.8,30.9),
            ("Other street number","17 Example Drive, Example suburb","Example suburb","KwaZulu-Natal",-29.81,30.9),
            ("Wrong suburb","7 Example Drive, Other suburb","Other suburb","Gauteng",-26.1,28.1),
            ("Different street","7 Example Road, Example suburb","Example suburb","KwaZulu-Natal",-29.82,30.9),
        ]
        self.db.executemany("INSERT INTO places VALUES(?,?,?,?,?,?)",rows)
        self.db.execute("INSERT INTO place_text(rowid,address) SELECT rowid,address FROM places")
    def tearDown(self):self.db.close()
    def test_exact_street_and_locality(self):
        result=m.candidates(self.db,{"address":"7 Example Dr,","area":"Example suburb","city":"Fixture city","province":"KwaZulu-Natal"})
        self.assertEqual(len(result),1)
        self.assertEqual(result[0]["name"],"Fixture matching shop")
        self.assertFalse(result[0]["provinceConflict"])
    def test_no_street_number_or_wrong_locality(self):
        self.assertEqual(m.candidates(self.db,{"address":"Example Drive","area":"Example suburb"}),[])
        self.assertEqual(m.candidates(self.db,{"address":"7 Example Drive","area":"Unknown locality"}),[])
    def test_province_conflict_flag(self):
        result=m.candidates(self.db,{"address":"7 Example Drive","area":"Example suburb","province":"Gauteng"})
        self.assertTrue(result[0]["provinceConflict"])
    def test_address_format(self):
        self.assertEqual(m.saved_address({"address":"7 Example Dr,","area":"Example suburb","city":"Fixture city"}),"7 Example Dr, Example suburb, Fixture city, South Africa")
if __name__=="__main__":unittest.main()
