#!/usr/bin/env python3
"""Call the existing authenticated private manager import endpoint, never expose auth."""
import http.client,base64,os,re,stat
def main():
 f='/var/lib/teyza-supplier-manager/dashboard.key'
 fd=os.open(f,os.O_RDONLY|os.O_NOFOLLOW)
 try:
  st=os.fstat(fd)
  if not stat.S_ISREG(st.st_mode) or st.st_mode&0o077 or st.st_size>128:raise RuntimeError('Unsafe dashboard credential')
  key=os.read(fd,128).strip()
 finally:os.close(fd)
 if not re.fullmatch(b'[a-f0-9]{64}',key):raise RuntimeError('Unexpected credential format')
 host='127.0.0.1:18443'
 headers={'Authorization':'Basic '+base64.b64encode(b'teyza:'+key).decode(),'Host':host}
 def request(method,path,body=None,extra=None):
  conn=http.client.HTTPConnection('127.0.0.1',18443,timeout=45)
  try:
   conn.request(method,path,body=body,headers={**headers,**(extra or {})})
   r=conn.getresponse();data=r.read(4*1024*1024+1)
   if len(data)>4*1024*1024:raise RuntimeError('Private dashboard response too large')
   return r.status,data
  finally:conn.close()
 status,body=request('GET','/?provider=cj&mode=live')
 if status!=200:raise RuntimeError('Private dashboard unavailable: HTTP '+str(status))
 matches=set(re.findall(b'name="csrf" value="([a-f0-9]{64})"',body))
 if len(matches)!=1:raise RuntimeError('Private import form not recognized')
 status,_=request('POST','/scan','csrf='+matches.pop().decode(),{'Origin':'http://'+host,'Content-Type':'application/x-www-form-urlencoded'})
 if status!=303:raise RuntimeError('Private scan refused: HTTP '+str(status))
 print('PRIVATE_MANAGER_SCAN_ACCEPTED')
if __name__=='__main__':
 try:main()
 except Exception as e:print('Private scan stopped:',str(e) if isinstance(e,RuntimeError) else type(e).__name__);raise SystemExit(1)
