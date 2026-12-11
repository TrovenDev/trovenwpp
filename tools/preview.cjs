// Local UI preview only. Never connects to production or WhatsApp.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const base = path.resolve(__dirname, '../console');
const mock = process.argv.includes('--mock');
let instances = [{name:'Demonstração · Atendimento',connectionStatus:'open',profileName:'Troven · Prévia local'},{name:'Demonstração · Comercial',connectionStatus:'close'}];
const log = [];
const webhooks = new Map();
const server = http.createServer(async (req,res) => {
  const url = new URL(req.url,'http://localhost');
  if (url.pathname === '/__test/requests' && mock) {res.setHeader('Content-Type','application/json');res.end(JSON.stringify(log));return;}
  if (/^\/(instance|message|webhook)\//.test(url.pathname)) {
    res.setHeader('Content-Type','application/json');
    if (!mock || req.headers.apikey !== 'troven-preview') {res.statusCode=401;res.end(JSON.stringify({message:'Unauthorized'}));return;}
    let raw='';for await(const chunk of req)raw+=chunk;
    let body;try{body=raw?JSON.parse(raw):undefined;}catch{res.statusCode=400;res.end('{}');return;}
    log.push({method:req.method,path:url.pathname,body});
    const name=decodeURIComponent(url.pathname.split('/').pop());
    let result={};
    if(url.pathname==='/instance/fetchInstances')result=instances;
    else if(url.pathname==='/instance/create') {instances.push({name:body.instanceName,connectionStatus:'close'});result={instance:{instanceName:body.instanceName}};}
    else if(url.pathname.startsWith('/instance/delete/'))instances=instances.filter(x=>x.name!==name);
    else if(url.pathname.startsWith('/instance/connectionState/'))result={instance:{state:instances.find(x=>x.name===name)?.connectionStatus || 'close'}};
    else if(url.pathname.startsWith('/instance/connect/'))result={base64:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV1kAAAAASUVORK5CYII='};
    else if(url.pathname.startsWith('/message/'))result={key:{id:'LOCAL-MOCK-ONLY'}};
    else if(url.pathname.startsWith('/webhook/find/'))result=webhooks.get(name) || null;
    else if(url.pathname.startsWith('/webhook/set/')){result={...body.webhook,webhookByEvents:body.webhook.byEvents,webhookBase64:body.webhook.base64};webhooks.set(name,result);}
    else {res.statusCode=404;result={message:'Unknown mock route'};}
    res.end(JSON.stringify(result));return;
  }
  const suffix=url.pathname.startsWith('/manager/')?url.pathname.slice(9):url.pathname==='/' || url.pathname==='/manager'?'index.html':null;
  if(suffix===null){res.statusCode=404;res.end();return;}
  const file=path.resolve(base,suffix || 'index.html');
  if(!file.startsWith(base+path.sep)){res.statusCode=403;res.end();return;}
  try {const body=fs.readFileSync(file);res.setHeader('Content-Type',({'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml'})[path.extname(file)] || 'application/octet-stream');res.end(body);} catch {res.statusCode=404;res.end();}
});
server.listen(4187,'127.0.0.1',()=>console.log('Troven local preview http://127.0.0.1:4187/manager/; '+(mock?'MOCK API, key troven-preview; no real messages':'static UI only')));
