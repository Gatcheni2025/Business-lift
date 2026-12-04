'use strict';

const crypto = require('node:crypto');
const {phone: normalizePhone} = require('./onboarding');

function reject(status, message) {
  throw Object.assign(new Error(message), {status});
}

const invalid = () => reject(400, 'The WhatsApp code is incorrect or expired. Request a new code.');
const original = () => reject(403, 'Use your original sign-in method. You can enable WhatsApp from your business account once your number is verified.');

function personal(user) {
  if (!user || user.disabled || Object.keys(user.customClaims || {}).length ||
      user.multiFactor?.enrolledFactors?.length) original();
}

function createWhatsAppLogin({db, auth, key, send, clock = Date.now}) {
  const digest = (...parts) => crypto.createHmac('sha256', key()).update(JSON.stringify(['wa-login-v1', ...parts])).digest('hex');
  const binding = uid => db.doc('teyzaWhatsAppLoginBindings/' + uid);
  const newAccount = /^wa_[a-f0-9-]{36}$/;

  async function start(phone, ip) {
    const challenge = crypto.randomBytes(24).toString('hex');
    const code = String(crypto.randomInt(1000000)).padStart(6, '0');
    const now = clock();
    const challengeRef = db.doc('teyzaWhatsAppLoginChallenges/' + digest('phone', phone));
    const limits = [[digest('number', phone), 6], [digest('network', ip), 40], ['total', 2000]];
    await db.runTransaction(async tx => {
      const recent = (await tx.get(challengeRef)).data();
      const refs = limits.map(([id]) => db.doc('teyzaWhatsAppLoginLimits/' + id));
      const counts = await Promise.all(refs.map(ref => tx.get(ref)));
      const day = Math.floor(now / 86400000);
      const used = counts.map(s => s.data()?.day === day ? s.data().count : 0);
      if (recent?.sentAt > now - 60000 || used.some((v, i) => v >= limits[i][1]))
        reject(429, 'Too many requests. Please try again later.');
      refs.forEach((ref, i) => tx.set(ref, {day, count: used[i] + 1, expiresAt: new Date((day + 2) * 86400000)}));
      tx.set(challengeRef, {challenge, proof: digest(challenge, phone, code), attempts: 0, sentAt: now, expiresAt: new Date(now + 300000)});
    });
    await send(phone, code);
    return {challenge};
  }

  async function verify(phone, challenge, code) {
    if (!/^[0-9a-f]{48}$/.test(challenge) || !/^\d{6}$/.test(code)) invalid();
    const ref = db.doc('teyzaWhatsAppLoginChallenges/' + digest('phone', phone));
    const valid = await db.runTransaction(async tx => {
      const entry = (await tx.get(ref)).data();
      if (!entry || entry.challenge !== challenge || entry.sentAt + 300000 <= clock() || entry.attempts >= 5) return false;
      const ok = crypto.timingSafeEqual(Buffer.from(entry.proof, 'hex'), Buffer.from(digest(challenge, phone, code), 'hex'));
      // Keep the cooldown even after a correct, single-use code.
      tx.update(ref, {attempts: ok ? 5 : entry.attempts + 1});
      return ok;
    });
    if (!valid) invalid();

    let user;
    try { user = await auth.getUserByPhoneNumber(phone); }
    catch (err) {
      if (err.code !== 'auth/user-not-found') throw err;
      try { user = await auth.createUser({uid: 'wa_' + crypto.randomUUID(), phoneNumber: phone}); }
      catch (conflict) {
        if (conflict.code !== 'auth/phone-number-already-exists') throw conflict;
        user = await auth.getUserByPhoneNumber(phone);
      }
    }
    personal(user);
    if (user.phoneNumber !== phone || (!newAccount.test(user.uid) &&
        (await binding(user.uid).get()).data()?.number !== digest('binding', phone))) original();
    return {token: await auth.createCustomToken(user.uid,{teyzaWhatsAppLogin:true})};
  }

  return async (body, ip, bearer) => {
    if (body?.action === 'enable') {
      const identity = await auth.verifyIdToken(bearer, true).catch(original);
      if (!['google.com', 'apple.com'].includes(identity.firebase?.sign_in_provider) ||
          !(identity.auth_time > clock() / 1000 - 300)) original();
      const user = await auth.getUser(identity.uid);
      personal(user);
      if (!user.phoneNumber || !user.providerData?.some(p => p.providerId === 'phone' && p.phoneNumber === user.phoneNumber)) original();
      await binding(user.uid).set({number: digest('binding', user.phoneNumber)});
      return {enabled: true};
    }
    const phone = normalizePhone(body?.phone);
    if (body.action === 'start') return start(phone, ip);
    if (body.action === 'verify') return verify(phone, body.challenge, body.code);
    reject(400, 'Unknown sign-in request.');
  };
}

async function sendLoginCode({token, sender, template, language, version}, phone, code) {
  const params = [{type: 'text', text: code}];
  const response = await fetch('https://graph.facebook.com/' + version + '/' + sender + '/messages', {
    method: 'POST', signal: AbortSignal.timeout(10000),
    headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
    body: JSON.stringify({messaging_product: 'whatsapp', to: phone.slice(1), type: 'template',
      template: {name: template, language: {code: language}, components: [
        {type: 'body', parameters: params}, {type: 'button', sub_type: 'url', index: '0', parameters: params}
      ]}})
  });
  if (!response.ok || !(await response.json()).messages?.[0]?.id)
    reject(503, 'WhatsApp could not send a code. Try again later or use your original sign-in method.');
}
module.exports = {createWhatsAppLogin, sendLoginCode};
