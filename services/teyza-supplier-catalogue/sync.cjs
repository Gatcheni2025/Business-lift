'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {syncCJ,cjToken,syncCobra,syncGadgetGyz}=require('./catalogue.cjs');
const env=process.env;
process.umask(0o077);
async function writePrivate(file,value){
  const temp=file+'.'+randomUUID()+'.tmp';
  try{await fs.writeFile(temp,JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});await fs.rename(temp,file);}
  finally{await fs.rm(temp,{force:true});}
}
async function readPrivate(file,max=8*1024*1024){
  const st=await fs.lstat(file);
  if(!st.isFile()||st.size>max||(st.mode&0o077)!==0)throw Error('Use a private 0600 input file');
  return fs.readFile(file,'utf8');
}
async function main(){
  const provider=process.argv[2];
  if(process.argv.length!==3||!['cj','cobra','gadgetgyz'].includes(provider))throw Error('Usage: node sync.cjs cj|cobra|gadgetgyz');
  const dir=env.TEYZA_SUPPLIER_STAGE_DIR;
  if(!dir||!path.isAbsolute(dir))throw Error('Configure an absolute private staging directory');
  await fs.mkdir(dir,{mode:0o700,recursive:true});
  const st=await fs.lstat(dir);
  if(!st.isDirectory()||(st.mode&0o077)!==0||await fs.realpath(dir)!==path.resolve(dir))throw Error('Staging directory must be private and not a symlink');
  // Avoid concurrent auth or snapshot writes. A crashed run leaves a lock for operator review.
  const lock=path.join(dir,'.'+provider+'.lock');
  const fd=await fs.open(lock,'wx',0o600);
  try{
    const opts={keyword:env.TEYZA_SUPPLIER_KEYWORD,postalCode:env.TEYZA_SUPPLIER_POSTCODE,
      province:env.TEYZA_SUPPLIER_PROVINCE,maxPages:Number(env.TEYZA_SUPPLIER_MAX_PAGES??1),
      maxProducts:Number(env.TEYZA_SUPPLIER_MAX_PRODUCTS??20),maxVariants:Number(env.TEYZA_SUPPLIER_MAX_VARIANTS??2)};
    let rows,mode;
    if(provider==='cj'){
      let token=env.TEYZA_CJ_ACCESS_TOKEN;
      if(!token){
        const key=env.TEYZA_CJ_API_KEY;
        if(!key)throw Error('CJ API access pending');
        const tokenFile=path.join(dir,'.cj-token.json');
        const fingerprint=createHash('sha256').update(key).digest('hex');
        try{
          const cached=JSON.parse(await readPrivate(tokenFile,16384));
          if(cached.fingerprint===fingerprint&&Date.parse(cached.expiry)>Date.now()+300000)token=cached.accessToken;
        }catch(e){if(e.code!=='ENOENT')throw Error('CJ token cache needs operator review');}
        if(!token){
          const issued=await cjToken(key);
          if(Date.parse(issued.expiry)<=Date.now()+300000||!Number.isFinite(Date.parse(issued.expiry)))throw Error('CJ token expiry invalid');
          await writePrivate(tokenFile,{...issued,fingerprint});
          token=issued.accessToken;
        }
      }
      rows=await syncCJ({...opts,accessToken:token,warehouseCountry:env.TEYZA_CJ_WAREHOUSE_COUNTRY??'CN',targetDeliveryDays:Number(env.TEYZA_CJ_TARGET_DELIVERY_DAYS??21),minPriorityStock:Number(env.TEYZA_CJ_MIN_PRIORITY_STOCK??10),onProgress:counts=>console.log(JSON.stringify({provider:'cj',diagnostic:counts}))});mode='live';
    }else if(provider==='cobra'){
      rows=await syncCobra({...opts,apiKey:env.TEYZA_COBRA_API_KEY});
      mode=env.TEYZA_COBRA_API_KEY.startsWith('cc_live_')?'live':'sandbox';
    }else{
      if(!env.TEYZA_GADGETGYZ_FEED_FILE||!env.TEYZA_GADGETGYZ_MAPPING_FILE)throw Error('GadgetGyz approved feed and mapping pending');
      rows=syncGadgetGyz(await readPrivate(env.TEYZA_GADGETGYZ_FEED_FILE),JSON.parse(await readPrivate(env.TEYZA_GADGETGYZ_MAPPING_FILE,65536)));mode='approved_feed';
    }
    const snapshot={schema:1,provider,mode,observedAt:new Date().toISOString(),scope:'private_review_batch_not_complete_catalogue',publicationAllowed:false,orderable:false,entries:rows};
    await writePrivate(path.join(dir,provider+'-'+mode+'.json'),snapshot);
    console.log(JSON.stringify({provider,mode,candidates:rows.length,publicationAllowed:false}));
  }finally{await fd.close();await fs.rm(lock,{force:true});}
}
main().catch(()=>{console.error('Supplier staging failed. Confirm private configuration, account approval, schema, rate limits and previous lock before retrying. No publication occurred.');process.exitCode=1;});
