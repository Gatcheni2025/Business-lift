#!/usr/bin/env python3
"""Static public website refresh. Preserves all existing authentication and payments.
Run test locally; preflight checks exact served assets, install backs up and rolls back.
"""
import argparse, fcntl, hashlib, json, os, re, stat, subprocess, tempfile
from pathlib import Path

MARKER = 'TEYZA-PREMIUM-WEB-20261215'
SITE = Path('/etc/nginx/sites-enabled/teyza-main-domain.conf')
BASE = 'https://teyza.co.za'
REG = '/business-registration-public.html'
REG_CSS = '/registration-release/business-registration-real.css'
HOME_CSS = '/assets/app-first.css'
DEMO = '/assets/app-demo.js'
PATCH = json.loads(r'''{"registration":[["<title>Teyza | Secure business registration</title>","<meta name=\"theme-color\" content=\"#f4f7f2\"><title>Teyza | Sign in to your business</title>"],["<a class=\"brand\" href=\"/\" aria-label=\"Teyza home\">teyza<span>.</span></a><span>BUSINESS ACCOUNT CENTRE</span><a class=\"quiet\" href=\"/business-register.html\">Registration information</a>","<a class=\"brand\" href=\"/\" aria-label=\"Teyza home\"><img src=\"/assets/app/wordmark.svg\" width=\"150\" height=\"44\" alt=\"Teyza\"></a><span class=\"account-centre\">Business account</span><a class=\"quiet\" href=\"/support.html\">Need help? <span aria-hidden=\"true\">↗</span></a>"],["<div class=\"offer-intro\"><p class=\"eyebrow\">GROW WITH TEYZA</p><h1>Put your business on the map.</h1><p class=\"intro\">Connect your business with nearby customers.</p></div>","<div class=\"registration-photo\"><img src=\"/assets/app/spaza-owner.webp\" width=\"1774\" height=\"887\" alt=\"A neighbourhood shop owner welcoming a customer\" decoding=\"async\"><div class=\"registration-photo-copy\"><p class=\"eyebrow\">MADE FOR SOUTH AFRICAN BUSINESSES</p><h1>Good business starts close to home.</h1><p class=\"intro\">Meet nearby customers, share your products and services, and build a profile people can trust.</p></div></div>"],["<span class=\"security\">Secure registration</span>","<span class=\"security\"><svg aria-hidden=\"true\" viewBox=\"0 0 24 24\" width=\"17\" height=\"17\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"5\" y=\"10\" width=\"14\" height=\"11\" rx=\"2\"/><path d=\"M8 10V7a4 4 0 0 1 8 0v3\"/></svg> Secure sign-in</span>"],["<h2 id=\"page-title\" tabindex=\"-1\">Create your business account</h2>","<h2 id=\"page-title\" tabindex=\"-1\">Sign in or create an account</h2>"],["Check secure registration availability</button>","Continue to secure sign-in</button>"],["<p class=\"help\">Use your own original social account. Social sign-in uses the existing authentication provider. No business registration or payment is created at this step.</p>","<div class=\"signin-intro\"><h3>Welcome to Teyza</h3><p class=\"help\">New here? Create your business account with a social login. Already registered? Use the same account to resume your application or access your registration status.</p></div>"],["<button type=\"button\" class=\"secondary block provider\" data-provider=\"google\">Continue with Google</button>","<button type=\"button\" class=\"secondary block provider provider-google\" data-provider=\"google\"><svg class=\"provider-icon\" aria-hidden=\"true\" viewBox=\"0 0 48 48\"><path fill=\"#4285F4\" d=\"M43.6 24.5c0-1.4-.1-2.8-.4-4.2H24v8h11a9.4 9.4 0 0 1-4.1 6.2v5.2h6.7c3.9-3.6 6-8.9 6-15.2Z\"/><path fill=\"#34A853\" d=\"M24 44c5.5 0 10.2-1.8 13.6-4.9l-6.7-5.2c-1.9 1.3-4.2 2-6.9 2-5.4 0-10-3.6-11.6-8.5H5.5v5.4A20 20 0 0 0 24 44Z\"/><path fill=\"#FBBC05\" d=\"M12.4 27.4a12 12 0 0 1 0-6.8v-5.4H5.5a20 20 0 0 0 0 17.6l6.9-5.4Z\"/><path fill=\"#EA4335\" d=\"M24 12.1c3 0 5.7 1 7.8 3l5.9-5.9A20 20 0 0 0 5.5 15.2l6.9 5.4A12 12 0 0 1 24 12.1Z\"/></svg><span>Continue with Google</span></button>"],["<button type=\"button\" class=\"secondary block provider\" data-provider=\"apple\">Continue with Apple</button>","<button type=\"button\" class=\"secondary block provider provider-apple\" data-provider=\"apple\"><svg class=\"provider-icon\" aria-hidden=\"true\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M17.1 12.4c0-2 1.6-3 1.7-3.1-.9-1.5-2.4-1.7-2.9-1.7-1.2-.1-2.3.7-2.9.7-.6 0-1.5-.7-2.5-.6-1.3 0-2.5.7-3.2 1.9-1.4 2.4-.4 6 1 7.9.6.9 1.4 1.9 2.4 1.9 1 0 1.4-.6 2.7-.6 1.2 0 1.6.6 2.7.6s1.8-.9 2.4-1.8c.7-1 1-2 1.1-2.1-.1 0-2.5-.9-2.5-3.1ZM15 6.5c.5-.6.9-1.5.8-2.4-.8 0-1.7.6-2.3 1.2-.5.6-.9 1.5-.8 2.3.9.1 1.8-.4 2.3-1.1Z\"/></svg><span>Continue with Apple</span></button>"],["<button type=\"button\" class=\"secondary block provider\" data-provider=\"facebook\">Continue with Facebook</button>","<button type=\"button\" class=\"secondary block provider provider-facebook\" data-provider=\"facebook\"><svg class=\"provider-icon\" aria-hidden=\"true\" viewBox=\"0 0 24 24\"><circle cx=\"12\" cy=\"12\" r=\"11\" fill=\"#0866FF\"/><path fill=\"#fff\" d=\"M13.9 22.8v-8.1h2.7l.4-3.1h-3.1v-2c0-.9.3-1.5 1.6-1.5H17V5.3c-.3 0-1.2-.1-2.4-.1-2.4 0-4 1.5-4 4.1v2.3H8v3.1h2.6v8.1Z\"/></svg><span>Continue with Facebook</span></button>"],["</button></section>\n<form id=\"pilot-intent\"","</button><p class=\"signin-footnote\"><svg aria-hidden=\"true\" viewBox=\"0 0 24 24\" width=\"17\" height=\"17\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"5\" y=\"10\" width=\"14\" height=\"11\" rx=\"2\"/><path d=\"M8 10V7a4 4 0 0 1 8 0v3\"/></svg><span>Secure social authentication. Signing in does not create a payment or approve a business.</span></p></section>\n<form id=\"pilot-intent\""]],"home":[["<title>Teyza | Shop Local. Grow Together.</title>","<title>Teyza | Discover. Shop. Support local.</title>"],["<meta name=\"description\" content=\"Discover local spaza shops, find participating wholesalers and grow your neighbourhood business with Teyza.\">","<meta name=\"description\" content=\"Discover shops, products and services near you. Connect with local businesses and find shopping, collection and delivery options with Teyza.\">"],["<a class=\"p-nav-download\" href=\"/download.html\">Download <span aria-hidden=\"true\">↗</span></a>","<a class=\"p-nav-download p-nav-business\" href=\"/business-registration-public.html\">Business sign in <span aria-hidden=\"true\">↗</span></a>"],["<a href=\"/download.html\">Download Teyza</a></nav>","<a href=\"/download.html\">Download Teyza</a><a href=\"/business-registration-public.html\">Business sign in / register</a></nav>"],["<span class=\"p-hero-kicker\"><span class=\"p-bullet\" aria-hidden=\"true\"></span> THE FUTURE OF LOCAL SHOPPING</span>","<span class=\"p-hero-kicker\"><span class=\"p-bullet\" aria-hidden=\"true\"></span> YOUR NEIGHBOURHOOD, CONNECTED</span>"],["<h1>Big opportunities.<br><span>Right around</span><br>the corner.</h1>","<h1>Discover more.<br><span>Shop closer.</span><br>Support local.</h1>"],["<p>Meet Teyza. A smarter way to discover neighbourhood shops, connect with wholesalers and help local businesses grow across South Africa.</p>","<p>Find shops, products and services around you. Discover local favourites, connect with verified businesses and explore shopping options across South Africa.</p>"],["href=\"#discover\">Explore what Teyza does","href=\"/download.html\">Get the Teyza app"],["href=\"/for-shop-owners.html\">For business owners","href=\"/business-registration-public.html\">Register or sign in"],["<span><b aria-hidden=\"true\">✓</b> Connect wholesale</span>","<span><b aria-hidden=\"true\">✓</b> Discover products &amp; services</span>"],["<div class=\"p-hero-visual\"><div class=\"p-hero-picture\"><img src=\"/assets/app/spaza-owner.webp\" width=\"1774\" height=\"887\" loading=\"eager\" decoding=\"async\" alt=\"A neighbourhood spaza shop owner welcoming a customer\" fetchpriority=\"high\"><div class=\"p-hero-picture-gradient\"></div></div><div class=\"p-hero-float\"><span class=\"p-float-icon\" aria-hidden=\"true\">✦</span><div><small>YOUR NEIGHBOURHOOD</small><strong>Connected by Teyza.</strong></div></div><span class=\"p-hero-ring p-hero-ring--one\" aria-hidden=\"true\"></span><span class=\"p-hero-ring p-hero-ring--two\" aria-hidden=\"true\"></span></div>","<div class=\"p-hero-visual p-photo-mosaic\"><figure class=\"p-mosaic-main\"><img src=\"/assets/app/phone-shopping.webp\" width=\"1536\" height=\"1024\" alt=\"A customer exploring local shopping options on a smartphone\" fetchpriority=\"high\" decoding=\"async\"><figcaption>Find what you need, near you.</figcaption></figure><figure class=\"p-mosaic-side\"><img src=\"/assets/app/spaza-owner.webp\" width=\"1774\" height=\"887\" alt=\"A neighbourhood shop owner welcoming a shopper\" decoding=\"async\"><figcaption>Meet your local businesses.</figcaption></figure><figure class=\"p-mosaic-bottom\"><img src=\"/assets/app/local-delivery.webp\" width=\"1536\" height=\"1024\" alt=\"Local groceries being delivered\" decoding=\"async\"><figcaption>Shop your way.</figcaption></figure></div>"],["Whether you're shopping for home, running a spaza or supplying local retailers, there's a place for you on Teyza.","Whether you're shopping for home, running a business, offering a service or supplying local retailers, there's a place for you on Teyza."],["<span class=\"p-card-counter\">01</span>","<img class=\"p-feature-photo\" src=\"/assets/app/phone-shopping.webp\" width=\"1536\" height=\"1024\" loading=\"lazy\" decoding=\"async\" alt=\"Customer using a smartphone to explore shopping\">"],["<span class=\"p-card-counter\">02</span><span class=\"p-card-eyebrow\">FOR SPAZA OWNERS</span>","<img class=\"p-feature-photo\" src=\"/assets/app/spaza-owner.webp\" width=\"1774\" height=\"887\" loading=\"lazy\" decoding=\"async\" alt=\"Local shop owner serving a customer\"><span class=\"p-card-eyebrow\">FOR BUSINESSES</span>"],["<span class=\"p-card-counter\">03</span>","<img class=\"p-feature-photo\" src=\"/assets/app/essentials.webp\" width=\"1536\" height=\"1024\" loading=\"lazy\" decoding=\"async\" alt=\"Goods and groceries for local shops\">"],["Discover spaza shops and other local retailers.","Discover nearby shops, restaurants, service providers and other businesses."],["A real look inside<br>your local marketplace.","Your neighbourhood.<br>In your pocket."],["Actual Teyza Android app screens lead into an interactive example. No order is sent from this website.","Explore an illustrative preview of the refreshed map, verified business profiles and shopping flow. No real shops, messages or orders are created by this preview."],["You can still see an actual Teyza app screen on the phone.","You can still see the illustrative app preview on the phone."],["<img src=\"/assets/app/home.webp\" width=\"738\" height=\"1600\" loading=\"lazy\" alt=\"Actual Teyza Android home screen showing nearby shops\">","<div class=\"preview-screen\"><div class=\"preview-top\"><img src=\"/assets/app/wordmark.svg\" alt=\"Teyza\" width=\"88\" height=\"28\"><span>Durban · Nearby</span></div><div class=\"preview-search\">⌕ &nbsp; Search shops and services</div><div class=\"preview-radius\"><span>1 km</span><b>3 km</b><span>5 km</span><span>10 km</span></div><div class=\"preview-map-wrap\"><svg class=\"preview-map\" viewBox=\"0 0 280 260\" role=\"img\" aria-label=\"Illustrative neighbourhood map with nearby businesses\"><rect width=\"280\" height=\"260\" fill=\"#edf1e9\"/><path fill=\"#dcebd4\" d=\"M0 8 62 0 90 51 30 86 0 71ZM186 0H280V82L248 71 225 102 184 69ZM0 204l41-37 53 42-11 51H0ZM205 201l75-31v90h-83Z\"/><g stroke=\"#fff\" stroke-linecap=\"round\" fill=\"none\"><path d=\"M-18 128 66 99 123 146 190 114 304 134M29-15 77 75 66 99 86 180 129 278M166-20 145 50 190 114 178 188 254 272M-15 177 86 180 178 188 293 218M-15 40 77 75 145 50 245 54 298 85\" stroke-width=\"11\"/><path d=\"M0 104 26 139 49 170M104 0 115 56 101 97M239 55 221 110 245 175M140 146 145 188 135 240\" stroke-width=\"5\"/></g><path d=\"M-10 244 71 212 131 228 210 155 295 156\" stroke=\"#cedec9\" stroke-width=\"15\" fill=\"none\"/><g font-family=\"system-ui,sans-serif\" font-size=\"9\" fill=\"#254b40\" font-weight=\"700\"><rect x=\"10\" y=\"41\" width=\"89\" height=\"22\" rx=\"11\" fill=\"#fff\"/><text x=\"20\" y=\"55\">Fresh market</text><circle cx=\"54\" cy=\"77\" r=\"10\" fill=\"#0d6453\" stroke=\"#fff\" stroke-width=\"3\"/><rect x=\"162\" y=\"69\" width=\"105\" height=\"22\" rx=\"11\" fill=\"#fff\"/><text x=\"172\" y=\"83\">Local services</text><circle cx=\"210\" cy=\"103\" r=\"10\" fill=\"#0d6453\" stroke=\"#fff\" stroke-width=\"3\"/><rect x=\"142\" y=\"202\" width=\"98\" height=\"22\" rx=\"11\" fill=\"#fff\"/><text x=\"152\" y=\"216\">Corner store</text><circle cx=\"188\" cy=\"193\" r=\"10\" fill=\"#0d6453\" stroke=\"#fff\" stroke-width=\"3\"/><circle cx=\"129\" cy=\"131\" r=\"20\" fill=\"#2d77f026\"/><circle cx=\"129\" cy=\"131\" r=\"9\" fill=\"#2878ed\" stroke=\"#fff\" stroke-width=\"3\"/><rect x=\"104\" y=\"151\" width=\"50\" height=\"20\" rx=\"10\" fill=\"#fff\"/><text x=\"119\" y=\"164\">You</text></g></svg><div class=\"preview-map-label\">Map preview</div></div><div class=\"preview-card\"><div class=\"preview-avatar\"><img src=\"/assets/app/essentials.webp\" alt=\"\" width=\"50\" height=\"50\"></div><div><strong>Neighbourhood market</strong><small>✓ Teyza Verified · Example</small><span>Groceries &amp; local essentials</span></div></div><div class=\"preview-nav\" aria-hidden=\"true\"><span>⌂<small>Home</small></span><span>⌕<small>Explore</small></span><span>＋<small>Nearby</small></span><span>♡<small>Saved</small></span><span>◎<small>Profile</small></span></div></div>"],["<img src=\"/assets/app/nearby-shops.webp\" width=\"738\" height=\"1600\" loading=\"lazy\" alt=\"Actual Teyza Android screen showing nearby shops\">","<div class=\"preview-screen preview-profile\"><div class=\"preview-top\"><span>‹ &nbsp; Business profile</span><small>EXAMPLE</small></div><div class=\"preview-cover\"><img src=\"/assets/app/spaza-owner.webp\" alt=\"Illustrative shop cover photograph\" width=\"1774\" height=\"887\"></div><div class=\"preview-profile-logo\"><img src=\"/assets/app/essentials.webp\" alt=\"\" width=\"60\" height=\"60\"></div><div class=\"preview-profile-copy\"><h3>Neighbourhood market</h3><small class=\"preview-verified\">✓ Teyza Verified · Example</small><p>Durban, KwaZulu-Natal</p><div class=\"preview-actions\"><span>Chat</span><span>Call</span></div><div class=\"preview-tabs\"><b>Overview</b><span>Products</span><span>Info</span></div><h4>About the business</h4><p>Discover fresh groceries, everyday essentials and friendly local service.</p><div class=\"preview-product\"><img src=\"/assets/app/demo-bread.webp\" alt=\"\" width=\"42\" height=\"42\"><div><b>Everyday essentials</b><small>Explore available products</small></div></div></div></div>"],["<span class=\"demo-stage-label\">A guided look at Teyza</span>","<span class=\"demo-stage-label\">Illustrative app design · Interactive preview</span>"],["Create a Teyza business profile for free. Approved shops can be discovered locally, with paid options for product selling and visibility.","Create your business account and build your public profile. Verified, eligible businesses can be discovered locally, with separate options for product selling and advertising."],["href=\"/seller-subscriptions.html\">See seller plans","href=\"/business-registration-public.html\">Register your business"]],"demo":[["['Start close to home', 'Explore local shops and everyday essentials in the app.']","['Start close to home', 'Explore the illustrative nearby map, distance filters and local business cards.']"],["['Find a nearby shop', 'Browse nearby shops, then open an example participating shop.']","['Find a nearby shop', 'Explore an example business profile with a separate cover, logo and business description.']"]],"registration_css":"\n/* TEYZA-PREMIUM-WEB-20261215 — registration only */\n.teyza-registration-wizard{margin:0;min-height:100vh;background:#f4f7f2;color:#143b38;font:15px/1.55 \"Segoe UI\",system-ui,-apple-system,sans-serif;letter-spacing:0}\n.teyza-registration-wizard *{box-sizing:border-box}\n.teyza-registration-wizard .top{max-width:1240px;padding:22px clamp(16px,3vw,36px);margin:0 auto;gap:20px;border:0;background:transparent;color:#143b38;display:flex;align-items:center;justify-content:space-between}\n.teyza-registration-wizard .top .brand{display:flex;align-items:center;text-decoration:none}.teyza-registration-wizard .brand img{width:132px;height:auto;display:block}\n.teyza-registration-wizard .top>.account-centre{letter-spacing:0;font-size:13px;text-transform:none;font-weight:650;color:#617970}\n.teyza-registration-wizard .top .quiet{display:flex;gap:6px;align-items:center;white-space:nowrap;color:#105951;font-weight:750;font-size:13px;text-decoration:none}\n.teyza-registration-wizard .layout{display:grid;max-width:1240px;margin:0 auto;grid-template-columns:minmax(0,.92fr) minmax(0,1.08fr);align-items:start;gap:22px;padding:0 clamp(16px,3vw,36px) 36px}\n.teyza-registration-wizard .rail-steps{grid-column:1/-1;padding:18px 22px;background:#fff;border:1px solid #dce8e0;border-radius:18px}\n.teyza-registration-wizard .rail-steps li{color:#55726a;font-size:12px}.teyza-registration-wizard .rail-steps li::before{background:#eff4ee;color:#3d665b;border-color:#e2ede4}\n.teyza-registration-wizard .rail-steps li[aria-current=\"step\"]{color:#124b40;font-weight:800}.teyza-registration-wizard .rail-steps li[aria-current=\"step\"]::before{background:#075b50;color:#fff;border-color:#075b50}\n.teyza-registration-wizard .rail{display:flex;flex-direction:column;align-items:stretch;gap:0;background:#0a514c;padding:0;border:0;border-radius:26px;position:sticky;top:16px;overflow:hidden;box-shadow:0 18px 42px #123e3820;color:#fff}\n.teyza-registration-wizard .registration-photo{position:relative;isolation:isolate;min-height:355px;display:flex;align-items:flex-end;background:#0a514c;overflow:hidden}\n.teyza-registration-wizard .registration-photo>img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center;z-index:-2}\n.teyza-registration-wizard .registration-photo::after{content:\"\";position:absolute;inset:0;background:linear-gradient(180deg,#082c2710 10%,#082e2bc9 72%,#083631);z-index:-1}\n.teyza-registration-wizard .registration-photo-copy{padding:28px}.teyza-registration-wizard .rail .registration-photo-copy .eyebrow{color:#cceea2;font-size:10px;line-height:1.4;letter-spacing:.12em}\n.teyza-registration-wizard .rail .registration-photo-copy h1{font-size:clamp(31px,3.4vw,47px);line-height:1.08;letter-spacing:-.047em;margin:12px 0}.teyza-registration-wizard .rail .registration-photo-copy .intro{font-size:14px;line-height:1.55;color:#e4f4ed}\n.teyza-registration-wizard .rail .offer{margin:16px;padding:20px;background:#edf6e8;border:0;border-radius:18px;color:#123c35;box-shadow:none}\n.teyza-registration-wizard .rail .offer>span{font-size:10px;color:#286a48}.teyza-registration-wizard .rail .offer strong{font-size:39px;letter-spacing:-.05em;color:#10473d}.teyza-registration-wizard .rail .offer p{font-size:13px;line-height:1.5}\n.teyza-registration-wizard .layout>.panel{order:0;max-width:none;width:100%;min-width:0;padding:clamp(24px,4vw,44px);border:1px solid #e1ebe2;border-radius:26px;background:#fff;color:#143b38;box-shadow:0 18px 50px #224e3810}\n.teyza-registration-wizard .panel-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px;justify-content:space-between}\n.teyza-registration-wizard .panel-head .eyebrow{font-size:10px;color:#658078;letter-spacing:.12em}.teyza-registration-wizard .security{display:inline-flex;align-items:center;gap:5px;white-space:nowrap;padding:6px 10px;color:#226747;background:#eaf4e9;border-radius:30px;font-weight:750;font-size:11px}\n.teyza-registration-wizard #page-title{text-align:left;font-size:clamp(27px,3.4vw,39px);line-height:1.13;letter-spacing:-.043em;margin:20px 0 13px;color:#113b39}\n.teyza-registration-wizard .registration-progress span{text-align:left;font-size:12px;font-weight:650}.teyza-registration-wizard .registration-progress{margin:12px 0 22px;gap:8px}\n.teyza-registration-wizard .notice{border:1px solid #deebe3;background:#f3f8f3;padding:13px 15px;font-size:13px;color:#285345;border-radius:13px;line-height:1.55}\n.teyza-registration-wizard .notice[data-error=\"true\"]{background:#fff2ed;color:#8b3723;border-color:#f2d9cf}\n.teyza-registration-wizard #pilot-signin{display:grid;gap:10px}.teyza-registration-wizard .signin-intro h3{font-size:19px;font-weight:760;letter-spacing:-.02em;margin:0 0 4px;color:#163d38}.teyza-registration-wizard .signin-intro .help{font-size:13px;line-height:1.6;margin:0 0 10px;color:#57736c}\n.teyza-registration-wizard .provider{display:grid;grid-template-columns:26px minmax(0,1fr) 26px;align-items:center;gap:12px;width:100%;min-height:58px;padding:12px 17px;margin:0;border-radius:13px;font-size:15px;font-weight:700;letter-spacing:-.01em;box-shadow:0 3px 8px #18352c08;text-align:center;color:#233834;background:#fff;border:1px solid #d3dfd7;transition:background .15s,border-color .15s,box-shadow .15s}\n.teyza-registration-wizard .provider .provider-icon{width:23px;height:23px;display:block}.teyza-registration-wizard .provider span{min-width:0;font-size:15px;display:block;font-weight:700}\n.teyza-registration-wizard .provider-apple{background:#151817;color:#fff;border-color:#151817}.teyza-registration-wizard .provider-facebook{background:#fff;color:#193854}\n.teyza-registration-wizard .provider:not(:disabled):hover{background:#f0f6f0;border-color:#7ea99a;box-shadow:0 4px 12px #16362a12}.teyza-registration-wizard .provider-apple:not(:disabled):hover{background:#303632;color:#fff;border-color:#303632}\n.teyza-registration-wizard button:disabled{opacity:.62;cursor:wait}.teyza-registration-wizard button:focus-visible,.teyza-registration-wizard a:focus-visible{outline:3px solid #b48a23;outline-offset:3px}\n.teyza-registration-wizard .signin-footnote{display:flex;gap:9px;align-items:flex-start;margin:9px 0 2px;font-size:12px;color:#61786e;line-height:1.5}.teyza-registration-wizard .signin-footnote svg{flex:none;margin-top:2px}\n.teyza-registration-wizard .primary.block{min-height:52px;border-radius:13px;background:#075b50;color:#fff;border:1px solid #075b50;font-size:15px}.teyza-registration-wizard .primary.block:not(:disabled):hover{background:#06493f}\n.teyza-registration-wizard .field input,.teyza-registration-wizard .field select,.teyza-registration-wizard .field textarea{min-height:48px;border-radius:12px;font-size:16px}.teyza-registration-wizard .footer-note{gap:12px;color:#62786f;font-size:12px}\n.teyza-registration-wizard>footer{max-width:1240px;margin:0 auto;padding:0 36px 25px;color:#637970;font-size:12px;text-align:center}\n.teyza-registration-wizard [hidden]{display:none!important}\n@media(max-width:800px){\n .teyza-registration-wizard .layout{display:flex;flex-direction:column;gap:12px;padding:0 12px 24px}\n .teyza-registration-wizard .top{padding:16px;gap:8px}.teyza-registration-wizard .top>.account-centre{display:none}.teyza-registration-wizard .top>.quiet{display:flex;font-size:12px}\n .teyza-registration-wizard .rail-steps{order:0;width:100%;padding:12px 6px;border-radius:15px}.teyza-registration-wizard .rail-steps li{font-size:10px}\n .teyza-registration-wizard .layout>.panel{order:1;padding:24px 18px;border-radius:20px}\n .teyza-registration-wizard .rail{order:2;position:static;width:100%;padding:0;border-radius:20px}.teyza-registration-wizard .registration-photo{min-height:270px}\n .teyza-registration-wizard .rail .registration-photo-copy .eyebrow,.teyza-registration-wizard .rail .registration-photo-copy h1,.teyza-registration-wizard .rail .registration-photo-copy .intro{display:block}\n .teyza-registration-wizard .registration-photo-copy{padding:20px}.teyza-registration-wizard .rail .registration-photo-copy h1{font-size:33px}\n .teyza-registration-wizard .rail .offer{margin:12px;padding:16px}.teyza-registration-wizard #page-title{font-size:30px}\n}\n@media(prefers-reduced-motion:reduce){.teyza-registration-wizard *{transition:none!important;scroll-behavior:auto!important}}\n","home_css":"\n/* TEYZA-PREMIUM-WEB-20261215 — homepage refresh */\n.p-site .p-hero{padding:64px 0 70px;background:radial-gradient(ellipse at 85% 12%,#156356 0,transparent 50%),linear-gradient(135deg,#073f43,#062e36 85%)}\n.p-site .p-hero h1{font-size:clamp(49px,6vw,85px);line-height:1.04;letter-spacing:-.062em;margin:22px 0;color:#fff}\n.p-site .p-hero-copy>p{max-width:540px;color:#e1eee6}\n.p-site .p-hero-grid{grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:clamp(24px,4vw,62px)}\n.p-site .p-photo-mosaic{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);grid-template-rows:minmax(0,1fr) minmax(0,1fr);gap:12px;padding:0;min-height:480px;aspect-ratio:1.05}\n.p-site .p-photo-mosaic figure{position:relative;min-width:0;min-height:0;margin:0;border-radius:23px;overflow:hidden;background:#27695d;box-shadow:0 13px 30px #001b2533}\n.p-site .p-mosaic-main{grid-row:1/3}.p-site .p-photo-mosaic img{display:block;width:100%;height:100%;object-fit:cover;object-position:50% center}\n.p-site .p-photo-mosaic figcaption{position:absolute;inset:auto 0 0;padding:28px 13px 13px;color:#fff;background:linear-gradient(transparent,#062f2ce0);font-size:13px;line-height:1.3;font-weight:750}\n.p-site .p-mosaic-main figcaption{font-size:17px;padding:45px 19px 20px}\n.p-site .p-feature-card{padding:17px 17px 23px;overflow:hidden;background:#fff}\n.p-site .p-feature-card>.p-feature-photo{width:100%;height:184px;object-fit:cover;display:block;border-radius:15px;margin:0 0 19px}\n.p-site .p-feature-card>.p-card-eyebrow,.p-site .p-feature-card>h3,.p-site .p-feature-card>p,.p-site .p-feature-card>.p-card-link{margin-left:7px;margin-right:7px}\n.p-site .p-feature-card>.p-card-link{align-self:stretch}\n.p-site .p-nav-business{background:#e8f4e7;color:#133f36}\n.p-site .preview-screen{position:absolute;inset:0;background:#f8faf7;color:#173f36;overflow:hidden;padding:22px 10px 10px;font-family:system-ui,sans-serif;line-height:1.3}\n.p-site .preview-top{display:flex;align-items:center;justify-content:space-between;min-height:32px;padding:0 3px 5px;gap:4px;font-size:10px;font-weight:750;color:#42645a}.p-site .preview-top img{width:77px;height:auto}\n.p-site .preview-search{background:white;border:1px solid #dce8dd;border-radius:13px;padding:11px 9px;margin:7px 0;color:#56756b;font-size:10px;white-space:nowrap}\n.p-site .preview-radius{display:flex;gap:5px;justify-content:center;margin:8px 0;font-size:9px}.p-site .preview-radius>*{background:#fff;border:1px solid #dce8dd;padding:5px 8px;border-radius:16px;white-space:nowrap}.p-site .preview-radius b{background:#0d6453;color:white;border-color:#0d6453}\n.p-site .preview-map-wrap{position:relative;height:45%;min-height:130px;border-radius:15px;overflow:hidden;background:#edf1e9}\n.p-site .preview-map{display:block;width:100%;height:100%;object-fit:cover}.p-site .preview-map-label{position:absolute;bottom:6px;right:6px;background:#fff;color:#4d6c62;font-size:8px;padding:4px 6px;border-radius:6px}\n.p-site .preview-card{display:flex;align-items:center;gap:9px;background:white;border:1px solid #dce9de;border-radius:14px;margin:8px 0;padding:10px;box-shadow:0 3px 10px #1749330d}.p-site .preview-avatar{width:42px;height:42px;flex:none;border-radius:9px;overflow:hidden}.p-site .preview-avatar img{width:100%;height:100%;object-fit:cover}\n.p-site .preview-card strong,.p-site .preview-card small,.p-site .preview-card span{display:block}.p-site .preview-card strong{font-size:11px}.p-site .preview-card small{font-size:8px;color:#167047;font-weight:750;margin:3px 0}.p-site .preview-card span{font-size:8px;color:#5e756b}\n.p-site .preview-nav{position:absolute;left:0;right:0;bottom:9px;display:flex;align-items:center;justify-content:space-around;background:#fff;border-top:1px solid #e3eae4;padding:9px 3px 5px;color:#14634f;font-size:18px}.p-site .preview-nav span{text-align:center}.p-site .preview-nav small{display:block;font-size:8px;color:#5d746a}\n.p-site .preview-profile .preview-cover{height:28%;min-height:100px;border-radius:13px;overflow:hidden}.p-site .preview-cover img{width:100%;height:100%;object-fit:cover;object-position:50%}\n.p-site .preview-profile-logo{position:relative;margin:-21px 0 0 11px;width:48px;height:48px;border:3px solid #fff;border-radius:12px;overflow:hidden;background:white;box-shadow:0 2px 7px #143e3030}.p-site .preview-profile-logo img{width:100%;height:100%;object-fit:cover}\n.p-site .preview-profile-copy{padding:8px 3px}.p-site .preview-profile-copy h3{font-size:15px;letter-spacing:-.025em;line-height:1.2;margin:0 0 4px;color:#163f35}.p-site .preview-profile-copy p{font-size:10px;margin:4px 0 8px;color:#587268}.p-site .preview-verified{font-size:9px;font-weight:750;color:#217347}\n.p-site .preview-actions,.p-site .preview-tabs{display:flex;gap:6px}.p-site .preview-actions span{flex:1;text-align:center;font-size:10px;font-weight:750;background:#e6f1e8;border-radius:8px;padding:8px;color:#135e48}.p-site .preview-tabs{border-bottom:1px solid #dce8dd;padding:9px 0 6px;font-size:9px;justify-content:space-between;color:#5e766b}.p-site .preview-tabs b{color:#12654d}\n.p-site .preview-profile-copy h4{font-size:11px;margin:8px 0 3px}.p-site .preview-product{display:flex;align-items:center;gap:7px;margin-top:9px}.p-site .preview-product img{width:32px;height:32px;border-radius:7px;object-fit:cover}.p-site .preview-product b,.p-site .preview-product small{display:block;font-size:9px}\n.p-site .demo-shot .demo-spot{bottom:13%;min-height:38px;left:7%;right:7%;border-radius:11px;font-size:11px}\n.p-site .demo-stage{background:radial-gradient(circle at 50% 30%,#a7d0ac 0,#3b7967 37%,#06464a 80%)}.p-site .demo-stage-label{color:#edf6eb}\n@media(max-width:920px){.p-site .p-photo-mosaic{min-height:370px}.p-site .p-feature-card>.p-feature-photo{height:165px}}\n@media(max-width:700px){.p-site .p-hero-grid{grid-template-columns:1fr;gap:28px}.p-site .p-hero{padding:35px 0 45px}.p-site .p-hero h1{font-size:clamp(43px,11vw,62px)}.p-site .p-photo-mosaic{min-height:300px;aspect-ratio:1.22;gap:9px}.p-site .p-photo-mosaic figure{border-radius:17px}.p-site .p-mosaic-main figcaption{font-size:14px;padding:30px 12px 12px}.p-site .p-photo-mosaic figcaption{font-size:11px;padding-bottom:10px}.p-site .p-feature-card>.p-feature-photo{height:190px}.p-site .p-hero-actions{gap:10px}.p-site .p-hero-actions>a{flex:1 1 100%;justify-content:center}}\n@media(prefers-reduced-motion:reduce){.p-site .p-feature-card{transition:none}}\n"}''')

