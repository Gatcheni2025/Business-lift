// Local camera/file capture for the private, OTP-verified owner evidence step.
// The caller supplies an authenticated upload function; no image is sent by
// this module until the owner explicitly presses Upload.
const MAX_BYTES=10*1024*1024;
const TYPES=new Set(['image/jpeg','image/png']);
export const EVIDENCE_SLOTS=Object.freeze([
 Object.freeze({slot:'legal',label:'ID or passport',kinds:['id','passport'],facing:'environment'}),
 Object.freeze({slot:'selfie',label:'Picture of the business owner',kinds:['selfie'],facing:'user'}),
 Object.freeze({slot:'frontage',label:'Picture of the business premises',kinds:['shop_front'],facing:'environment'})
]);
export function validEvidenceFile(file){return !!file&&TYPES.has(file.type)&&Number.isSafeInteger(file.size)&&file.size>0&&file.size<=MAX_BYTES;}
export function cameraError(error){
 switch(error?.name){
  case 'NotAllowedError':case 'SecurityError':return 'Camera access was denied. Allow the camera in your browser site settings, or choose a photo from your device.';
  case 'NotFoundError':case 'DevicesNotFoundError':return 'No camera was found. Connect a camera or choose a photo from your device.';
  case 'NotReadableError':case 'TrackStartError':return 'The camera is in use or unavailable. Close other camera apps, or choose a photo.';
  default:return 'Camera unavailable. Choose a photo from your device instead.';
 }
}
export function locationError(error){
 if(error?.code===1)return 'Location permission was denied. Allow Location in your browser site settings and try again.';
 if(error?.code===2)return 'This device could not determine its location. Use a mobile phone at the business premises or enable location services.';
 if(error?.code===3)return 'Location capture timed out. Move outdoors or use a mobile phone at the business premises, then try again.';
 return 'Location capture failed. Check location services and try again.';
}
export function mountEvidenceCapture({root,upload,slots=EVIDENCE_SLOTS,existingAssets=[],onSaved=()=>{},wizard=false,media=globalThis.navigator?.mediaDevices}={}){
 if(!root||typeof root.replaceChildren!=='function'||typeof upload!=='function')throw Error('Private evidence upload required.');
 const doc=root.ownerDocument,rows=[];let active=true,epoch=0,busy=false,current=0;const savedSlots=new Set(existingAssets.map(a=>a.slot));let progress,summary,prior,next;
 function el(tag,content){const n=doc.createElement(tag);if(content)n.textContent=content;return n;}
 function stop(row){if(row.stream){for(const t of row.stream.getTracks())t.stop();row.stream=null;}row.video.srcObject=null;row.video.hidden=true;row.snap.hidden=true;row.cancel.hidden=true;}
 function stopAll(){epoch++;for(const row of rows)stop(row);}
 const controls=()=>{for(const row of rows){for(const b of [row.camera,row.file,row.kind,row.send])b.disabled=busy||!active;row.send.disabled=busy||!active||!row.photo||!row.consent.checked;}if(wizard&&prior){prior.disabled=busy||current<=0;next.disabled=busy||current>=rows.length-1||!savedSlots.has(rows[current]?.slot);}};
 function renderWizard(){
  if(!wizard||!progress)return;
  progress.value=savedSlots.size;summary.textContent=savedSlots.size+' of '+slots.length+' images loaded securely';
  rows.forEach((row,index)=>row.section.hidden=index!==current);
  if(current===rows.length)summary.textContent='All '+slots.length+' images loaded securely. Continue to confirm your business details.';
  controls();
 }
 function select(row,file){row.photo=null;if(!validEvidenceFile(file)){row.status.textContent='Select a JPEG or PNG image, up to 10 MB.';}else{row.photo=file;row.status.textContent='Photo selected. Tick the consent box and upload privately.';}controls();}
 root.replaceChildren();
 if(wizard){
  root.classList.add('owner-evidence-wizard');
  summary=el('p');summary.setAttribute('role','status');summary.className='wizard-summary';
  progress=el('progress');progress.max=slots.length;progress.value=savedSlots.size;progress.setAttribute('aria-label','Verification photos loaded');
  root.append(summary,progress);
 }
 const explanation=el('p','Choose or take the required images. Only upload with the business owner’s permission. Images are private verification evidence, not public profile photos.');root.append(explanation);
 for(const s of slots){
  const section=el('section');if(wizard)section.className='wizard-photo-step';const h=el('h3',s.label),field=el('label','Choose photo (JPEG or PNG, up to 10 MB)');
  const file=el('input');file.type='file';file.accept='image/jpeg,image/png';field.append(file);
  const kind=el('select');kind.setAttribute('aria-label',s.label+' type');for(const k of s.kinds){const o=el('option',({id:'South African ID',passport:'Passport',selfie:'Owner photo',shop_front:'Business premises'})[k]||k);o.value=k;kind.append(o);}kind.hidden=s.kinds.length===1;
  const camera=el('button','Take photo');camera.type='button';camera.className='secondary';
  const video=el('video');video.hidden=true;video.playsInline=true;video.muted=true;video.autoplay=true;video.setAttribute('aria-label','Camera preview');video.setAttribute('width','320');
  const snap=el('button','Capture photo');snap.type='button';snap.hidden=true;
  const cancel=el('button','Close camera');cancel.type='button';cancel.className='secondary';cancel.hidden=true;
  const consent=el('input');consent.type='checkbox';const consentLabel=el('label');consentLabel.className='check';consentLabel.append(consent,doc.createTextNode(' I consent to this image being used privately for Teyza business verification.'));
  const saved=existingAssets.find(x=>x.slot===s.slot);if(saved&&s.kinds.includes(saved.kind))kind.value=saved.kind;const status=el('p',saved?'Image securely received. You may replace it.':'No image selected.');status.setAttribute('role','status');
  const send=el('button','Upload privately');send.type='button';send.disabled=true;
  const row={section,slot:s.slot,photo:null,stream:null,kind,file,camera,video,snap,cancel,consent,status,send};rows.push(row);section.append(h,kind,field,camera,video,snap,cancel,consentLabel,send,status);root.append(section);
  file.onchange=()=>{stopAll();select(row,file.files?.[0]);file.value='';};consent.onchange=controls;cancel.onclick=()=>{stopAll();status.textContent='Camera closed. Choose or take a photo.';};
  camera.onclick=async()=>{if(busy||!active)return;stopAll();const ticket=epoch;status.textContent='Opening camera…';if(!media?.getUserMedia){status.textContent=cameraError();return;}
   try{const stream=await media.getUserMedia({video:{facingMode:{ideal:s.facing},width:{ideal:1280},height:{ideal:960}},audio:false});if(!active||ticket!==epoch){stream.getTracks().forEach(t=>t.stop());return;}row.stream=stream;video.srcObject=stream;video.hidden=false;await video.play();if(!active||ticket!==epoch){stream.getTracks().forEach(t=>t.stop());return;}snap.hidden=false;cancel.hidden=false;status.textContent='Frame the image clearly, then capture.';}catch(e){if(ticket===epoch){stop(row);status.textContent=cameraError(e);}}
  };
  snap.onclick=()=>{if(!active||busy||!row.stream||!video.videoWidth||!video.videoHeight)return;const scale=Math.min(1,2000/Math.max(video.videoWidth,video.videoHeight));const canvas=el('canvas');canvas.width=Math.max(1,Math.round(video.videoWidth*scale));canvas.height=Math.max(1,Math.round(video.videoHeight*scale));const ctx=canvas.getContext('2d');if(!ctx){status.textContent='Photo capture failed. Try a file instead.';return;}ctx.drawImage(video,0,0,canvas.width,canvas.height);stopAll();const ticket=epoch;canvas.toBlob(blob=>{canvas.width=canvas.height=1;if(!active||ticket!==epoch)return;select(row,blob);},'image/jpeg',0.9);};
  send.onclick=async()=>{if(!active||busy||!row.consent.checked||!validEvidenceFile(row.photo))return;stopAll();busy=true;controls();status.textContent='Uploading privately…';if(wizard){status.classList.add('wizard-loading');section.setAttribute('aria-busy','true');}try{const result=await upload({slot:s.slot,kind:kind.value,bytes:row.photo,consent:true});if(!active)return;if(result?.saved!==true||wizard&&(!Array.isArray(result.assets)||!result.assets.some(a=>a.slot===s.slot&&a.kind===kind.value)))throw Error('Unconfirmed upload');row.photo=null;consent.checked=false;status.classList.remove('wizard-loading');status.textContent='✓ Image loaded securely.';if(wizard){savedSlots.add(s.slot);progress.value=savedSlots.size;summary.textContent=savedSlots.size+' of '+slots.length+' images loaded securely';await new Promise(resolve=>setTimeout(resolve,850));if(!active)return;const missing=rows.findIndex(x=>!savedSlots.has(x.slot));current=missing<0?rows.length:missing;renderWizard();}onSaved(result);}catch{if(active)status.textContent='Upload could not be confirmed. Check your connection and try again.';}finally{busy=false;status.classList.remove('wizard-loading');section.removeAttribute('aria-busy');controls();}};
 }
 if(wizard){
  prior=el('button','Previous photo');prior.type='button';prior.className='secondary';
  next=el('button','Next photo');next.type='button';next.className='secondary';
  prior.onclick=()=>{if(!busy&&current>0){stopAll();current--;renderWizard();}};
  next.onclick=()=>{if(!busy&&current<rows.length-1&&savedSlots.has(rows[current].slot)){stopAll();current++;renderWizard();}};
  const nav=el('div');nav.className='wizard-nav';nav.append(prior,next);root.append(nav);
  const missing=rows.findIndex(x=>!savedSlots.has(x.slot));current=missing<0?rows.length:missing;renderWizard();
 }
 controls();
 return {close(){active=false;stopAll();for(const row of rows){row.photo=null;row.file.value='';row.consent.checked=false;}root.replaceChildren();}};
}
