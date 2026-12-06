// Existing Teyza Firebase Auth project; no legacy Functions, Places or
// independent SMS subscription. Import only after readiness is confirmed.
import {initializeApp,getApps} from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-app.js';
import {getAuth,setPersistence,browserSessionPersistence,GoogleAuthProvider,OAuthProvider,FacebookAuthProvider,signInWithPopup,signOut,onAuthStateChanged,PhoneAuthProvider,RecaptchaVerifier} from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-auth.js';
const config={apiKey:'AIzaSyC0dFsNcfwuYUbdCN6K2xrG3Ycx6tPvl_U',authDomain:'business-lift-3c19c.firebaseapp.com',projectId:'business-lift-3c19c',storageBucket:'business-lift-3c19c.firebasestorage.app',messagingSenderId:'983479810697',appId:'1:983479810697:web:bd021d86bbe6d787db2458'};
const app=getApps().find(a=>a.name==='teyza-registration')||initializeApp(config,'teyza-registration');
export const auth=getAuth(app);
export const ready=setPersistence(auth,browserSessionPersistence);
export {onAuthStateChanged,signOut};
export async function social(provider){
 const choices={google:()=>new GoogleAuthProvider(),apple:()=>new OAuthProvider('apple.com'),facebook:()=>new FacebookAuthProvider()};
 if(!Object.hasOwn(choices,provider))throw Error('Choose an available sign-in provider.');
 return signInWithPopup(auth,choices[provider]());
}
// Only use after an authenticated, rate-limited gateway permit. This SDK
// call sends an SMS with reCAPTCHA, but does not sign in or create a user.
// The confirmation adapter validates the original Firebase UID and phone.
export async function sendVerification(number,container){
 const verifier=new RecaptchaVerifier(auth,container,{size:'normal'});
 try{return await new PhoneAuthProvider(auth).verifyPhoneNumber(number,verifier);}
 finally{verifier.clear();}
}
