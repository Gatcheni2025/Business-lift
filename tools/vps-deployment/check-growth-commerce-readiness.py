#!/usr/bin/env python3
"""Read-only growth acceptance: public endpoints only. No tokens or charge calls."""
import json, math, urllib.parse, urllib.request, urllib.error
MOBILE="https://us-central1-business-lift-3c19c.cloudfunctions.net/teyzaMobile"
BASE="https://teyza.co.za"
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None
opener=urllib.request.build_opener(NoRedirect())
def read(url,parse=True):
    try:
        request=urllib.request.Request(url,headers={"Accept":"application/json" if parse else "text/html","User-Agent":"Teyza-Growth-ReadOnly/1.0"})
        with opener.open(request,timeout=20) as r:
            if not parse:return r.status,None
            b=r.read(4000001)
            if len(b)>4000000:raise ValueError("Oversize response")
            return r.status,json.loads(b)
    except urllib.error.HTTPError as e:return e.code,None
    except Exception as e:
        print("Transport:",type(e).__name__)
        return 0,None
def report(label,value):
    print(label+":",json.dumps(value,separators=(",",":")))
def run():
    status,h=read(MOBILE)
    report("Legacy merchant health HTTP",status)
    flags=("ok","version","subscriptionMonthlyCents","promotionSevenDaysCents","sellerPaystackNewCheckoutDisabled","paystackCheckoutAvailable","paystackRolloutMode","sellerMembershipBillingMode","shopperAdsWebPaystackEnabled","shopperAdsSevenDays","approvalRequired","physicalGoodsPaystack","sellerOnlineShoppingControls","onlineOrderPaymentReadiness","automaticProductPublication")
    if isinstance(h,dict):
        for k in flags:
            x=h.get(k)
            report(k,x if isinstance(x,(str,bool,int,float)) and len(str(x))<=80 else None)
    else:report("Legacy merchant health","Unavailable")
    for path in ("/business-growth.html","/js/business-growth.mjs","/js/business-growth-auth.mjs","/pay/","/ads/"):
        code,_=read(BASE+path,False);report(path+" HTTP",code)
    # Fixed public Durban reference coordinates; never an individual user's GPS.
    lat,lon=-29.7402,30.9920
    code,ads=read(MOBILE+"?"+urllib.parse.urlencode({"featuredAds":"1","latitude":lat,"longitude":lon}))
    report("Published advertising feed HTTP",code)
    report("Published sponsored ads at reference location",len(ads["ads"]) if isinstance(ads,dict) and ads.get("ok") is True and isinstance(ads.get("ads"),list) else None)
    code,cat=read(MOBILE+"?publicShops=1")
    report("Public merchant catalogue HTTP",code)
    if isinstance(cat,dict) and cat.get("ok") is True and isinstance(cat.get("entries"),list):
        rows=[s for s in cat["entries"] if isinstance(s,dict) and s.get("identityVerified") is True and s.get("approvalStatus")=="approved" and s.get("status")=="active" and s.get("sellerUid")==s.get("id")]
        def distance(s):
            a,b=s.get("latitude"),s.get("longitude")
            if type(a) not in (int,float) or type(b) not in (int,float) or not math.isfinite(a) or not math.isfinite(b) or not (-35<=a<=-22 and 16<=b<=34):return None
            x,y=math.radians(a-lat),math.radians(b-lon)
            z=math.sin(x/2)**2+math.cos(math.radians(lat))*math.cos(math.radians(a))*math.sin(y/2)**2
            return 6371*2*math.asin(math.sqrt(min(1,max(0,z))))
        eligible=[s for s in rows if s.get("shopCategory")=="spaza" and isinstance(s.get("commerce"),dict) and s["commerce"].get("onlineOrdersEnabled") is True and s["commerce"].get("onlineOrdersReady") is True and (s.get("pickupEnabled") is True or s.get("deliveryEnabled") is True)]
        near=[s for s in eligible if (d:=distance(s)) is not None and d<=20]
        products=sum(1 for s in near for p in (s.get("products") if isinstance(s.get("products"),list) else []) if isinstance(p,dict) and type(p.get("priceCents")) is int and p["priceCents"]>0 and type(p.get("stock")) is int and p["stock"]>0 and p.get("inStock") is not False)
        report("Approved published merchants on first page",len(rows))
        report("Orderable merchants on first page",len(eligible))
        report("Orderable products within 20 km on first page",products)
        report("Further catalogue pages exist",bool(cat.get("next")))
    # The catalogue client already has this exact Cloud Run fallback.
    alternate="https://teyzamobile-7u4jhfs4ya-uc.a.run.app/"
    code,health=read(alternate)
    report("Alternate merchant health HTTP",code)
    if isinstance(health,dict):
        for k in flags:
            x=health.get(k)
            report("alternate "+k,x if isinstance(x,(str,bool,int,float)) and len(str(x))<=80 else None)
    code,ads=read(alternate+"?"+urllib.parse.urlencode({"featuredAds":"1","latitude":lat,"longitude":lon}))
    report("Alternate published advertising feed HTTP",code)
    report("Alternate published sponsored ads at reference location",len(ads["ads"]) if isinstance(ads,dict) and ads.get("ok") is True and isinstance(ads.get("ads"),list) else None)
    code,cat=read(alternate+"?publicShops=1")
    report("Alternate public merchant catalogue HTTP",code)
    report("Alternate published merchant count on first page",len(cat["entries"]) if isinstance(cat,dict) and cat.get("ok") is True and isinstance(cat.get("entries"),list) else None)
    print("Read-only audit complete; public flags do not establish merchant identity binding, live provider credentials, or permission to charge.")
if __name__=="__main__":run()