def need(ok, message):
    if not ok:
        raise RuntimeError(message)

OPTIONAL_HOME_COPY = frozenset({
    'Create a Teyza business profile for free. Approved shops can be discovered locally, with paid options for product selling and visibility.',
})

def changes(raw, pairs, preserve_missing=()):
    for before, after in pairs:
        if after in raw and before not in raw:
            continue
        if before in preserve_missing and before not in raw:
            print('PRESERVED: existing live business-plan wording.', flush=True)
            continue
        need(raw.count(before) == 1, 'Expected unique public markup differs: '+before[:100])
        raw = raw.replace(before, after, 1)
    return raw

def transform(route, raw):
    s = raw.decode('utf-8')
    if route == REG:
        if 'provider-google' in s and 'registration-photo-copy' in s:
            return raw
        s = changes(s, PATCH['registration'])
    elif route == '/':
        if 'p-photo-mosaic' in s and 'preview-profile-copy' in s:
            return raw
        s = changes(s, PATCH['home'], OPTIONAL_HOME_COPY)
    elif route == DEMO:
        if 'illustrative nearby map' in s and 'separate cover, logo' in s:
            return raw
        s = changes(s, PATCH['demo'])
    elif route in (REG_CSS, HOME_CSS):
        if MARKER in s:
            return raw
        if route == REG_CSS:
            # The public registration stage uses exact /registration-release aliases.
            for old in ('/business-registration-pilot.css','/business-registration-form.css','/registration-release/business-registration-pilot.css'):
                s = s.replace('url("'+old+'")','url("/registration-release/business-registration-form.css")')
            need('/registration-release/business-registration-form.css' in s,'Unknown registration base stylesheet')
        s += PATCH['registration_css' if route == REG_CSS else 'home_css']
    else:
        raise RuntimeError('Unexpected route')
    return s.encode('utf-8')

