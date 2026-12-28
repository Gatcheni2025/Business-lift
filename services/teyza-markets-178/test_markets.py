import tempfile,unittest,markets as m
class TestMarkets(unittest.TestCase):
 def setUp(self):
  temp=tempfile.TemporaryDirectory()
  self.addCleanup(temp.cleanup)
  m.database=temp.name+'/test.db'
  m.init()
  context=m.connect();self.db=context.__enter__();self.addCleanup(context.__exit__,None,None,None)
  self.db.execute("INSERT INTO catalogue VALUES('valid','Opener')")
  self.d=dict(country='BW',product='valid',email='user@example.com',role='shopper',consent='launch178')
 def test_checkout(self):
  for code in m.countries:
   self.assertEqual(m.public(self.db,'country',dict(country=code))['checkout'],code=='ZA')
   with self.assertRaises(ValueError):m.public(self.db,'checkout',dict(country=code))
  with self.assertRaises(ValueError):m.admin(self.db,dict(action='set',country='ZA',browse=False,waitlist=True))
  with self.assertRaises(ValueError):m.admin(self.db,dict(action='set',country='NA',browse=True,waitlist=True,checkout=True))
 def test_join(self):
  for _ in range(2):m.public(self.db,'join',self.d)
  read=lambda:m.admin(self.db,dict(country='BW',action='read'))
  self.assertEqual(len(read()['leads']),1)
  self.assertEqual(read()['products'][0]['wanted'],1)
  m.admin(self.db,dict(action='remove',country='BW',id=read()['leads'][0]['id']))
  self.assertFalse(read()['leads'])
  for changes in [dict(email='bad'),dict(consent=''),dict(product='unknown'),dict(country='ZA')]:
   with self.assertRaises(ValueError):m.public(self.db,'join',dict(self.d,**changes))
  m.admin(self.db,dict(action='set',country='BW',browse=False,waitlist=False))
  with self.assertRaises(ValueError):m.public(self.db,'join',self.d)
 def test_counts(self):
  for event in ['view','basket','view']:m.public(self.db,'demand',dict(country='ZA',product='valid',event=event))
  row=m.admin(self.db,dict(action='read',country='ZA'))['products'][0]
  self.assertEqual((row['views'],row['adds']),(2,1))
  with self.assertRaises(ValueError):m.public(self.db,'demand',dict(country='BW',product='valid',event='basket'))
  with self.assertRaises(ValueError):m.public(self.db,'demand',dict(country='BW',product='invalid',event='view'))
 def test_expired(self):
  self.db.execute("INSERT INTO fx VALUES('BWP',1,'2000-01-01')")
  self.assertNotIn('rate',m.public(self.db,'country',dict(country='BW')))
