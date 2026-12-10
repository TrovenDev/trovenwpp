// Troven source-build patch. Frozen dependency graph is supplied by upstream package-lock.
'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const {transform} = require('./apply.cjs');
const root = process.argv[2];
const read = p => fs.readFileSync(root + p, 'utf8');
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
if (JSON.parse(read('/package.json')).version !== '2.4.0') throw Error('Expected rc2 source package version 2.4.0');
if (JSON.parse(read('/node_modules/baileys/package.json')).version !== '7.0.0-rc.9') throw Error('Expected Baileys rc.9');
const file = '/node_modules/baileys/lib/Socket/messages-recv.js';
const original = read(file), patched = transform(original);
fs.writeFileSync(root + file, patched);
fs.writeFileSync('/opt/troven/build-manifest.json', JSON.stringify({upstream:'5624bdaea81c58e4db60fe2a3a8de7c48bba1e60',patch:'status-ack-v1',baileys:'7.0.0-rc.9',before:sha(original),after:sha(patched)},null,2));
