'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {openDirectory, DEFAULT_DB} = require('./open-directory');

async function verifyPackage() {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(DEFAULT_DB)) hash.update(chunk);
  if (hash.digest('hex') !== '80f2caa72deaf9a5940a24afb73b15c16df71e2df5f7f604d02836d6082a1fbd') {
    throw Error('The database differs from the reviewed national snapshot.');
  }
  const directory = openDirectory(DEFAULT_DB, {requireNational: true});
  try {
    if (directory.health().rows !== 398712) throw Error('Unexpected national listing count.');
  } finally {
    directory.close();
  }
  // The release owner supplies the reviewed notice for this exact release.
  const notice = fs.readFileSync(path.join(__dirname, 'data', 'ATTRIBUTION.txt'), 'utf8');
  for (const source of ['Overture', 'Overture-signals', 'Foursquare', 'AllThePlaces', 'Microsoft', 'Meta', 'Uberall', 'PinMeTo', 'DAC']) {
    if (!notice.toLowerCase().includes(source.toLowerCase())) throw Error('Release attribution missing ' + source);
  }
  console.log('Verified the national database checksum, listing count and presence of source credits.');
}

if (require.main === module) verifyPackage().catch(error => {
  console.error('Directory package verification failed.', error.message);
  process.exitCode = 1;
});
module.exports = {verifyPackage};
