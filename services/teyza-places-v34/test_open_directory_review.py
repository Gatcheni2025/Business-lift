import collections, json, pathlib, sqlite3, tempfile, unittest
from build_open_directory import normalize_phone, category, row, SCHEMA
from audit_open_directory import assess, fsq_assessment, coverage, open_snapshot
class DirectoryReview(unittest.TestCase):
    def test_za_phone_formats(self):
        for s in ("082 123 4567","+27 (82) 123-4567","27821234567","0027821234567"):
            self.assertEqual(normalize_phone(s),"+27821234567")
        for s in ("+44 123456789","0821234567 ext 1","+27012345678","123",""):
            self.assertEqual(normalize_phone(s),"")
    def test_schema_v2_category(self):
        self.assertEqual(category("Local Shop",{"primary":"convenience_store","hierarchy":["shopping","convenience_store"]},"convenience_store")[0],"spaza")
        self.assertNotEqual(category("Fuel station",{"primary":"gas_station","hierarchy":["gas_station"],"alternates":["convenience_store"]},"gas_station")[0],"spaza")
        fixture={"id":"test-v2","names":{"primary":"Example Spaza"},"taxonomy":{"primary":"convenience_store","hierarchy":["shopping","convenience_store"]},"basic_category":"convenience_store","coordinates":[31.0,-29.8],"addresses":[{"country":"ZA","region":"ZA-KZN","locality":"KwaMashu"}],"sources":[{"dataset":"synthetic"}],"phones":["0027821234567"]}
        parsed=row(fixture,(30,-31,32,-28),collections.Counter())
        self.assertEqual(parsed[5],"KwaZulu-Natal");self.assertEqual(parsed[10],"+27821234567")
    def test_mall_and_chain_guards(self):
        a=dict(name="Gateway Hardware",latitude=-29.8,longitude=31.0,province="KwaZulu-Natal",category="variety",phone="0821234567",email="",website="https://example.test/")
        b=dict(a,name="Gateway Hair Salon")
        self.assertIsNone(assess(a,b))
        self.assertIsNone(assess(a,dict(a,latitude=-29.81)))
        self.assertIsNone(assess(a,dict(a,province="Gauteng")))
        self.assertTrue(assess(a,dict(a,phone="0027821234567"))["phone_match"])
        self.assertEqual(assess(a,dict(a,phone="0831234567"))["conflicting_fields"],["phone"])
    def test_aggregate_only_readonly_audit(self):
        with tempfile.TemporaryDirectory() as folder:
            path=pathlib.Path(folder)/"fixture.sqlite"
            db=sqlite3.connect(path);db.executescript(SCHEMA.read_text())
            db.execute("INSERT INTO places(id,source_id,name,address,area,province,latitude,longitude,category,types,phone,email,website,source_records) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
              ("ovt_fixture","fixture","Example Salon","Test address","KwaMashu","KwaZulu-Natal",-29.8,31.0,"variety",'["beauty_salon"]',"","","","[]"))
            db.executemany("INSERT INTO metadata VALUES(?,?)",{"schema_version":"2","provider":"overture_maps","country":"ZA","scope":"pilot","release":"synthetic","bounds":"[30,-31,32,-28]","rows":"1"}.items())
            db.commit();db.close()
            db,m=open_snapshot(path)
            try:
                report=coverage(db,m);self.assertEqual(len(report["provinces"]),10);self.assertEqual(report["total"]["rows"],1)
                self.assertEqual(report["locality_labels"][0]["rows"],1)
                self.assertEqual(db.execute("SELECT count(*) FROM place_text WHERE place_text MATCH 'Example'").fetchone()[0],1)
                fsq=dict(fsq_place_id="one",name="Example Salon",latitude=-29.8,longitude=31.0,region="KwaZulu-Natal",country="ZA",date_closed=None,tel="0821234567",email="fixture@example.test",website=None,fsq_category_labels=["Business > Beauty Salon"],unresolved_flags=[])
                result=fsq_assessment(db,m,[fsq])
                self.assertEqual(result["provinces"][0]["potential_additional_phone"],1)
                self.assertEqual(result["provinces"][0]["potential_additional_email"],1)
                result=fsq_assessment(db,m,[fsq,dict(fsq,fsq_place_id="two")])
                self.assertEqual(result["provinces"][0]["ambiguous_review"],2)
                self.assertNotIn("potential_additional_email",result["provinces"][0])
                self.assertNotIn("fixture@example.test",json.dumps(result))
                with self.assertRaises(sqlite3.OperationalError): db.execute("DELETE FROM places")
            finally: db.close()
if __name__=="__main__": unittest.main()