def run(args, timeout=35):
    r = subprocess.run([str(a) for a in args],capture_output=True,timeout=timeout)
    need(r.returncode==0,'Command failed: '+str(args[0]))
    return r.stdout

def fetch(route):
    result=run(['curl','--disable','--proto','=https','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1',
                '--max-time','20','--silent','--show-error','-H','Accept-Encoding: identity','-w','\n%{http_code}',BASE+route])
    body,status=result.rsplit(b'\n',1)
    need(status==b'200','Public route unavailable: '+route+' HTTP '+status.decode())
    need(0<len(body)<4000000,'Unexpected public asset size: '+route)
    return body

def trusted(path):
    p=path.resolve(strict=True)
    need(p.is_file(),'Not a regular file: '+str(p))
    for q in (p,*p.parents):
        t=q.stat()
        need(t.st_uid==0 and not t.st_mode&0o022,'Untrusted permissions: '+str(q))
    return p

def roots(config):
    out=set()
    for m in re.finditer(rb'(?:^|[;{}\n])\s*(?:root|alias)\s+(?:"([^"]+)"|\'([^\']+)\'|([^;\s]+))\s*;',config):
        value=next(v for v in m.groups() if v is not None).decode()
        if not value.startswith('/') or '$' in value:continue
        p=Path(value)
        if any(p.is_relative_to(Path(q)) for q in ('/var/www','/srv','/opt','/usr/share/nginx/html')):out.add(p)
    return out

