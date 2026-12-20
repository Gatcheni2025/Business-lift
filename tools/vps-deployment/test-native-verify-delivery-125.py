#!/usr/bin/env python3
"""One consented Verify test per interactive run; never writes Teyza account data."""
import argparse
import base64
import getpass
import json
import os
import re
import stat
import sys
import time
import unittest
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, build_opener, HTTPRedirectHandler, ProxyHandler

CONFIG = Path('/etc/teyza-agent-assist/twilio.json')
SERVICE = 'VA716b690fe3ba56d700e4b0614f81deed'
SENDER = 'XE26abd53719c117327536cdd1dc5c4f56'
VERIFY = 'https://verify.twilio.com/v2'
SENDER_URL = 'https://messaging.twilio.com/v2/Channels/Senders/' + SENDER

def require(condition, message):
    if not condition:
        raise RuntimeError(message)

def sid(prefix, value):
    return isinstance(value, str) and re.fullmatch(prefix + '[0-9a-fA-F]{32}', value) is not None

def normalize(value):
    value = re.sub(r'[ ()-]', '', value.strip())
    if re.fullmatch(r'0[1-9][0-9]{8}', value):
        value = '+27' + value[1:]
    require(re.fullmatch(r'\+27[1-9][0-9]{8}', value), 'Invalid South African mobile number')
    return value

def config():
    s = CONFIG.lstat()
    require(stat.S_ISREG(s.st_mode) and s.st_uid == 0 and s.st_nlink == 1
            and not s.st_mode & 0o077 and CONFIG.resolve() == CONFIG,
            'Unexpected private configuration file')
    c = json.loads(CONFIG.read_bytes())
    require(c.get('serviceSid') == SERVICE and
            all(sid('VA', c.get(k)) and c[k] != SERVICE for k in
                ('directVerifyServiceSid', 'pilotVerifyServiceSid')),
            'Dedicated Verify service mismatch')
    require(sid('AC', c.get('accountSid')) and
            (sid('AC', c.get('username')) or sid('SK', c.get('username'))) and
            isinstance(c.get('password'), str) and bool(c['password']),
            'Private credentials unavailable')
    return c

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def request(c, url, data=None):
    require(url == SENDER_URL or url.startswith(VERIFY + '/Services/' + SERVICE)
            or url.startswith(VERIFY + '/Attempts?'), 'Unexpected provider endpoint')
    auth = base64.b64encode((c['username'] + ':' + c['password']).encode()).decode()
    body = urlencode(data).encode() if data is not None else None
    req = Request(url, data=body, headers={'Authorization': 'Basic ' + auth,
                  'Accept': 'application/json',
                  'Content-Type': 'application/x-www-form-urlencoded'})
    try:
        with build_opener(ProxyHandler({}), NoRedirect()).open(req, timeout=20) as response:
            raw = response.read(1000001)
            require(len(raw) <= 1000000, 'Provider response too large')
            return json.loads(raw)
    except HTTPError as exc:
        raise RuntimeError('Provider HTTP ' + str(exc.code) + '; no automatic resend') from None
    except URLError:
        raise RuntimeError('Provider transport uncertain; no automatic resend') from None

def preflight(c):
    service = request(c, VERIFY + '/Services/' + SERVICE)
    require(service.get('sid') == SERVICE and service.get('account_sid') == c['accountSid']
            and service.get('code_length') == 6 and service.get('custom_code_enabled') is not True
            and service.get('psd2_enabled') is not True, 'Verify service settings differ')
    sender = request(c, SENDER_URL)
    require(sender.get('sid') == SENDER and sender.get('status') == 'ONLINE'
            and re.fullmatch(r'whatsapp:\+[1-9][0-9]{7,14}', sender.get('sender_id', ''))
            and sender['sender_id'].endswith('2960'), 'Dedicated WhatsApp sender not online')
    print('DEDICATED_VERIFY_SERVICE_CONFIRMED; WHATSAPP_2960_ONLINE')
    print('Provider metadata alone does not establish sender binding or fallback delivery.')
    return sender['sender_id'][9:]

def classify(rows, account, verification, phone, mode, observed):
    matched = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        data = row.get('channel_data') or {}
        if (row.get('account_sid') == account and row.get('service_sid') == SERVICE
            and row.get('verification_sid', data.get('verification_sid')) == verification
            and data.get('to') == phone and row.get('channel') in ('sms', 'whatsapp', 'rbm')):
            matched.append((row['channel'], row.get('conversion_status'),
                            data.get('message_status')))
    channel = 'sms' if mode in ('sms', 'fallback') else 'whatsapp'
    accepted = any(ch == channel and conversion == 'converted'
                   for ch, conversion, _ in matched)
    # There was exactly one requested verification. For fallback, insist on both
    # attempts and actual recipient-reported SMS delivery, not merely a queued SMS.
    if mode == 'fallback':
        accepted = accepted and any(ch == 'whatsapp' for ch, _, _ in matched)
    return accepted and observed == channel, sorted({ch for ch, _, _ in matched})

