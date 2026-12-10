/* Original Troven console. Administrative API key stays in memory only. */
'use strict';
const $ = id => document.getElementById(id);
let apiKey = '', instances = [], qrName = '', qrTimer, refreshTimer, generation = 0;
const stateLabels = {open:'Conectada',connecting:'Conectando',close:'Desconectada',closed:'Desconectada'};
function node(tag, text, className) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  if (className) item.className = className;
  return item;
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
  const label = button.textContent;
  button.textContent = 'Aguarde…';
  try { await action(); } catch (error) {
    const message = error.name === 'TimeoutError' ? 'A solicitação demorou demais. Confira o estado antes de tentar novamente.' : error.message;
    if (errorTarget) errorTarget.textContent = message;
    else if (apiKey) notify(message, true);
  } finally { button.disabled = false; button.textContent = label; }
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
    const empty = node('div', undefined, 'empty');
    empty.append(node('div','◫','empty-icon'),node('h3',instances.length ? 'Nenhuma conexão encontrada' : 'Sua primeira conexão começa aqui.'));
    empty.append(node('p',instances.length ? 'Tente outro nome na busca.' : 'Adicione um número de WhatsApp e abra espaço para novas conversas.'));
    if (!instances.length) { const button=node('button','+ Criar primeira conexão','primary');button.onclick=()=>openCreate();empty.append(button); }
    list.append(empty);return;
  }
  for (const item of visible) {
    const card=node('article',undefined,'instance-card');
    card.append(node('span',stateLabels[item.state] || 'Estado indisponível','status ' + (item.state === 'open' ? 'open' : '')),
      node('h3',item.name),node('p',item.profileName || 'Conexão WhatsApp'));
    const actions=node('div',undefined,'instance-actions');
    const connect=node('button',item.state === 'open' ? 'Enviar mensagem ↗' : 'Conectar ↗','primary');
    connect.onclick=()=>{ if(item.state==='open'){showView('messages');$('send-instance').value=item.name;}else openQr(item.name); };
    const remove=node('button','Excluir','secondary');
    remove.onclick=()=>{
      if(!confirm('Excluir a conexão "'+item.name+'"? O número será desconectado e a instância será removida.'))return;
      busy(remove,async()=>{await request('/instance/delete/'+encodeURIComponent(item.name),'DELETE');notify('Conexão removida.');await loadInstances();});
    };
    actions.append(connect,remove);card.append(actions);list.append(card);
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
    $('api-address').textContent=location.origin;showView('connections');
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
    await request('/instance/create','POST',{instanceName:name,integration:'WHATSAPP-BAILEYS',qrcode:true});
    $('create-dialog').close();$('instance-name').value='';notify('Conexão criada. Leia o QR code para continuar.');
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

// Preserve upstream public activation protocol; never bypass licensing checks.
$('register-license').onclick=()=>busy($('register-license'),async()=>{
  $('activation-result').textContent='';
  const callback=location.origin+'/manager/';
  const data=await request('/license/register?redirect_uri='+encodeURIComponent(callback));
  if(data.status==='active'){$('activation-result').textContent='A instalação já está ativa.';return;}
  const url=new URL(data.register_url);
  if(url.protocol!=='https:' || url.username || url.password)throw Error('O serviço retornou um link de ativação inválido.');
  $('registration-link').href=url.href;$('registration-link').hidden=false;
  $('activation-result').textContent='Abra o cadastro e siga as instruções do provedor.';
},$('activation-result'));
$('activate-license').onclick=()=>busy($('activate-license'),async()=>{
  const code=$('activation-code').value.trim();
  if(!code)throw Error('Informe o código de ativação.');
  await request('/license/activate?code='+encodeURIComponent(code));
  $('activation-code').value='';$('activation-result').textContent='Instalação ativada. Entre com sua chave de administrador.';
},$('activation-result'));
const callbackUrl=new URL(location.href);
if(callbackUrl.searchParams.has('code')) {
  $('activation-code').value=callbackUrl.searchParams.get('code');
  callbackUrl.searchParams.delete('code');history.replaceState(null,'',callbackUrl.pathname+callbackUrl.search+callbackUrl.hash);
  document.querySelector('.activation').open=true;
  $('activation-result').textContent='Código recebido. Clique em Ativar instalação para confirmar.';
}