def locate(config,route,body):
    rel='index.html' if route=='/' else route[1:]
    candidates=set()
    for root in roots(config):
        for p in ((root/rel,root/Path(rel).name) if root.is_dir() else (root,)):
            if not p.is_file() or p.name!=Path(rel).name:continue
            try:
                q=trusted(p)
                if q.read_bytes()==body:candidates.add(q)
            except (OSError,RuntimeError):pass
    if route in (REG,REG_CSS):
        known=Path('/opt/teyza-public-registration-site')/rel
        if known.is_file():
            q=trusted(known)
            if q.read_bytes()==body:candidates.add(q)
    need(len(candidates)==1,'No unique trusted static source for '+route+'; no changes made')
    return candidates.pop()

def atomic(path,data,meta):
    fd,name=tempfile.mkstemp(prefix='.teyza-premium-',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            os.fchown(f.fileno(),meta.st_uid,meta.st_gid)
            os.fchmod(f.fileno(),stat.S_IMODE(meta.st_mode))
            f.write(data);f.flush();os.fsync(f.fileno())
        os.replace(name,path)
    finally:
        if os.path.lexists(name):os.unlink(name)

def test():
    root=Path('web/app-first/public')
    specs={REG:root/'business-registration-public.html',REG_CSS:root/'business-registration-real.css',
           '/':root/'index.html',HOME_CSS:root/'assets/app-first.css',DEMO:root/'assets/app-demo.js'}
    for route,path in specs.items():
        if not path.exists():continue
        raw=path.read_bytes()
        need(transform(route,raw)==raw,'Repository content not in refreshed form: '+route)
    if (root/'index.html').exists():
        home=(root/'index.html').read_text()
        for anchor in ('data-teyza-demo','data-demo-panel="0"','data-demo-panel="4"','preview-profile-copy','/business-registration-public.html','/download.html'):
            need(anchor in home,'Missing homepage contract: '+anchor)
        reg=(root/'business-registration-public.html').read_text()
        for anchor in ('id="pilot-gate"','id="pilot-signin" hidden','id="pilot-intent"','id="pilot-phone"','id="pilot-evidence-location"','registration-public-identity.mjs'):
            need(anchor in reg,'Missing registration contract: '+anchor)
        for provider in ('google','apple','facebook'):
            need(reg.count('data-provider="'+provider+'"')==1,'Provider contract changed')
        for image in ('phone-shopping.webp','spaza-owner.webp','local-delivery.webp','essentials.webp','demo-bread.webp','wordmark.svg'):
            need((root/'assets/app'/image).is_file(),'Missing existing media: '+image)
    # Reconstruct the original home page and simulate the VPS copy variation.
    if (root/'index.html').exists():
        original=home
        if 'teyza-diverse-' in original:
            import runpy
            original=runpy.run_path('tools/vps-deployment/install-diverse-business-photos.py')['patch_page']('/',original,True)
        for before, after in reversed(PATCH['home']):
            need(original.count(after)==1,'Unexpected updated homepage fixture')
            original=original.replace(after,before,1)
        copy=next(iter(OPTIONAL_HOME_COPY))
        alternate='Existing approved business listing and seller membership information.'
        need(original.count(copy)==1,'Missing original business-plan wording')
        variant=original.replace(copy,alternate,1)
        updated=transform('/',variant.encode()).decode()
        need(alternate in updated and 'p-photo-mosaic' in updated and 'preview-profile-copy' in updated,'Live marketing copy preservation failed')
        need(transform('/',updated.encode()).decode()==updated,'Live variant is not idempotent')
        try:
            transform('/',original.replace(copy,copy+copy,1).encode())
        except RuntimeError:
            pass
        else:
            raise RuntimeError('Duplicate old markup was accepted')
    print('PREMIUM PUBLIC WEBSITE SOURCE CHECKS PASSED',flush=True)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('action',choices=['test','preflight','install'])
    a=parser.parse_args()
    if a.action=='test':test();return
    need(os.geteuid()==0,'Run on Teyza VPS with sudo')
    os.umask(0o077)
    with open('/run/lock/teyza-public-notice.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        config=trusted(SITE).read_bytes()
        dump=run(['nginx','-T'])
        need(dump.count(config)==1,'Active Teyza site configuration not verified')
        for route in ('/registration-release/business-registration-form.css','/registration-release/js/registration-public-identity.mjs',
                      '/assets/app/wordmark.svg','/assets/app/phone-shopping.webp','/assets/app/spaza-owner.webp',
                      '/assets/app/local-delivery.webp','/assets/app/essentials.webp','/assets/app/demo-bread.webp','/download.html'):
            fetch(route)
        plan={}
        for route in (REG,REG_CSS,'/',HOME_CSS,DEMO):
            old=fetch(route)
            path=locate(config,route,old)
            new=transform(route,old)
            need(len(new)<4000000,'Unexpected candidate size')
            plan[route]=(path,old,new,path.stat())
            print('VERIFIED STATIC SOURCE:',route,str(path),flush=True)
        need(len(set(item[0] for item in plan.values()))==len(plan),'Aliased target files')
        print('PREFLIGHT PASSED: static website only; no authentication or payment code changed.',flush=True)
        if a.action=='preflight':return
        backup=Path(tempfile.mkdtemp(prefix='teyza-premium-web-backup-',dir='/root'))
        changed=[]
        try:
            need(run(['nginx','-T'])==dump,'Concurrent Nginx configuration change')
            for i,(route,(path,old,new,meta)) in enumerate(plan.items()):
                need(path.read_bytes()==old,'Concurrent public asset change')
                if old==new:continue
                save=backup/(str(i)+'-'+path.name);save.write_bytes(old)
                with (backup/'paths.txt').open('a') as f:f.write(str(save)+' '+str(path)+'\n')
                atomic(path,new,meta);changed.append(route)
            for route,(path,old,new,meta) in plan.items():
                need(fetch(route)==new,'Served asset does not match: '+route)
            need(run(['nginx','-T'])==dump,'Nginx configuration changed')
        except BaseException:
            for route in reversed(changed):
                path,old,new,meta=plan[route]
                need(path.read_bytes()==new,'Concurrent change; inspect backup')
                atomic(path,old,meta)
            print('Original static assets restored. Backup:',backup,flush=True)
            raise
        print('PREMIUM TEYZA WEBSITE ACTIVE AND VERIFIED.',flush=True)
        print('Private backup:',backup,flush=True)

if __name__=='__main__':
    try:main()
    except Exception as exc:
        print('STOPPED:',str(exc),flush=True)
        raise SystemExit(1)
