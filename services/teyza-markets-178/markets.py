"""Teyza market preferences, anonymous daily demand totals and opt-in launch requests."""
import datetime as dt, json, re, sqlite3, threading, time, urllib.request, os, contextlib, hmac, math
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
countries=json.loads(Path(__file__).with_name('countries.json').read_text())
database=os.environ.get('MARKET_DB','/var/lib/teyza-markets178/markets.db')
today=lambda: dt.datetime.now(dt.timezone.utc).date()
def require(ok):
    if not ok: raise ValueError()
@contextlib.contextmanager
def connect():
    with contextlib.closing(sqlite3.connect(database,timeout=5)) as db:
        db.row_factory=sqlite3.Row
        with db: yield db
def init():
    with connect() as db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS market(country TEXT PRIMARY KEY,browse INTEGER DEFAULT 1,waitlist INTEGER DEFAULT 1);
        CREATE TABLE IF NOT EXISTS interest(id INTEGER PRIMARY KEY AUTOINCREMENT,country TEXT,email TEXT,role TEXT,product TEXT,created TEXT,consent TEXT,UNIQUE(country,email,role,product));
        CREATE TABLE IF NOT EXISTS demand(country TEXT,product TEXT,day TEXT,event TEXT,n INTEGER,PRIMARY KEY(country,product,day,event));
        CREATE TABLE IF NOT EXISTS catalogue(product TEXT PRIMARY KEY,title TEXT);
        CREATE TABLE IF NOT EXISTS fx(currency TEXT PRIMARY KEY,rate REAL,date TEXT);
        """)
        db.executemany('INSERT OR IGNORE INTO market VALUES(?,1,?)',[(c,int(c!='ZA')) for c in countries])
def get(url):
    with urllib.request.urlopen(url,timeout=12) as f:
        require(f.url.startswith('https://'))
        return json.loads(f.read(10000000))
def refresh_catalogue():
    feed=get('https://teyza.co.za/api/gadgetgyz-catalogue-v1.json')
    require(feed['currency']=='ZAR' and feed['scope']=='gadgetgyz_domestic_browse')
    rows=[(p['id'],p['title'][:240]) for p in feed['entries'] if p['published'] is True and re.fullmatch('[a-f0-9]{64}',p['id'])]
    require(rows)
    with connect() as db:
        db.executemany('INSERT OR REPLACE INTO catalogue VALUES(?,?)',rows)
def refresh_rates():
    rows=get('https://api.frankfurter.dev/v2/rates?base=ZAR')
    rates=[(x['quote'],x['rate'],x['date']) for x in rows if x['base']=='ZAR' and
           x['quote'] in {m[1] for m in countries.values()} and math.isfinite(x['rate']) and x['rate']>0 and
           0<=(today()-dt.date.fromisoformat(x['date'])).days<5]
    require(rates)
    with connect() as db: db.executemany('INSERT OR REPLACE INTO fx VALUES(?,?,?)',rates)
def maintain():
    i=0
    while True:
        for fn in ([refresh_catalogue,refresh_rates] if i%24==0 else [refresh_catalogue]):
            try: fn()
            except Exception as error: print('Refresh unavailable:',fn.__name__,type(error).__name__,getattr(error,'code',''),flush=True)
        with connect() as db:
            db.execute("DELETE FROM interest WHERE created<=date('now','-12 months')")
            db.execute("DELETE FROM demand WHERE day<date('now','-90 days')")
            i+=bool(db.execute('SELECT 1 FROM fx LIMIT 1').fetchone())
        time.sleep(900 if i else 12)
def public(db,path,d):
    c=d.get('country')
    require(c in countries)
    row=db.execute('SELECT * FROM market WHERE country=?',(c,)).fetchone()
    cur=countries[c][1]
    if path=='country':
        require(set(d)=={'country'})
        fx=db.execute("SELECT date,rate FROM fx WHERE currency=? AND date BETWEEN date('now','-4 days') AND date('now')",(cur,)).fetchone()
        return dict(country=c,currency=cur,browse=bool(row['browse']),waitlist=bool(row['waitlist']),checkout=c=='ZA',**(dict(fx) if fx else {}))
    p=d.get('product','')
    if p:
        require(type(p)==str and db.execute('SELECT 1 FROM catalogue WHERE product=?',(p,)).fetchone())
    if path=='demand':
        require(set(d)=={'country','product','event'} and p and row['browse'])
        event=d['event']
        require(event=='view' or (event=='basket' and c=='ZA'))
        db.execute("INSERT INTO demand VALUES(?,?,date('now'),?,1) ON CONFLICT(country,product,day,event) DO UPDATE SET n=n+1",(c,p,event))
    elif path=='join':
        require(c!='ZA' and row['waitlist'] and type(p)==str and (not p or row['browse']))
        require(set(d)-{'product'}=={'country','role','email','consent'} and d['consent']=='launch178' and d['role'] in ('business','shopper'))
        email=d['email'].strip().lower()
        require(len(email)<=254 and re.fullmatch(r"[a-z0-9_][a-z0-9_.+'-]*@[a-z0-9.-]+\.[a-z]{2,}",email))
        db.execute("INSERT OR IGNORE INTO interest(country,email,role,product,created,consent) VALUES(?,?,?,?,date('now'),?)",(c,email,d['role'],p,d['consent']))
    else: raise ValueError()
    return {}
def admin(db,d):
    c=d.get('country','ZA')
    require(c in countries)
    if d.get('action')=='set':
        require(c!='ZA' and set(d)=={'country','action','browse','waitlist'} and all(type(d[k])==bool for k in ('browse','waitlist')))
        db.execute('UPDATE market SET browse=?,waitlist=? WHERE country=?',(d['browse'],d['waitlist'],c))
    elif d.get('action')=='remove':
        require(type(d['id'])==int and c!='ZA')
        db.execute('DELETE FROM interest WHERE id=? AND country=?',(d['id'],c))
    else: require(d.get('action')=='read')
    rows=lambda q,*args:[dict(x) for x in db.execute(q,args)]
    markets=rows("""SELECT m.*, (SELECT COUNT(DISTINCT email) FROM interest WHERE country=m.country) AS signups,
    (SELECT COALESCE(sum(n),0) FROM demand WHERE country=m.country AND event='view' AND day>=date('now','-29 days')) AS views
    FROM market m ORDER BY signups DESC,views DESC,country""")
    for m in markets: m['name'],m['currency']=countries[m['country']]
    products=rows("""WITH counts AS (
    SELECT product,sum(CASE WHEN event='view' THEN n ELSE 0 END) AS views,sum(CASE WHEN event='basket' THEN n ELSE 0 END) AS adds,0 AS wanted
    FROM demand WHERE country=? AND day>=date('now','-29 days') GROUP BY product
    UNION ALL SELECT product,0,0,count(DISTINCT email) FROM interest WHERE country=? AND product!='' AND created>=date('now','-29 days') GROUP BY product)
    SELECT title,sum(views) AS views,sum(adds) AS adds,sum(wanted) AS wanted FROM counts JOIN catalogue USING(product)
    GROUP BY product ORDER BY wanted DESC,adds DESC,views DESC LIMIT 40""",c,c)
    offset=d.get('offset',0)
    require(type(offset)==int and 0<=offset<=10000000)
    leads=rows("""SELECT id,email,role,created,title FROM interest LEFT JOIN catalogue USING(product)
    WHERE country=? ORDER BY id DESC LIMIT 50 OFFSET ?""",c,offset)
    return dict(markets=markets,products=products,leads=leads)
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def setup(self):
        super().setup()
        self.connection.settimeout(8)
    def reply(self,status,data):
        encoded=json.dumps(data,allow_nan=False).encode()
        self.send_response(status)
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Type','application/json')
        self.send_header('Content-Length',str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)
    def do_GET(self):
        if self.path!='/api/markets178/health':return self.reply(404,{})
        with connect() as db:
            self.reply(200,dict(schema=178,checkoutCountries=['ZA'],products=db.execute('SELECT count(*) FROM catalogue').fetchone()[0],
              currencies=[r[0] for r in db.execute("SELECT currency FROM fx WHERE date>=date('now','-4 days')")]))
    def do_POST(self):
        try:
            size=int(self.headers.get('Content-Length','0'))
            require(0<size<=2048 and self.headers.get_content_type()=='application/json')
            d=json.loads(self.rfile.read(size))
            require(isinstance(d,dict))
            with connect() as db:
                if self.path=='/internal/markets':
                    if not hmac.compare_digest(self.headers.get('X-Markets-Key',''),key):return self.reply(403,{})
                    result=admin(db,d)
                else:
                    require(self.path in ['/api/markets178/'+p for p in ('country','join','demand')])
                    result=public(db,self.path.split('/')[-1],d)
            self.reply(200,{'ok':True,**result})
        except (KeyError,ValueError,AttributeError,TypeError,OverflowError):self.reply(400,{'ok':False})
        except Exception:self.reply(503,{'ok':False})
if __name__=='__main__':
    os.umask(0o077)
    key=Path(os.environ['CREDENTIALS_DIRECTORY'],'market.key').read_text().strip()
    require(len(key)==64)
    init()
    threading.Thread(target=maintain,daemon=True).start()
    ThreadingHTTPServer(('127.0.0.1',int(os.environ['MARKET_PORT'])),Handler).serve_forever()
