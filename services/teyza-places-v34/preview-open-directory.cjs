'use strict';
const http=require('node:http'),path=require('node:path');
const {openDirectory,createHandler}=require('./open-directory');
if(process.argv.length!==3){console.error('Usage: node preview-open-directory.cjs <sqlite database>');process.exit(1);}
const file=path.resolve(process.argv[2]),d=openDirectory(file);console.log(JSON.stringify(d.health(),null,2));d.close();
const server=http.createServer(createHandler({file,origins:new Set(['http://127.0.0.1:8787','http://localhost:8787'])}));
server.listen(8787,'127.0.0.1',()=>console.log('LOCAL PREVIEW: http://127.0.0.1:8787/health ; no Google calls or production writes.'));
