// Troven status-ack-v1: status ACK backport. No dependency upgrades.
const fs = require('node:fs');
const crypto = require('node:crypto');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
function transform(source) {
  if (/CB:status|const handleStatus\s*=/.test(source)) throw Error('Existing status handler: manual review required');
  const anchors = ['    const handleNotification = async (node) => {', "            ['notification', handleNotification]", "    ws.on('CB:ack,class:message', (node) => {"];
  for (const a of anchors) if (source.split(a).length !== 2) throw Error('Unexpected source layout: ' + a);
  const handler = [
    '    // Modified by Troven: ACK status without interrupting the offline queue.',
    '    const handleStatus = async (node) => {',
    '        try {',
    '            await sendMessageAck(node);',
    '        } catch (error) {',
    "            onUnexpectedError(error, 'acking status');",
    '        }', '    };', ''
  ].join('\n');
  return source.replace(anchors[0], handler + anchors[0])
    .replace(anchors[1], anchors[1] + ",\n            ['status', handleStatus]")
    .replace(anchors[2], ["    ws.on('CB:status', async (node) => {", "        await processNode('status', node, 'handling status', handleStatus);", '    });', anchors[2]].join('\n'));
}
if (require.main === module) {
  const [root, hash, base] = process.argv.slice(2);
  if (hash !== 'auto' && !/^[a-f0-9]{64}$/.test(hash || '')) throw Error('Original SHA256 required');
  if (!/^evoapicloud\/evolution-api@sha256:[a-f0-9]{64}$/.test(base || '')) throw Error('Installed image RepoDigest required');
  const ev = JSON.parse(fs.readFileSync(root + '/package.json')).version;
  const ba = JSON.parse(fs.readFileSync(root + '/node_modules/baileys/package.json')).version;
  if (!['2.4.0','2.4.0-rc2'].includes(ev) || ba !== '7.0.0-rc.9') throw Error('Version mismatch');
  const target = root + '/node_modules/baileys/lib/Socket/messages-recv.js';
  const original = fs.readFileSync(target);
  if (hash === 'auto' && base !== 'evoapicloud/evolution-api@sha256:b4a18ed5213d34a0845f841ba9afae1b67940457d021b42af863eae67dc2cfbd') throw Error('Automatic hashing requires the Troven pinned base');
  if (hash !== 'auto' && sha(original) !== hash) throw Error('Original SHA256 mismatch');
  const patched = transform(original.toString('utf8'));
  fs.writeFileSync(target, patched);
  fs.writeFileSync('/opt/troven/build-manifest.json', JSON.stringify({base,evolution:ev,baileys:ba,patch:'status-ack-v1',before:sha(original),after:sha(patched)}, null, 2));
}
module.exports = {transform};
