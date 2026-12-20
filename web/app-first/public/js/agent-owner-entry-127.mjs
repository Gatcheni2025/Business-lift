export const PLAY='https://play.google.com/store/apps/details?id=com.asiyedriver.asiye';
export const APP_STORE='https://apps.apple.com/za/app/teyza/id6827037733';
export function ownerDestination(hash,platform){
 if(!/^#(?:setup\.)?[A-Za-z0-9_-]{43}$/.test(hash))return null;
 return platform==='android'?PLAY:platform==='ios'?APP_STORE:'desktop';
}
export function devicePlatform(nav){
 if(/Android/i.test(nav.userAgent))return 'android';
 if(/iPhone|iPad|iPod/i.test(nav.userAgent)||(nav.platform==='MacIntel'&&nav.maxTouchPoints>1))return 'ios';
 return 'desktop';
}
if(typeof document!=='undefined'){
 const dest=ownerDestination(location.hash,devicePlatform(navigator));
 if(dest){
  // Verified OS links open the installed app before this page is reached.
  // No invitation, password ticket or OTP is sent to either store.
  const main=document.querySelector('main');
  main.replaceChildren();
  const section=document.createElement('section');section.className='panel';
  const h=document.createElement('h1');h.textContent='Continue in the Teyza app';
  const p=document.createElement('p');p.textContent='Download or update Teyza, then return to your original WhatsApp or SMS and open the same private link to complete verification.';
  section.append(h,p);
  for(const [title,url] of [['Google Play',PLAY],['Apple App Store',APP_STORE]]){
   const a=document.createElement('a');a.href=url;a.rel='noreferrer';a.textContent=title;a.className='secondary';section.append(a,document.createTextNode(' '));
  }
  main.append(section);
  if(dest!=='desktop')location.replace(dest);
 }else{
  import('./agent-native-pilot-owner-evidence-v2.mjs?wizard=126').catch(()=>{const notice=document.getElementById('notice');if(notice)notice.textContent='Registration is unavailable. Please try again later.';});
 }
}
