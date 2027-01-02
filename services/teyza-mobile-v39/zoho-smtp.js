'use strict';
// Zoho Mail SMTP for Teyza transactional mail. Credentials stay in env vars.
const net=require('node:net'),tls=require('node:tls');

const HOSTS=new Set(['smtp.zoho.com','smtp.zoho.eu','smtp.zoho.in','smtp.zoho.com.au','smtp.zoho.jp','smtp.zoho.sa']);

function smtpConfig(env=process.env){
 const host=String(env.ZOHO_SMTP_HOST||'').trim().toLowerCase();
 const port=Number(env.ZOHO_SMTP_PORT||465);
 const user=String(env.ZOHO_SMTP_USER||'').trim();
 const pass=String(env.ZOHO_SMTP_PASS||'');
 const from=String(env.MAIL_FROM||'').trim();
 if(!host||!user||!pass||!from)return null;
 if(!HOSTS.has(host))throw Object.assign(new Error('ZOHO_SMTP_HOST must be a Zoho SMTP host.'),{code:'ZOHO_SMTP_HOST'});
 if(!Number.isInteger(port)||port<1||port>65535)throw Object.assign(new Error('ZOHO_SMTP_PORT is invalid.'),{code:'ZOHO_SMTP_PORT'});
 return {host,port,user,pass,from,secure:port===465};
}

function encode(value){return Buffer.from(String(value),'utf8').toString('base64');}

function createZohoSmtp({config=smtpConfig(),connect}={}){
 if(!config)return null;
 const open=connect||((options)=>options.secure?tls.connect(options):net.connect(options));
 function session(){
  return new Promise((resolve,reject)=>{
   const socket=open({host:config.host,port:config.port,servername:config.host,secure:config.secure});
   let buffer='';
   const pending=[],queued=[];
   const fail=error=>{socket.destroy();reject(error);};
   socket.setTimeout(15000,()=>fail(Object.assign(new Error('Zoho SMTP timed out.'),{code:'ZOHO_SMTP_TIMEOUT'})));
   socket.on('error',fail);
   socket.on('data',chunk=>{
    buffer+=chunk.toString('utf8');
    if(!buffer.endsWith('\n'))return;
    const lines=buffer.split(/\r?\n/).filter(Boolean);buffer='';
    const last=lines.at(-1)||'';
    if(/^\d{3}-/.test(last))return;
    const waiter=pending.shift();
    if(waiter)waiter(last);else queued.push(last);
   });
   const read=()=>queued.length?Promise.resolve(queued.shift()):new Promise(res=>pending.push(res));
   const write=line=>new Promise((res,rej)=>{socket.write(line+'\r\n',err=>err?rej(err):res());});
   resolve({socket,read,write,fail});
  });
 }
 async function send({to,subject,text}){
  if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to||''))throw Object.assign(new Error('Recipient email is invalid.'),{code:'ZOHO_SMTP_RECIPIENT'});
  const {socket,read,write}=await session();
  const expect=async code=>{
   const line=await read();
   if(!String(line).startsWith(String(code)))throw Object.assign(new Error('Zoho SMTP rejected the message.'),{code:'ZOHO_SMTP_REJECTED',detail:String(line).slice(0,80)});
   return line;
  };
  try{
   await expect(220);
   await write('EHLO teyza.co.za');await expect(250);
   if(!config.secure){
    await write('STARTTLS');await expect(220);
    // The injected test transport can mark the socket as already upgraded.
    if(typeof socket.startTls==='function')await socket.startTls();
    await write('EHLO teyza.co.za');await expect(250);
   }
   await write('AUTH LOGIN');await expect(334);
   await write(encode(config.user));await expect(334);
   await write(encode(config.pass));await expect(235);
   await write('MAIL FROM:<'+config.from+'>');await expect(250);
   await write('RCPT TO:<'+to+'>');await expect(250);
   await write('DATA');await expect(354);
   const body=['From: Teyza <'+config.from+'>','To: <'+to+'>','Subject: '+subject,'MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8','',text.replace(/^\./gm,'..'),'.'].join('\r\n');
   await write(body);await expect(250);
   await write('QUIT');
   socket.end();
   return {sent:true};
  }catch(error){
   socket.destroy();
   throw error;
  }
 }
 return {send,config};
}

module.exports={smtpConfig,createZohoSmtp,HOSTS};
