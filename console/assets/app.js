/* Original Troven console. Administrative API key stays in memory only. */
'use strict';
const $ = id => document.getElementById(id);
let apiKey = '', instances = [], qrName = '', qrTimer, refreshTimer, generation = 0, editingWebhook = '';
const stateLabels = {open:'Conectada',connecting:'Conectando',close:'Desconectada',closed:'Desconectada'};
function node(tag, text, className) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  if (className) item.className = className;
  return item;
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'2','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',focusable:'false'})) svg.setAttribute(key,value);
  svg.setAttribute('class', 'icon' + (name === 'loader-circle' ? ' spin' : ''));
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '/manager/assets/lucide.svg#' + name);svg.append(use);return svg;
}
function action(label, name, className) {
  const button = node('button', undefined, className);
  button.append(icon(name), node('span', label));return button;
}
function notify(text, failure = false) {
  $('notice').textContent = text;
  $('notice').className = failure ? 'failure' : '';
  $('notice').hidden = false;
}
function signOut() {
  generation++;
  apiKey = ''; instances = []; qrName = '';
  clearInterval(qrTimer); clearInterval(refreshTimer);
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  $('workspace').hidden = true; $('login').hidden = false;
  $('instance-list').replaceChildren(); $('send-instance').replaceChildren();
  $('qr-body').replaceChildren(); $('message-form').reset(); $('create-form').reset();
  $('message-type').dispatchEvent(new Event('change')); $('send-result').textContent = '';
  $('key').value = ''; $('notice').hidden = true; $('key').focus();
}
async function request(path, method = 'GET', body) {
  const current = generation;
  const response = await fetch(path, {method, headers:{'Content-Type':'application/json', apikey:apiKey},
    body:body === undefined ? undefined : JSON.stringify(body), cache:'no-store',
    credentials:'omit', signal:AbortSignal.timeout(25000)});
  let data;
  try { data = await response.json(); } catch { throw Error('A API retornou uma resposta inesperada. Confira o serviço.'); }
  if (current !== generation) throw Error('A sessão do painel foi encerrada.');
  if (!response.ok || data?.error === true) {
    let message = data?.response?.message || data?.message || data?.error;
    if (response.status === 401 || response.status === 403) message = 'Acesso recusado. Confira a chave e as permissões da API.';
    throw Error(typeof message === 'string' ? message : 'Não foi possível concluir a operação (HTTP ' + response.status + ').');
  }
  return data;
}
async function busy(button, action, errorTarget) {
  button.disabled = true;
  const content = Array.from(button.childNodes).map(child => child.cloneNode(true));
  button.replaceChildren(icon('loader-circle'), node('span','Aguarde…'));
  try { await action(); } catch (error) {
    const message = error.name === 'TimeoutError' ? 'A solicitação demorou demais. Confira o estado antes de tentar novamente.' : error.message;
    if (errorTarget) errorTarget.textContent = message;
    else if (apiKey) notify(message, true);
  } finally { button.disabled = false; button.replaceChildren(...content); }
}
function showView(id) {
  for (const view of document.querySelectorAll('.view')) view.hidden = view.id !== id;
  for (const button of document.querySelectorAll('[data-view]')) button.classList.toggle('active', button.dataset.view === id);
  $('breadcrumb').textContent = {connections:'Conexões',messages:'Enviar mensagem',settings:'Configurações'}[id];
}
function renderInstances() {
  const filter = $('search').value.toLocaleLowerCase('pt-BR');
  const list = $('instance-list'); list.replaceChildren();
  const visible = instances.filter(item => item.name.toLocaleLowerCase('pt-BR').includes(filter));
  $('total').textContent = instances.length;
  $('connected').textContent = instances.filter(item => item.state === 'open').length;
  const selected = $('send-instance').value;
  $('send-instance').replaceChildren();
  $('send-instance').append(new Option('Selecione uma conexão', ''));
  for (const item of instances) {
    if (item.state === 'open') $('send-instance').append(new Option(item.name, item.name));
  }
  $('send-instance').value = selected;
  if (!visible.length) {
    const empty = node('div', undefined, 'empty'); empty.append(icon('plug'));
    empty.append(Object.assign(node('div',undefined,'empty-icon'), { }),node('h3',instances.length ? 'Nenhuma conexão encontrada' : 'Sua primeira conexão começa aqui.'));
    empty.append(node('p',instances.length ? 'Tente outro nome na busca.' : 'Adicione um número de WhatsApp e abra espaço para novas conversas.'));
    if (!instances.length) { const button=action('Criar primeira conexão','plus','primary');button.onclick=()=>openCreate();empty.append(button); }
    list.append(empty);return;
  }
  for (const item of visible) {
    const card=node('article',undefined,'instance-card');
    card.append(node('span',stateLabels[item.state] || 'Estado indisponível','status ' + (item.state === 'open' ? 'open' : '')),
      node('h3',item.name),node('p',item.profileName || 'Conexão WhatsApp'));
    const actions=node('div',undefined,'instance-actions');
    const connect=action(item.state === 'open' ? 'Enviar mensagem' : 'Conectar',item.state === 'open' ? 'send' : 'plug','primary');
    connect.onclick=()=>{ if(item.state==='open'){showView('messages');$('send-instance').value=item.name;}else openQr(item.name); };
    const remove=action('Excluir','trash-2','secondary');
    remove.onclick=()=>{
      if(!confirm('Excluir a conexão "'+item.name+'"? O número será desconectado e a instância será removida.'))return;
      busy(remove,async()=>{await request('/instance/delete/'+encodeURIComponent(item.name),'DELETE');notify('Conexão removida.');await loadInstances();});
    };
    const webhook = action('Webhook','webhook','secondary'); webhook.onclick=()=>openWebhook(item.name);
    actions.append(connect,webhook,remove);card.append(actions);list.append(card);
  }
}
async function loadInstances() {
  const data=await request('/instance/fetchInstances');
  if(!Array.isArray(data)) throw Error('Formato da lista de conexões incompatível com este painel.');
  instances=data.map(row=>({name:row.name || row.instance?.instanceName || row.instanceName || '',
    state:row.connectionStatus || row.instance?.status || row.status || '',profileName:row.profileName || ''})).filter(row=>row.name);
  renderInstances(); $('updated').textContent='Atualizado às '+new Date().toLocaleTimeString('pt-BR');
}
function openCreate() { $('create-error').textContent='';$('create-dialog').showModal();$('instance-name').focus(); }
async function renderQr() {
  $('qr-error').textContent='';
  const name=qrName;
  const data=await request('/instance/connect/'+encodeURIComponent(name));
  if(name!==qrName || !$('qr-dialog').open)return;
  if(data.instance?.state==='open' || data.instance?.status==='open') {
    $('qr-dialog').close();notify('WhatsApp conectado com sucesso.');await loadInstances();return;
  }
  const base64=data.base64 || data.qrcode?.base64;
  $('qr-body').replaceChildren();
  if(typeof base64==='string' && /^data:image\/(png|jpeg);base64,[a-zA-Z0-9+/=\s]+$/.test(base64)) {
    const image=node('img');image.src=base64;image.alt='QR code para conectar '+name;$('qr-body').append(image);
  } else {
    $('qr-body').append(node('p','O QR code ainda está sendo preparado. Aguarde e clique em Atualizar QR code.'));
  }
}
function openQr(name) {
  clearInterval(qrTimer);qrName=name;$('qr-name').textContent=name;
  $('qr-body').replaceChildren(node('p','Preparando conexão…'));$('qr-dialog').showModal();
  busy($('qr-refresh'),renderQr,$('qr-error'));
  qrTimer=setInterval(async()=>{
    try {
      const data=await request('/instance/connectionState/'+encodeURIComponent(name));
      if(qrName!==name)return;
      if(data.instance?.state==='open'){$('qr-dialog').close();notify('WhatsApp conectado com sucesso.');await loadInstances();}
    }catch(error){if(qrName===name)$('qr-error').textContent=error.message;}
  },8000);
}
$('login-form').onsubmit=event=>{
  event.preventDefault();$('login-error').textContent='';apiKey=$('key').value.trim();
  busy(event.submitter,async()=>{
    try {await loadInstances();}catch(error){apiKey='';throw error;}
    $('login').hidden=true;$('workspace').hidden=false;$('key').value='';
    $('api-address').textContent=location.origin; $('mcp-address').textContent=location.origin+'/mcp';showView('connections');
    clearInterval(refreshTimer);refreshTimer=setInterval(()=>{if(!document.hidden)loadInstances().catch(error=>notify(error.message,true));},30000);
  },$('login-error'));
};
$('logout').onclick=signOut;
$('new-instance').onclick=openCreate;
$('refresh').onclick=()=>busy($('refresh'),loadInstances);
$('search').oninput=renderInstances;
for(const button of document.querySelectorAll('[data-view]'))button.onclick=()=>showView(button.dataset.view);
for(const button of document.querySelectorAll('[data-close]'))button.onclick=()=>$(button.dataset.close).close();
$('qr-dialog').addEventListener('close',()=>{clearInterval(qrTimer);qrName='';$('qr-body').replaceChildren();});
$('qr-refresh').onclick=()=>busy($('qr-refresh'),renderQr,$('qr-error'));
$('create-form').onsubmit=event=>{
  event.preventDefault();$('create-error').textContent='';const name=$('instance-name').value.trim();
  if(!name){$('create-error').textContent='Informe o nome da conexão.';return;}
  busy(event.submitter,async()=>{
    const payload={instanceName:name,integration:'WHATSAPP-BAILEYS',qrcode:true};
    const webhookUrl=$('create-webhook-url').value.trim();
    if(webhookUrl)payload.webhook={enabled:true,url:validWebhookUrl(webhookUrl),events:['MESSAGES_UPSERT','CONNECTION_UPDATE','SEND_MESSAGE'],byEvents:false,base64:false};
    await request('/instance/create','POST',payload);
    $('create-dialog').close();$('instance-name').value='';$('create-webhook-url').value='';notify('Conexão criada. Leia o QR code para continuar.');
    await loadInstances();openQr(name);
  },$('create-error'));
};
$('message-type').onchange=()=>{
  const text=$('message-type').value==='sendText';
  $('text-label').hidden=!text;$('message-text').required=text;$('interactive-fields').hidden=text;
  $('message-title').required=!text;$('items').required=!text;
  $('list-button').parentElement.hidden=$('message-type').value!=='sendList';
};
$('message-form').onsubmit=event=>{
  event.preventDefault();$('send-result').textContent='';
  busy(event.submitter,async()=>{
    const name=$('send-instance').value, number=$('number').value.trim(), kind=$('message-type').value;
    if(!name)throw Error('Selecione uma conexão ativa.');
    const body={number};
    if(kind==='sendText')body.text=$('message-text').value;
    else {
      const items=$('items').value.split('\n').map(x=>x.trim()).filter(Boolean);
      const limit=kind==='sendButtons'?3:10;
      if(!items.length || items.length>limit)throw Error('Informe entre 1 e '+limit+' opções.');
      body.title=$('message-title').value.trim();body.description=$('description').value;
      if(kind==='sendButtons')body.buttons=items.map((text,i)=>({type:'reply',displayText:text,id:'troven-'+(i+1)}));
      else {body.buttonText=$('list-button').value.trim() || 'Ver opções';body.sections=[{title:'Opções',rows:items.map((text,i)=>({title:text,description:'',rowId:'troven-'+(i+1)}))}];}
    }
    const data=await request('/message/'+kind+'/'+encodeURIComponent(name),'POST',body);
    $('send-result').textContent='Mensagem aceita pela API'+(data.key?.id?' · ID '+data.key.id:'')+'. Confira o recebimento no aparelho de destino.';
  },$('send-result'));
};


