// Synthetic regression harness; real-image integration is a separate gate.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {transform} = require('./apply.cjs');
const fixture = [
'const handleMessage=async()=>{}; const handleCall=handleMessage; const handleReceipt=handleMessage;',
'    const handleNotification = async (node) => {', '    };',
'const handlers = new Map([',
"            ['notification', handleNotification]", ']);',
"    ws.on('CB:ack,class:message', (node) => {", '    });',
'globalThis.result = {handlers};'
].join('\n');
(async () => {
  const events = new Map(), sent = [], errors = [], routed = [];
  const context = {ws:{on:(k,v)=>events.set(k,v)}, sendMessageAck:async n=>{if(n.fail)throw Error('send failed');sent.push(n);}, onUnexpectedError:(e,c)=>errors.push(c), processNode:async (type,node,label,handler)=>{routed.push(type);await handler(node);}};
  vm.runInNewContext(transform(fixture), context);
  const live={tag:'status',attrs:{id:'live',from:'test',type:'media'}};
  await events.get('CB:status')(live);
  assert.equal(sent[0],live); assert.equal(routed[0],'status');
  const offline=context.result.handlers.get('status');
  await offline({fail:true});
  const pending={tag:'status',attrs:{id:'offline',offline:'true'}};
  await offline(pending);
  assert.equal(sent[1],pending); assert.deepEqual(errors,['acking status']);
  assert.throws(()=>transform(transform(fixture)),/Existing status handler/);
  assert.throws(()=>transform('unexpected'),/Unexpected source layout/);
  console.log('PASS: live routing, offline handler, failure containment, duplicate/layout guards. Synthetic fixture only.');
})().catch(e=>{console.error(e);process.exitCode=1;});
