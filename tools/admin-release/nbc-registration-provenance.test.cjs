'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {equivalent,deployedManifest,parseArchiveEntries,verifyArchive,storageIdentity}=require('./nbc-registration-provenance.cjs');
test('Provenance compares exact source and isolated entrypoint without accepting other manifest changes',()=>{
 const original=Buffer.from('{"main":"index.js","dependencies":{"x":"1"}}\n');
 const isolated=Buffer.from(JSON.stringify({main:'index.admin-only.js',dependencies:{x:'1'}},null,2)+'\n');
 assert(deployedManifest(original,isolated));assert(!deployedManifest(original,original));
 assert(!deployedManifest(original,Buffer.from(isolated.toString().replace('"1"','"2"'))));
 assert(equivalent(Buffer.from('a\nb\n'),Buffer.from('a\r\nb\r\n')));assert(!equivalent(Buffer.from('a\nb\n'),Buffer.from('a\r\nb\n')));
});
test('Archive comparison rejects unexpected files, duplicates, traversal and missing executable files',()=>{
 for(const name of ['../other','x/../other','/absolute','x\\other','a.js\na.js'])assert.throws(()=>parseArchiveEntries(name));
 const tracked=new Set(['a.js','b.test.js']);
 const expected=()=>Buffer.from('const a=1;\n');
 assert(verifyArchive(parseArchiveEntries('a.js\n'),tracked,expected,expected).pass);
 assert(!verifyArchive(parseArchiveEntries('b.test.js\n'),tracked,expected,expected).pass);
 assert(!verifyArchive(parseArchiveEntries('a.js\nunknown.js\n'),tracked,expected,expected).pass);
 assert(!verifyArchive(parseArchiveEntries('a.js\n'),tracked,expected,()=>Buffer.from('const a=2;\n')).pass);
});
test('Only immutable resolved source generations for expected function runtime are accepted',()=>{
 const config={buildConfig:{runtime:'nodejs22',entryPoint:'teyzaMobile',sourceProvenance:{resolvedStorageSource:{bucket:'gcf-source-example',object:'function.zip',generation:'123'}}}};
 assert.equal(storageIdentity(config).generation,'123');
 assert.throws(()=>storageIdentity({buildConfig:{runtime:'nodejs22',entryPoint:'teyzaMobile',source:{storageSource:{bucket:'gcf-source-example',object:'function.zip'}}}}));
 assert.throws(()=>storageIdentity({...config,buildConfig:{...config.buildConfig,runtime:'nodejs20'}}));
});