def run_test(c, mode, sender):
    require(sys.stdin.isatty() and sys.stderr.isatty(), 'Interactive terminal required')
    print('One live OTP may incur a Twilio fee. No account or payment will be created.')
    if mode == 'fallback':
        print('Use an SMS-capable recipient without WhatsApp; no automatic resend will be made.')
    require(input('Type SEND ONE CONSENTED OTP to confirm: ').strip() ==
            'SEND ONE CONSENTED OTP', 'Test not authorised')
    phone = normalize(getpass.getpass('Consenting recipient mobile (hidden): '))
    require(phone != sender, 'Do not test on the dedicated sender')
    start_channel = 'sms' if mode == 'sms' else 'whatsapp'
    base = VERIFY + '/Services/' + SERVICE
    v = request(c, base + '/Verifications', {'To': phone, 'Channel': start_channel})
    ve = v.get('sid')
    require(sid('VE', ve) and v.get('service_sid') == SERVICE and
            v.get('account_sid') == c['accountSid'] and v.get('to') == phone
            and v.get('status') == 'pending', 'Start outcome not confirmed; do not resend')
    print('ONE_VERIFICATION_STARTED; WAIT FOR THE RECIPIENT TO RECEIVE THE CODE')
    observed = input('Actual delivery channel [whatsapp/sms/none]: ').strip().lower()
    require(observed in ('sms', 'whatsapp'), 'Delivery not confirmed; no retry')
    if observed == 'whatsapp':
        require(input('Was the sender number ending 2960? [yes/no]: ').strip() == 'yes',
                'Dedicated sender not independently confirmed')
    otp = getpass.getpass('Received six-digit OTP (hidden; one check): ').strip()
    require(re.fullmatch(r'[0-9]{6}', otp), 'Invalid OTP format; no check sent')
    checked = request(c, base + '/VerificationCheck', {'VerificationSid': ve, 'Code': otp})
    del otp
    require(checked.get('sid') == ve and checked.get('service_sid') == SERVICE
            and checked.get('account_sid') == c['accountSid'] and checked.get('to') == phone
            and checked.get('status') == 'approved', 'Verification not approved')
    print('OTP_CONFIRMED; CHECKING_PROVIDER_ATTEMPT_METADATA')
    query = VERIFY + '/Attempts?' + urlencode({'VerifyServiceSid': SERVICE,
                                                'VerificationSid': ve, 'PageSize': 20})
    for i in range(6):
        records = request(c, query)
        require(isinstance(records.get('attempts'), list), 'Attempt metadata unavailable')
        ok, channels = classify(records['attempts'], c['accountSid'], ve, phone, mode, observed)
        if ok:
            print('Provider attempt channels:', ','.join(channels))
            print('LIVE_' + mode.upper() + '_DELIVERY_CONFIRMED; NO_TEYZA_ACCOUNT_CHANGE')
            return
        if i < 5:
            time.sleep(5)
    print('Provider attempt channels:', ','.join(channels) or 'none')
    raise RuntimeError('OTP verified but requested delivery/fallback path not proven')

class Fixtures(unittest.TestCase):
    def test_classify(self):
        account, ve, phone = 'AC'+'a'*32, 'VE'+'b'*32, '+27710000001'
        def attempt(channel, conversion='converted', account_sid=account):
            return {'account_sid':account_sid,'service_sid':SERVICE,'verification_sid':ve,
                    'channel':channel,'conversion_status':conversion,
                    'channel_data':{'to':phone, 'message_status':'delivered'}}
        args = (account, ve, phone)
        wa, sms = attempt('whatsapp'), attempt('sms')
        self.assertTrue(classify([wa], *args, 'whatsapp', 'whatsapp')[0])
        self.assertTrue(classify([sms], *args, 'sms', 'sms')[0])
        self.assertTrue(classify([attempt('whatsapp','unconverted'), sms], *args, 'fallback', 'sms')[0])
        self.assertFalse(classify([sms], *args, 'fallback', 'sms')[0])
        self.assertFalse(classify([wa,sms], *args, 'fallback', 'whatsapp')[0])
        self.assertFalse(classify([attempt('sms','unconverted')], *args, 'sms', 'sms')[0])
        self.assertFalse(classify([attempt('sms',account_sid='AC'+'c'*32)], *args, 'sms', 'sms')[0])
    def test_normalize(self):
        self.assertEqual(normalize('071 000 0001'), '+27710000001')
        with self.assertRaises(RuntimeError):
            normalize('not a phone')

def main():
    p = argparse.ArgumentParser()
    p.add_argument('mode', choices=('audit', 'whatsapp', 'sms', 'fallback', 'self-test'))
    a = p.parse_args()
    if a.mode == 'self-test':
        result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(Fixtures))
        sys.exit(0 if result.wasSuccessful() else 1)
    require(os.geteuid() == 0, 'Root required')
    c = config()
    sender = preflight(c)
    if a.mode == 'audit':
        print('READ_ONLY_CHECK_COMPLETE; NO_OTP_SENT')
    else:
        run_test(c, a.mode, sender)

if __name__ == '__main__':
    try:
        main()
    except Exception as e:
        print('STOPPED: ' + (str(e) if isinstance(e, RuntimeError) else type(e).__name__), file=sys.stderr)
        sys.exit(1)
