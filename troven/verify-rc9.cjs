// Regression against the real locked npm artifact, with transport mocked.
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict'), crypto=require('node:crypto');
const {transform}=require('./apply.cjs');
const artifact=process.argv[2] || 'validation/baileys-rc9.tgz';
const sourcePath=process.argv[3] || 'validation/baileys/package/lib/Socket/messages-recv.js';
const lock=require('../backend/package-lock.json').packages['node_modules/baileys'];
assert.equal('sha512-'+crypto.createHash('sha512').update(fs.readFileSync(artifact)).digest('base64'),lock.integrity);
const source=transform(fs.readFileSync(sourcePath,'utf8'));
function between(start,end){const i=source.indexOf(start),j=source.indexOf(end,i);assert(i>=0 && j>i);return source.slice(i,j);}
const code=between('    const sendMessageAck =','    const rejectCall =')+
  between('    const handleStatus =','    const handleNotification =')+
  between('    const processNodeWithBuffer =',"    ws.on('CB:ack,class:message'");
(async()=>{
  const handlers=new Map(), actions=[], errors=[];
  const context={ws:{isOpen:true,on:(event,fn)=>handlers.set(event,fn)},
    ev:{buffer(){},flush(){}},logger:{debug(){}},
    onUnexpectedError:(err,label)=>errors.push(label),
    sendNode:async stanza=>{actions.push(JSON.parse(JSON.stringify(stanza)));if(stanza.attrs.id==='fail')throw Error('transport down');},
    handleMessage:async node=>actions.push('message:'+node.attrs.id),
    handleCall:async node=>actions.push('call:'+node.attrs.id),
    handleReceipt:async node=>actions.push('receipt:'+node.attrs.id),
    handleNotification:async node=>actions.push('notification:'+node.attrs.id)};
  vm.runInNewContext(code,context);
  const status=(id,extra={})=>({tag:'status',attrs:{id,from:'sender@s.whatsapp.net',type:'media',...extra}});
  await handlers.get('CB:status')(status('live',{participant:'person@s.whatsapp.net',recipient:'recipient@s.whatsapp.net'}));
  assert.deepEqual(actions[0],{tag:'ack',attrs:{id:'live',to:'sender@s.whatsapp.net',class:'status',participant:'person@s.whatsapp.net',recipient:'recipient@s.whatsapp.net',type:'media'}});
  await handlers.get('CB:status')(status('fail',{offline:'true'}));
  await handlers.get('CB:receipt')({tag:'receipt',attrs:{id:'next',offline:'true'}});
  await handlers.get('CB:status')(status('offline',{offline:'true',type:'text'}));
  const deadline=Date.now()+1000;
  while(actions.length<4 && Date.now()<deadline)await new Promise(setImmediate);
  assert.equal(actions[1].attrs.id,'fail');assert.equal(actions[2],'receipt:next');
  assert.equal(actions[3].attrs.id,'offline');assert.equal(actions[3].attrs.class,'status');assert.equal(actions[3].attrs.type,'text');
  assert.deepEqual(errors,['acking status']);
  console.log('PASS: locked rc9 integrity, live ACK attrs, real offline queue order and continued processing after failed status ACK. Transport mocked.');
})().catch(error=>{console.error(error);process.exitCode=1;});