function validWebhookUrl(value) {
  const url=new URL(value);
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password)throw Error('Use uma URL HTTP/HTTPS sem credenciais.');
  return url.href;
}
async function openWebhook(name) {
  const current=generation; editingWebhook=name;
  $('webhook-name').textContent=name;$('webhook-error').textContent='';
  $('webhook-form').reset();$('webhook-dialog').showModal();
  $('webhook-url').required=false;
  const submit=$('webhook-form').querySelector('[type="submit"]');submit.disabled=true;
  let loaded=false;
  try {
    const data=await request('/webhook/find/'+encodeURIComponent(name));
    if(current!==generation||editingWebhook!==name||!$('webhook-dialog').open)return;
    $('webhook-enabled').checked=Boolean(data?.enabled);
    $('webhook-url').value=data?.url||'';
    $('webhook-events').value=(data?.events||['MESSAGES_UPSERT','CONNECTION_UPDATE','SEND_MESSAGE']).join('\n');
    $('webhook-by-events').checked=Boolean(data?.webhookByEvents??data?.byEvents);
    $('webhook-base64').checked=Boolean(data?.webhookBase64??data?.base64);
    $('webhook-headers').value=JSON.stringify(data?.headers||{},null,2);
    $('webhook-url').required=$('webhook-enabled').checked;
    loaded=true;
  }catch(error){if(current===generation)$('webhook-error').textContent=error.message;}
  finally{if(current===generation&&editingWebhook===name)submit.disabled=!loaded;}
}
$('webhook-enabled').onchange=()=>{$('webhook-url').required=$('webhook-enabled').checked;};
$('webhook-form').onsubmit=event=>{
  event.preventDefault();$('webhook-error').textContent='';
  busy(event.submitter,async()=>{
    const enabled=$('webhook-enabled').checked;
    const value=$('webhook-url').value.trim();
    const url=value?validWebhookUrl(value):'';
    if(enabled&&!url)throw Error('Informe a URL do webhook.');
    const events=[...new Set($('webhook-events').value.split(/[\n,]/).map(x=>x.trim()).filter(Boolean))];
    let headers;
    try{headers=JSON.parse($('webhook-headers').value||'{}');}catch{throw Error('Cabeçalhos precisam ser um JSON válido.');}
    if(!headers||Array.isArray(headers)||typeof headers!=='object'||Object.values(headers).some(x=>typeof x!=='string'))throw Error('Use um objeto JSON com cabeçalhos de texto.');
    await request('/webhook/set/'+encodeURIComponent(editingWebhook),'POST',{webhook:{enabled,url,events,headers,byEvents:$('webhook-by-events').checked,base64:$('webhook-base64').checked}});
    $('webhook-dialog').close();notify('Webhook atualizado.');
  },$('webhook-error'));
};
$('webhook-dialog').addEventListener('close',()=>{editingWebhook='';$('webhook-headers').value='';});
