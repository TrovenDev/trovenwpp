/* Original Tilinq console. Account sessions use a server-managed HttpOnly cookie. */
'use strict';
const $ = id => document.getElementById(id);
let currentUser = null, setupRequired = false, instances = [], qrName = '', qrTimer, refreshTimer, toastTimer;
let generation = 0, detailName = '', detailTab = 'overview', loadedTabs = new Set(), loadedData = {}, stateFilter = 'all', openapi = null, openapiPromise = null;
const SPRITE = '/manager/assets/lucide.svg#';
const stateLabels = {open: 'Conectada', connecting: 'Conectando', close: 'Desconectada', closed: 'Desconectada'};
const views = {instances: 'Instâncias', instance: 'Instância', api: 'API e integrações', users: 'Usuários', user: 'Usuário', permissions: 'Permissões', permission: 'Permissões do usuário', settings: 'Configurações'};
const WEBHOOK_EVENTS = [
  ['MESSAGES_UPSERT', 'Mensagens', 'Recebidas e enviadas'],
  ['MESSAGES_UPDATE', 'Status de mensagens', 'Entregue, lida'],
  ['SEND_MESSAGE', 'Envios pela API', 'Confirmação do envio'],
  ['CONNECTION_UPDATE', 'Conexão', 'Conectou ou caiu'],
  ['MESSAGES_DELETE', 'Mensagens apagadas', ''],
  ['QRCODE_UPDATED', 'Novo QR code', ''],
  ['CONTACTS_UPSERT', 'Contatos', 'Novos ou alterados'],
  ['CHATS_UPSERT', 'Conversas', 'Novas conversas'],
  ['GROUPS_UPSERT', 'Grupos', 'Novos grupos'],
  ['GROUP_PARTICIPANTS_UPDATE', 'Participantes de grupo', 'Entradas e saídas'],
  ['PRESENCE_UPDATE', 'Presença', 'Digitando, online'],
  ['CALL', 'Chamadas', 'Ligações recebidas'],
];
const DEFAULT_EVENTS = ['MESSAGES_UPSERT', 'CONNECTION_UPDATE', 'SEND_MESSAGE'];
const TABS = ['overview', 'chat', 'send', 'behavior', 'webhook', 'websocket', 'proxy', 'chatwoot'];
// Each instance tab belongs to one permission module; the server enforces the same table.
const TAB_MODULE = {chat: 'chat', send: 'messages', behavior: 'behavior', webhook: 'webhook', websocket: 'webhook', proxy: 'proxy', chatwoot: 'chatwoot'};
const VIEW_MODULE = {instance: 'instances', api: 'api', users: 'users', user: 'users', permissions: 'permissions', permission: 'permissions'};
const BEHAVIOR_FLAGS = ['rejectCall', 'groupsIgnore', 'alwaysOnline', 'readMessages', 'readStatus', 'syncFullHistory'];
const CHATWOOT_FLAGS = ['signMsg', 'reopenConversation', 'conversationPending', 'autoCreate'];

/* ---------- DOM helpers ---------- */
function node(tag, text, className) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  if (className) item.className = className;
  return item;
}
function art(name) {
  const image = document.createElement('img');
  image.className = 'empty-art'; image.src = '/manager/assets/illustrations/' + name + '.svg'; image.alt = ''; image.setAttribute('aria-hidden', 'true');
  return image;
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false'})) svg.setAttribute(key, value);
  svg.setAttribute('class', 'icon' + (name === 'loader-circle' ? ' spin' : ''));
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', SPRITE + name); svg.append(use); return svg;
}
function hydrateIcons(root = document) {
  for (const placeholder of root.querySelectorAll('i[data-icon]')) placeholder.replaceWith(icon(placeholder.dataset.icon));
}
function button(label, iconName, variant = 'btn-secondary', size = 'btn-sm') {
  const item = node('button', undefined, ['btn', variant, size].filter(Boolean).join(' '));
  item.type = 'button';
  if (iconName) item.append(icon(iconName));
  if (label) item.append(node('span', label));
  return item;
}
function iconButton(label, iconName, variant = 'btn-ghost') {
  const item = button('', iconName, variant); item.classList.add('btn-icon');
  item.setAttribute('aria-label', label); item.title = label; return item;
}
function initials(text) {
  return (text || '?').trim().split(/\s+/).slice(0, 2).map(word => word[0] || '').join('').toUpperCase() || '?';
}
function notify(text, failure = false) {
  const toast = $('notice');
  toast.replaceChildren(icon(failure ? 'circle-alert' : 'circle-check'), node('span', text));
  toast.className = 'toast' + (failure ? ' is-error' : '');
  toast.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { toast.hidden = true; }, failure ? 8000 : 4500);
}
function confirmAction({title, text, confirm = 'Confirmar', danger = true}) {
  const dialog = $('confirm-dialog');
  $('confirm-title').textContent = title; $('confirm-text').textContent = text;
  $('confirm-ok').textContent = confirm; $('confirm-ok').className = 'btn ' + (danger ? 'btn-danger' : 'btn-primary');
  dialog.returnValue = ''; dialog.showModal();
  return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), {once: true}));
}
async function copyText(text, label = 'Copiado.') {
  try {
    if (!navigator.clipboard || !window.isSecureContext) throw Error('fallback');
    await navigator.clipboard.writeText(text);
  } catch {
    const area = node('textarea'); area.value = text; area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;top:-1000px;opacity:0';
    document.body.append(area); area.select();
    const ok = document.execCommand('copy'); area.remove();
    if (!ok) { notify('Não foi possível copiar automaticamente. Selecione o texto e copie manualmente.', true); return false; }
  }
  notify(label); return true;
}
function copyButton(getText, label = 'Copiar', done = 'Copiado.', variant = 'btn-secondary') {
  const read = () => typeof getText === 'function' ? getText() : getText;
  if (!label) {
    const item = iconButton('Copiar', 'copy', variant);
    item.onclick = () => copyText(read(), done);
    return item;
  }
  const item = button(label, 'copy', variant);
  item.onclick = async () => {
    if (await copyText(read(), done)) {
      item.replaceChildren(icon('check'), node('span', 'Copiado'));
      setTimeout(() => item.replaceChildren(icon('copy'), node('span', label)), 1800);
    }
  };
  return item;
}

/* ---------- Session & requests ---------- */
function signOut() {
  generation++;
  currentUser = null; instances = []; qrName = ''; setLoginMode(false);
  clearInterval(qrTimer); clearInterval(refreshTimer);
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  $('session-loading').hidden = true; $('workspace').hidden = true; $('login').hidden = false;
  $('instance-list').replaceChildren(); $('ai-instance').replaceChildren();
  $('qr-body').replaceChildren(); $('create-form').reset();
  $('ai-preview').textContent = ''; $('ai-preview').hidden = true; $('ai-include-token').checked = false; $('ai-goal').value = '';
  $('credentials').replaceChildren(); $('endpoint-catalog').replaceChildren(); catalogKey = ''; $('endpoint-search').value = ''; $('endpoint-category').value = '';
  $('login-password').value = ''; $('setup-key').value = ''; $('notice').hidden = true;
  resetDetail(''); $('users-list').replaceChildren(); $('permissions-list').replaceChildren(); clearSelection(); usersCache = []; $('users-nav').hidden = true; $('permissions-nav').hidden = true; $('password-form').reset(); $('login-email').focus();
}
async function request(path, method = 'GET', body, timeout = 25000) {
  const current = generation;
  const response = await fetch('/console/api' + path, {method, headers: {'Content-Type': 'application/json', 'x-troven-request': '1'},
    body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store',
    credentials: 'same-origin', signal: AbortSignal.timeout(timeout)});
  let data;
  try { const raw = await response.text(); data = raw ? JSON.parse(raw) : undefined; if (!raw && !response.ok) throw Error(); }
  catch { throw Error('A API retornou uma resposta inesperada. Confira o serviço.'); }
  if (current !== generation) throw Error('A sessão do painel foi encerrada.');
  if (!response.ok || data?.error === true) {
    let message = data?.response?.message || data?.message || data?.error;
    if (Array.isArray(message)) message = message.map(item => typeof item === 'string' ? item : JSON.stringify(item)).join(' ');
    if (response.status === 401) { signOut(); $('login-error').textContent = 'Sua sessão terminou. Entre novamente.'; message = 'Sua sessão terminou. Entre novamente.'; }
    if (response.status === 403) { message = 'Sua conta não tem permissão para esta operação.'; refreshAccount().catch(() => {}); }
    throw Error(typeof message === 'string' ? message : 'Não foi possível concluir a operação (HTTP ' + response.status + ').');
  }
  return data;
}
async function accountRequest(path, method = 'GET', body) {
  const response = await fetch('/console/auth' + path, {method, credentials: 'same-origin', cache: 'no-store', headers: {'Content-Type': 'application/json', 'x-troven-request': '1'}, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(25000)});
  let data; try { data = await response.json(); } catch { throw Error('Não foi possível acessar o serviço de contas.'); }
  if (!response.ok) {
    if (response.status === 401 && currentUser && path !== '/password') { signOut(); $('login-error').textContent = 'Sua sessão terminou. Entre novamente.'; }
    if (response.status === 409 && path === '/setup') setLoginMode(false);
    const error = Error(data.message || 'Não foi possível concluir a operação.'); error.status = response.status; throw error;
  }
  return data;
}
async function busy(target, action, errorTarget) {
  target.disabled = true;
  const content = Array.from(target.childNodes).map(child => child.cloneNode(true));
  target.replaceChildren(icon('loader-circle'), node('span', 'Aguarde…'));
  if (errorTarget) { errorTarget.textContent = ''; errorTarget.classList.remove('is-error'); }
  try { await action(); } catch (error) {
    const message = error.name === 'TimeoutError' ? 'A solicitação demorou demais. Confira o estado antes de tentar novamente.' : error.message;
    if (errorTarget) { errorTarget.textContent = message; errorTarget.classList.add('is-error'); }
    else if (currentUser) notify(message, true);
  } finally { target.disabled = false; target.replaceChildren(...content); }
}
const can = (module, action = 'ver') => !!currentUser && (currentUser.full || (currentUser.permissions?.[module]?.includes('ver') && currentUser.permissions[module].includes(action)));
const tabAllowed = tab => tab === 'overview' || can(TAB_MODULE[tab]);
// Shows only what the account may use. The server checks every request again.
function applyAccess() {
  if (!currentUser) return;
  $('account-name').textContent = currentUser.name; $('account-role').textContent = roleText(currentUser); setAvatar($('account-avatar'), currentUser);
  $('users-nav').hidden = !can('users'); $('permissions-nav').hidden = !can('permissions');
  document.querySelector('.nav [data-view="api"]').hidden = !can('api');
  $('new-instance').hidden = !can('instances', 'criar');
  $('ai-token-option').hidden = !can('instances', 'ver_token');
  for (const item of document.querySelectorAll('[data-tab]')) item.hidden = !tabAllowed(item.dataset.tab);
  $('detail-send').hidden = !can('messages'); $('detail-api').hidden = !can('api');
  document.querySelector('.quick').hidden = $('detail-send').hidden && $('detail-api').hidden;
  document.querySelector('.danger-zone').hidden = !can('instances', 'excluir');
  // Read-only access: fields stay visible but cannot be changed.
  for (const tab of ['behavior', 'webhook', 'websocket', 'proxy', 'chatwoot']) {
    const form = $(tab + '-form'), readOnly = !can(TAB_MODULE[tab], 'editar');
    for (const field of form.elements) if (field.type !== 'submit') field.disabled = readOnly;
    form.querySelector('.form-actions').hidden = readOnly;
  }
}
let accountRefreshing = false;
// Picks up permission changes made by an administrator without asking the person to sign in again.
async function refreshAccount(fresh) {
  if (accountRefreshing || !currentUser) return;
  accountRefreshing = true;
  try {
    const user = fresh || (await accountRequest('/me')).user;
    if (!currentUser) return;
    const changed = JSON.stringify([user.full, user.permissions, user.name, user.photo]) !== JSON.stringify([currentUser.full, currentUser.permissions, currentUser.name, currentUser.photo]);
    currentUser = user;
    if (changed) { applyAccess(); await loadInstances(); route(); }
  } finally { accountRefreshing = false; }
}
const wait = ms => new Promise(resolve => setTimeout(resolve, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms));

/* ---------- Navigation ---------- */
// Routes: #instances, #instance/<name>/<tab>, #api, #team, #settings
function showView(id, push = true) {
  if (id !== 'instance') { document.querySelector('.main').classList.remove('is-wide'); Chat.close(); }
  if (!views[id] || (VIEW_MODULE[id] && !can(VIEW_MODULE[id])) || (id === 'instance' && !instances.some(item => item.name === detailName))) id = 'instances';
  for (const view of document.querySelectorAll('.view')) view.hidden = view.id !== id;
  for (const item of document.querySelectorAll('.nav [data-view]')) {
    if (item.dataset.view === (id === 'instance' ? 'instances' : id)) item.setAttribute('aria-current', 'page'); else item.removeAttribute('aria-current');
  }
  document.title = 'Tilinq · ' + (id === 'instance' ? detailName : views[id]);
  const hash = '#' + id + (id === 'instance' ? '/' + encodeURIComponent(detailName) + '/' + detailTab : id === 'user' ? '/' + (editingUserId || 'new') : id === 'permission' ? '/' + editingPermissionId : '');
  if (location.hash !== hash) history[push ? 'pushState' : 'replaceState'](null, '', hash);
  if (id === 'users') showUsers(); else if (id === 'permissions') showPermissions();
  syncBulkBar();
  if (id === 'api') renderApi();
}
function route() {
  const [id, name, tab] = location.hash.slice(1).split('/');
  if (id === 'instance' && name) {
    let decoded = ''; try { decoded = decodeURIComponent(name); } catch {}
    openInstance(decoded, tab, false);
  } else if (id === 'user' && name && can('users')) openUserEditor(name === 'new' ? null : name, false);
  else if (id === 'permission' && name && can('permissions')) openPermissionEditor(name, false);
  else showView(id === 'user' || id === 'permission' ? id + 's' : id || 'instances', false);
}

/* ---------- Instances ---------- */
function phoneOf(item) { return (item.ownerJid || '').split('@')[0].split(':')[0]; }
function describe(item) { const phone = phoneOf(item); return [item.profileName, phone && '+' + phone].filter(Boolean).join(' · ') || 'Nenhum WhatsApp conectado'; }
function stateBadge(item) { return 'badge ' + (item.state === 'open' ? 'badge-ok' : item.state === 'connecting' ? 'badge-warn' : ''); }
function renderSelect(select, onlyOpen, placeholder) {
  const selected = select.value;
  select.replaceChildren(new Option(placeholder, ''));
  for (const item of instances) if (!onlyOpen || item.state === 'open') select.append(new Option(item.name + (onlyOpen || item.state === 'open' ? '' : ' (desconectada)'), item.name));
  if ([...select.options].some(option => option.value === selected)) select.value = selected;
}
function renderInstances() {
  const filter = $('search').value.trim().toLocaleLowerCase('pt-BR');
  const list = $('instance-list'); list.replaceChildren();
  const open = instances.filter(item => item.state === 'open').length;
  $('instances-summary').textContent = !can('instances') ? 'Sem acesso às instâncias.' : instances.length
    ? instances.length + (instances.length === 1 ? ' instância, ' : ' instâncias, ') + open + (open === 1 ? ' conectada.' : ' conectadas.')
    : 'Crie uma instância para começar.';
  const hadChoice = $('ai-instance').options.length > 0;
  renderSelect($('ai-instance'), false, 'Nenhuma (usar exemplo)');
  if (!hadChoice && instances.length) $('ai-instance').value = (instances.find(item => item.state === 'open') || instances[0]).name;
  const visible = instances.filter(item =>
    (stateFilter === 'all' || (stateFilter === 'open' ? item.state === 'open' : item.state !== 'open')) &&
    (item.name + ' ' + item.profileName + ' ' + phoneOf(item)).toLocaleLowerCase('pt-BR').includes(filter));
  if (!visible.length) {
    const empty = node('div', undefined, 'empty');
    const blocked = !can('instances');
    empty.append(art(blocked ? 'sem-acesso' : instances.length ? 'sem-resultados' : 'sem-instancias'), node('h3', blocked ? 'Você ainda não tem acesso' : instances.length ? 'Nenhuma instância encontrada' : 'Nenhuma instância ainda'));
    empty.append(node('p', blocked ? 'Peça a quem administra o painel para liberar as telas que você vai usar.' : instances.length ? 'Mude a busca ou o filtro.' : can('instances', 'criar') ? 'Crie uma instância e leia o QR code com o WhatsApp que ela vai usar.' : 'Peça a quem administra o painel para criar uma instância.'));
    if (!instances.length && can('instances', 'criar')) { const create = button('Nova instância', 'plus', 'btn-primary', ''); create.onclick = openCreate; empty.append(create); }
    list.append(empty); return;
  }
  for (const item of visible) {
    const row = node('article', undefined, 'row row-link');
    const main = node('div', undefined, 'row-main');
    const title = node('h3'); const link = node('button', item.name, 'row-title'); link.type = 'button'; title.append(link);
    main.append(title, node('p', describe(item)));
    const actions = node('div', undefined, 'row-actions');
    if (item.state !== 'open') { const connect = button('Conectar', 'qr-code', 'btn-primary'); connect.onclick = event => { event.stopPropagation(); openQr(item.name); }; actions.append(connect); }
    const configure = button('Configurar', 'settings'); actions.append(configure);
    row.onclick = () => openInstance(item.name);
    row.append(node('span', initials(item.profileName || item.name), 'avatar'), main, node('span', stateLabels[item.state] || 'Estado desconhecido', stateBadge(item)), actions);
    list.append(row);
  }
}
async function loadInstances() {
  if (!can('instances')) { instances = []; renderInstances(); $('updated').textContent = ''; return; }
  const data = await request('/instance/fetchInstances');
  if (!Array.isArray(data)) throw Error('Formato da lista de instâncias incompatível com este painel.');
  instances = data.map(row => ({
    name: row.name || row.instance?.instanceName || row.instanceName || '',
    state: row.connectionStatus || row.instance?.status || row.status || '',
    profileName: row.profileName || '', ownerJid: row.ownerJid || row.owner || '',
    token: typeof row.token === 'string' ? row.token : '',
    id: row.id || '', integration: row.integration || '', createdAt: row.createdAt || '', counts: row._count || null,
  })).filter(row => row.name);
  renderInstances(); $('updated').textContent = 'Atualizado às ' + new Date().toLocaleTimeString('pt-BR') + '. A lista se atualiza a cada 30 segundos.';
  if (!$('api').hidden && !$('api').contains(document.activeElement)) renderApi();
  // Refresh only read-only parts of the open instance, so unsaved form edits survive.
  if (!$('instance').hidden) { if (instances.some(item => item.name === detailName)) renderDetail(); else showView('instances', false); }
}

/* ---------- Instance detail ---------- */
const currentInstance = () => instances.find(item => item.name === detailName);
function resetDetail(name) {
  detailName = name; loadedTabs = new Set(); loadedData = {};
  resetSend(); Chat.reset();
  for (const tab of TABS.filter(item => !['overview', 'chat', 'send'].includes(item))) { $(tab + '-form').reset(); $(tab + '-error').textContent = ''; }
  $('webhook-events').replaceChildren(); $('websocket-events').replaceChildren(); $('detail-info').replaceChildren();
  $('chatwoot-hook').textContent = ''; $('chatwoot-hook-field').hidden = true;
}
function openInstance(name, tab = 'overview', push = true) {
  if (!instances.some(item => item.name === name)) { showView('instances', false); return; }
  if (name !== detailName) resetDetail(name);
  detailTab = TABS.includes(tab) && tabAllowed(tab) ? tab : 'overview';
  renderDetail(); showView('instance', push); selectDetailTab(detailTab);
  if (push) window.scrollTo({top: 0});
}
function selectDetailTab(tab) {
  detailTab = tab;
  for (const item of document.querySelectorAll('[data-tab]')) item.setAttribute('aria-selected', String(item.dataset.tab === tab));
  for (const panel of document.querySelectorAll('[data-panel]')) panel.hidden = panel.dataset.panel !== tab;
  history.replaceState(null, '', '#instance/' + encodeURIComponent(detailName) + '/' + tab);
  document.querySelector('.main').classList.toggle('is-wide', tab === 'chat');
  if (tab === 'chat') return Chat.open(detailName);
  Chat.close();
  if (tab === 'send') syncSendState(currentInstance());
  else if (tab !== 'overview') loadTab(tab);
}
function renderDetail() {
  syncSendState(currentInstance());
  const item = currentInstance(); if (!item) return;
  $('detail-title').textContent = item.name;
  $('detail-badge').textContent = stateLabels[item.state] || 'Estado desconhecido'; $('detail-badge').className = stateBadge(item);
  $('detail-sub').textContent = describe(item);
  const connectable = can('instances', 'conectar');
  $('detail-connect').hidden = item.state === 'open' || !connectable;
  $('detail-restart').hidden = (item.state !== 'open' && item.state !== 'connecting') || !connectable;
  $('detail-logout').hidden = (item.state !== 'open' && item.state !== 'connecting') || !connectable;
  const stats = $('detail-stats'); stats.replaceChildren(); stats.hidden = !item.counts;
  for (const [label, key] of [['Mensagens', 'Message'], ['Contatos', 'Contact'], ['Conversas', 'Chat']]) {
    const box = node('div'); box.append(node('dt', label), node('dd', Number(item.counts?.[key] || 0).toLocaleString('pt-BR'))); stats.append(box);
  }
  const info = $('detail-info');
  // Keep a revealed token on screen across the periodic refresh.
  const signature = JSON.stringify([item.name, item.token, item.id, item.integration, item.createdAt]);
  if (info.dataset.signature === signature && info.children.length) return;
  info.dataset.signature = signature; info.replaceChildren();
  credentialRow(info, 'Nome na API', node('span', item.name, 'value'), copyButton(item.name, '', 'Nome copiado.', 'btn-ghost'));
  if (item.token) credentialRow(info, 'Token', ...secretValue(item.token));
  else credentialRow(info, 'Token', node('span', can('instances', 'ver_token') ? 'Indisponível.' : 'Você não tem permissão para ver o token.', 'muted'));
  if (item.id) credentialRow(info, 'ID', node('span', item.id, 'value'), copyButton(item.id, '', 'ID copiado.', 'btn-ghost'));
  if (item.integration) credentialRow(info, 'Tipo', node('span', item.integration === 'WHATSAPP-BAILEYS' ? 'WhatsApp Web (Baileys)' : item.integration));
  if (item.createdAt) credentialRow(info, 'Criada em', node('span', new Date(item.createdAt).toLocaleString('pt-BR')));
}
function syncDependentFields() {
  $('msg-call-field').hidden = !$('set-rejectCall').checked;
  $('webhook-url').required = $('webhook-enabled').checked;
  const proxy = $('proxy-enabled').checked; for (const id of ['proxy-host', 'proxy-port']) $(id).required = proxy;
  const chatwoot = $('chatwoot-enabled').checked; for (const id of ['chatwoot-url', 'chatwoot-accountId', 'chatwoot-token']) $(id).required = chatwoot;
}
const tabLoaders = {
  async behavior(path) {
    const data = await request('/settings/find/' + path);
    return () => {
      for (const flag of BEHAVIOR_FLAGS) $('set-' + flag).checked = Boolean(data?.[flag]);
      $('set-msgCall').value = data?.msgCall || ''; return data || {};
    };
  },
  async webhook(path) {
    const data = await request('/webhook/find/' + path);
    return () => {
      $('webhook-enabled').checked = Boolean(data?.enabled);
      $('webhook-url').value = data?.url || '';
      renderEventChecks($('webhook-events'), Array.isArray(data?.events) && data.events.length ? data.events : DEFAULT_EVENTS);
      $('webhook-by-events').checked = Boolean(data?.webhookByEvents ?? data?.byEvents);
      $('webhook-base64').checked = Boolean(data?.webhookBase64 ?? data?.base64);
      $('webhook-headers').value = JSON.stringify(data?.headers || {}, null, 2);
      return data || {};
    };
  },
  async websocket(path) {
    const data = await request('/websocket/find/' + path);
    if (data === undefined) throw Error('O WebSocket está desligado no servidor. Defina WEBSOCKET_ENABLED=true no Environment e reinicie.');
    return () => {
      $('websocket-enabled').checked = Boolean(data?.enabled);
      renderEventChecks($('websocket-events'), Array.isArray(data?.events) && data.events.length ? data.events : DEFAULT_EVENTS);
      return data || {};
    };
  },
  async proxy(path) {
    const data = await request('/proxy/find/' + path);
    return () => {
      $('proxy-enabled').checked = Boolean(data?.enabled);
      $('proxy-protocol').value = data?.protocol || 'http';
      for (const key of ['host', 'port', 'username', 'password']) $('proxy-' + key).value = data?.[key] || '';
      return data || {};
    };
  },
  async chatwoot(path) {
    let data;
    try { data = await request('/chatwoot/find/' + path); }
    catch (error) {
      if (/chatwoot is disabled/i.test(error.message)) throw Error('O Chatwoot está desligado no servidor. Defina CHATWOOT_ENABLED=true no Environment e reinicie.');
      throw error;
    }
    return () => {
      $('chatwoot-enabled').checked = Boolean(data?.enabled);
      for (const key of ['url', 'accountId', 'token', 'nameInbox']) $('chatwoot-' + key).value = data?.[key] || '';
      for (const flag of CHATWOOT_FLAGS) $('chatwoot-' + flag).checked = Boolean(data?.[flag]);
      showChatwootHook(data?.webhook_url);
      return data || {};
    };
  },
};
function showChatwootHook(url) { $('chatwoot-hook').textContent = url || ''; $('chatwoot-hook-field').hidden = !url; }
async function loadTab(tab) {
  if (loadedTabs.has(tab)) return;
  const name = detailName, marks = loadedTabs, form = $(tab + '-form'), error = $(tab + '-error');
  const submit = form.querySelector('[type="submit"]');
  marks.add(tab); submit.disabled = true; error.textContent = '';
  if (tab === 'webhook' || tab === 'websocket') renderEventChecks($(tab + '-events'), DEFAULT_EVENTS);
  try {
    const apply = await tabLoaders[tab](encodeURIComponent(name));
    if (marks !== loadedTabs) return; // another instance was opened meanwhile
    loadedData[tab] = apply(); syncDependentFields(); submit.disabled = false;
  } catch (failure) {
    if (marks !== loadedTabs) return;
    marks.delete(tab); error.textContent = failure.message;
  }
}
function saveTab(tab, endpoint, buildBody, done) {
  $(tab + '-form').onsubmit = event => {
    event.preventDefault();
    const name = detailName;
    busy(event.submitter, async () => {
      const body = buildBody();
      const result = await request('/' + endpoint + '/set/' + encodeURIComponent(name), 'POST', body);
      if (name === detailName) { loadedData[tab] = {...loadedData[tab], ...(body[endpoint] || body)}; done?.(result); }
      notify('Configuração salva.');
    }, $(tab + '-error'));
  };
}
saveTab('behavior', 'settings', () => {
  const body = Object.fromEntries(BEHAVIOR_FLAGS.map(flag => [flag, $('set-' + flag).checked]));
  body.msgCall = $('set-msgCall').value.trim();
  if (typeof loadedData.behavior?.wavoipToken === 'string') body.wavoipToken = loadedData.behavior.wavoipToken;
  return body;
});
saveTab('webhook', 'webhook', () => {
  const enabled = $('webhook-enabled').checked;
  const value = $('webhook-url').value.trim();
  const url = value ? validWebhookUrl(value) : '';
  if (enabled && !url) throw Error('Informe a URL do webhook.');
  const events = checkedEvents($('webhook-events'));
  if (enabled && !events.length) throw Error('Escolha pelo menos um evento.');
  let headers;
  try { headers = JSON.parse($('webhook-headers').value || '{}'); } catch { throw Error('Os cabeçalhos precisam ser um JSON válido.'); }
  if (!headers || Array.isArray(headers) || typeof headers !== 'object' || Object.values(headers).some(x => typeof x !== 'string')) throw Error('Use um objeto JSON com cabeçalhos de texto.');
  return {webhook: {enabled, url, events, headers, byEvents: $('webhook-by-events').checked, base64: $('webhook-base64').checked}};
});
saveTab('websocket', 'websocket', () => {
  const enabled = $('websocket-enabled').checked, events = checkedEvents($('websocket-events'));
  if (enabled && !events.length) throw Error('Escolha pelo menos um evento.');
  return {websocket: {enabled, events}};
});
saveTab('proxy', 'proxy', () => {
  const enabled = $('proxy-enabled').checked;
  const value = id => enabled ? $('proxy-' + id).value.trim() : '';
  return {enabled, protocol: value('protocol'), host: value('host'), port: value('port'), username: value('username'), password: enabled ? $('proxy-password').value : ''};
});
saveTab('chatwoot', 'chatwoot', () => {
  // Start from the stored record so options this form does not show are preserved.
  const body = Object.fromEntries(Object.entries(loadedData.chatwoot || {}).filter(([key, value]) => value !== null && key !== 'webhook_url'));
  body.enabled = $('chatwoot-enabled').checked;
  for (const key of ['url', 'accountId', 'token', 'nameInbox']) body[key] = $('chatwoot-' + key).value.trim();
  for (const flag of CHATWOOT_FLAGS) body[flag] = $('chatwoot-' + flag).checked;
  return body;
}, result => showChatwootHook(result?.webhook_url));
for (const id of ['set-rejectCall', 'webhook-enabled', 'proxy-enabled', 'chatwoot-enabled']) $(id).addEventListener('change', syncDependentFields);
$('chatwoot-hook-copy').onclick = () => copyText($('chatwoot-hook').textContent, 'URL copiada.');
for (const item of document.querySelectorAll('[data-tab]')) item.onclick = () => selectDetailTab(item.dataset.tab);
$('detail-connect').onclick = () => openQr(detailName);
$('detail-restart').onclick = () => {
  const name = detailName;
  busy($('detail-restart'), async () => { await request('/instance/restart/' + encodeURIComponent(name), 'POST', {}); notify('Instância reiniciada.'); await loadInstances(); });
};
$('detail-logout').onclick = async () => {
  const name = detailName;
  if (!await confirmAction({title: 'Desconectar WhatsApp?', text: 'A instância "' + name + '" continua salva, mas para de enviar e receber até você ler um novo QR code.', confirm: 'Desconectar'})) return;
  busy($('detail-logout'), async () => { await request('/instance/logout/' + encodeURIComponent(name), 'DELETE'); notify('WhatsApp desconectado.'); await loadInstances(); });
};
$('detail-delete').onclick = async () => {
  const name = detailName;
  if (!await confirmAction({title: 'Excluir instância?', text: 'A instância "' + name + '" será desconectada e apagada. Integrações que usam o token dela deixam de funcionar.', confirm: 'Excluir instância'})) return;
  busy($('detail-delete'), async () => { await request('/instance/delete/' + encodeURIComponent(name), 'DELETE'); notify('Instância excluída.'); showView('instances'); await loadInstances(); });
};
$('detail-send').onclick = () => { selectDetailTab('send'); window.scrollTo({top: 0}); };
$('detail-api').onclick = () => { $('ai-instance').value = detailName; showView('api'); window.scrollTo({top: 0}); };

function openCreate() { $('create-error').textContent = ''; $('create-dialog').showModal(); $('instance-name').focus(); }
async function renderQr() {
  $('qr-error').textContent = '';
  const name = qrName;
  const data = await request('/instance/connect/' + encodeURIComponent(name));
  if (name !== qrName || !$('qr-dialog').open) return;
  if (data.instance?.state === 'open' || data.instance?.status === 'open') {
    $('qr-dialog').close(); notify('WhatsApp conectado.'); await loadInstances(); return;
  }
  const base64 = data.base64 || data.qrcode?.base64;
  $('qr-body').replaceChildren();
  if (typeof base64 === 'string' && /^data:image\/(png|jpeg);base64,[a-zA-Z0-9+/=\s]+$/.test(base64)) {
    const image = node('img'); image.src = base64; image.alt = 'QR code para conectar ' + name; $('qr-body').append(image);
  } else {
    $('qr-body').append(node('p', 'O QR code ainda está sendo gerado. Aguarde alguns segundos e clique em Gerar novo QR code.'));
  }
}
function openQr(name) {
  clearInterval(qrTimer); qrName = name; $('qr-name').textContent = name;
  $('qr-body').replaceChildren(icon('loader-circle')); $('qr-dialog').showModal();
  busy($('qr-refresh'), renderQr, $('qr-error'));
  qrTimer = setInterval(async () => {
    try {
      const data = await request('/instance/connectionState/' + encodeURIComponent(name));
      if (qrName !== name) return;
      if (data.instance?.state === 'open') { $('qr-dialog').close(); notify('WhatsApp conectado.'); await loadInstances(); }
    } catch (error) { if (qrName === name) $('qr-error').textContent = error.message; }
  }, 8000);
}

/* ---------- Login ---------- */
function setLoginMode(setup) {
  setupRequired = setup;
  $('login-title').textContent = setup ? 'Criar o primeiro administrador' : 'Entrar no Tilinq';
  $('login-description').textContent = setup ? 'Esta instalação ainda não tem contas. Crie a sua para começar.' : 'Use a conta criada pelo administrador da sua equipe.';
  $('setup-name-label').hidden = !setup; $('setup-key-label').hidden = !setup;
  $('login-name').required = setup; $('setup-key').required = setup;
  $('login-password').minLength = setup ? 12 : 1;
  $('login-password').autocomplete = setup ? 'new-password' : 'current-password';
  $('login-submit-label').textContent = setup ? 'Criar administrador' : 'Entrar';
  $('login-help').textContent = setup ? 'Senha com pelo menos 12 caracteres. Depois, entre sempre com e-mail e senha.' : 'A sessão fica ativa por até 30 dias neste navegador.';
  $('login-submit').disabled = false;
}
async function enterWorkspace(user) {
  currentUser = user; await loadInstances();
  if (!$('login').hidden) { $('login').classList.add('leaving'); await wait(280); $('login').classList.remove('leaving'); }
  $('session-loading').hidden = true; $('login').hidden = true; $('workspace').hidden = false; $('login-password').value = ''; $('setup-key').value = '';
  applyAccess();
  $('api-address').textContent = location.origin;
  route();
  clearInterval(refreshTimer); refreshTimer = setInterval(() => { if (!document.hidden) refreshAccount().then(() => loadInstances()).catch(error => { if (currentUser) notify(error.message, true); }); }, 30000);
}
$('login-form').onsubmit = event => {
  event.preventDefault(); $('login-error').textContent = '';
  busy(event.submitter, async () => {
    const payload = {email: $('login-email').value.trim(), password: $('login-password').value};
    if (setupRequired) { payload.name = $('login-name').value.trim(); payload.apiKey = $('setup-key').value; }
    const data = await accountRequest(setupRequired ? '/setup' : '/login', 'POST', payload);
    await enterWorkspace(data.user);
  }, $('login-error'));
};
$('logout').onclick = () => busy($('logout'), async () => { await accountRequest('/logout', 'POST', {}); signOut(); });
// Restore an existing session before showing the login screen (avoids a login flash on reload).
async function initializeAccount() {
  currentUser = null;
  $('login').hidden = true; $('workspace').hidden = true; $('session-loading').hidden = false;
  $('session-loading').setAttribute('aria-busy', 'true');
  $('session-loading-label').hidden = false; $('session-loading-error').hidden = true; $('session-loading-retry').hidden = true;
  // Long enough for the opening animation to read, even when the server answers instantly.
  const opening = wait(750);
  try {
    let user;
    try { user = (await accountRequest('/me')).user; }
    catch (error) { if (error.status !== 401) throw error; }
    if (user) { await opening; await enterWorkspace(user); return; }
    const status = await accountRequest('/status');
    await opening;
    setLoginMode(status.setupRequired);
    $('session-loading').hidden = true; $('login').hidden = false;
  } catch {
    $('session-loading-label').hidden = true;
    $('session-loading-error').textContent = 'Não foi possível abrir o painel. Confira sua conexão e tente novamente.';
    $('session-loading-error').hidden = false; $('session-loading-retry').hidden = false;
  } finally {
    $('session-loading').setAttribute('aria-busy', 'false');
  }
}
$('session-loading-retry').onclick = initializeAccount;

/* ---------- API & AI integration ---------- */
const EXAMPLE_NUMBER = '5511999999999';
const ENDPOINTS = [
  {title: 'Enviar texto', method: 'POST', path: '/message/sendText/{instance}', about: 'Envia uma mensagem de texto. Aceita delay (ms) para simular digitação.', body: {number: EXAMPLE_NUMBER, text: 'Olá! Seu pedido foi confirmado.'}},
  {title: 'Enviar imagem, vídeo ou documento', method: 'POST', path: '/message/sendMedia/{instance}', about: 'mediatype: image, video, document ou audio. media pode ser uma URL pública ou base64.', body: {number: EXAMPLE_NUMBER, mediatype: 'image', mimetype: 'image/jpeg', caption: 'Seu comprovante', media: 'https://exemplo.com/comprovante.jpg', fileName: 'comprovante.jpg'}},
  {title: 'Enviar áudio (como gravado)', method: 'POST', path: '/message/sendWhatsAppAudio/{instance}', about: 'Envia como mensagem de voz. audio pode ser URL ou base64.', body: {number: EXAMPLE_NUMBER, audio: 'https://exemplo.com/audio.mp3'}},
  {title: 'Enviar botões', method: 'POST', path: '/message/sendButtons/{instance}', about: 'type: reply (até 3), url, call ou copy (até 2 juntos), ou pix (sozinho). Respostas rápidas não se misturam com os outros tipos.', body: {number: EXAMPLE_NUMBER, title: 'Confirma o horário?', description: 'Amanhã às 14h', footer: 'Tilinq', buttons: [{type: 'reply', displayText: 'Confirmar', id: 'confirmar'}, {type: 'reply', displayText: 'Remarcar', id: 'remarcar'}]}},
  {title: 'Enviar lista de opções', method: 'POST', path: '/message/sendList/{instance}', about: 'Até 10 itens. footerText é obrigatório (pode ser vazio). Omita description em vez de enviar vazio.', body: {number: EXAMPLE_NUMBER, title: 'Como podemos ajudar?', description: 'Escolha uma opção', footerText: 'Tilinq', buttonText: 'Ver opções', sections: [{title: 'Atendimento', rows: [{title: 'Segunda via', description: 'Boleto ou fatura', rowId: 'segunda-via'}, {title: 'Falar com a equipe', rowId: 'humano'}]}]}},
  {title: 'Enviar carrossel', method: 'POST', path: '/message/sendCarousel/{instance}', about: 'Até 10 cartões, cada um com 1 a 3 botões (reply, url, call ou copy).', body: {number: EXAMPLE_NUMBER, body: 'Conheça nossos planos', cards: [{title: 'Básico', body: 'Para começar', imageUrl: 'https://exemplo.com/basico.jpg', buttons: [{type: 'reply', displayText: 'Quero este', id: 'basico'}]}]}},
  {title: 'Enviar enquete', method: 'POST', path: '/message/sendPoll/{instance}', about: 'De 2 a 10 opções diferentes.', body: {number: EXAMPLE_NUMBER, name: 'Qual horário prefere?', selectableCount: 1, values: ['Manhã', 'Tarde']}},
  {title: 'Enviar localização', method: 'POST', path: '/message/sendLocation/{instance}', about: 'name e address são obrigatórios.', body: {number: EXAMPLE_NUMBER, name: 'Nossa loja', address: 'Av. Paulista, 1000', latitude: -23.561414, longitude: -46.655881}},
  {title: 'Enviar contato', method: 'POST', path: '/message/sendContact/{instance}', about: 'Aceita um ou mais contatos.', body: {number: EXAMPLE_NUMBER, contact: [{fullName: 'Maria Souza', phoneNumber: '+5511988887777', wuid: '5511988887777', organization: 'Empresa'}]}},
  {title: 'Enviar figurinha', method: 'POST', path: '/message/sendSticker/{instance}', about: 'sticker pode ser URL ou base64.', body: {number: EXAMPLE_NUMBER, sticker: 'https://exemplo.com/figurinha.png'}},
  {title: 'Enviar vídeo redondo', method: 'POST', path: '/message/sendPtv/{instance}', about: 'video pode ser URL ou base64 (MP4).', body: {number: EXAMPLE_NUMBER, video: 'https://exemplo.com/video.mp4'}},
  {title: 'Reagir a uma mensagem', method: 'POST', path: '/message/sendReaction/{instance}', about: 'reaction vazio remove a reação.', body: {key: {id: 'ID_DA_MENSAGEM', remoteJid: EXAMPLE_NUMBER + '@s.whatsapp.net', fromMe: false}, reaction: '👍'}},
  {title: 'Verificar se o número tem WhatsApp', method: 'POST', path: '/chat/whatsappNumbers/{instance}', about: 'Retorna exists e jid para cada número.', body: {numbers: [EXAMPLE_NUMBER]}},
  {title: 'Buscar mensagens de uma conversa', method: 'POST', path: '/chat/findMessages/{instance}', about: 'Filtra por remoteJid (número@s.whatsapp.net). Use page e offset para paginar.', body: {where: {key: {remoteJid: EXAMPLE_NUMBER + '@s.whatsapp.net'}}, page: 1, offset: 20}},
  {title: 'Estado da instância', method: 'GET', path: '/instance/connectionState/{instance}', about: 'instance.state: open (conectada), connecting ou close.'},
  {title: 'Gerar QR code', method: 'GET', path: '/instance/connect/{instance}', about: 'Retorna base64 (imagem PNG) e pairingCode para conectar o WhatsApp.'},
  {title: 'Configurar webhook', method: 'POST', path: '/webhook/set/{instance}', about: 'Define a URL que recebe os eventos da instância.', body: {webhook: {enabled: true, url: 'https://seu-sistema.com/webhook', events: DEFAULT_EVENTS, byEvents: false, base64: false}}},
  {title: 'Listar instâncias', method: 'GET', path: '/instance/fetchInstances', global: true, about: 'Com a chave global lista todas as instâncias; com o token de uma instância, retorna só ela.'},
  {title: 'Criar instância', method: 'POST', path: '/instance/create', global: true, about: 'Exige a chave global. A resposta traz o token da nova instância.', body: {instanceName: 'atendimento', integration: 'WHATSAPP-BAILEYS', qrcode: true}},
];
function selectedInstance() { return instances.find(item => item.name === $('ai-instance').value) || null; }
function resolvePath(path, instance) {
  const value = instance ? encodeURIComponent(instance.name) : '{instancia}';
  return path.replace(/\{instance\}|\{instanceName\}/g, value);
}
function snippets(endpoint, instance) {
  const url = location.origin + resolvePath(endpoint.path, instance);
  const keyVar = endpoint.global ? 'TROVEN_API_KEY' : 'TILINQ_TOKEN';
  const hasBody = ['POST', 'PUT', 'PATCH'].includes(endpoint.method);
  const json = endpoint.body ? JSON.stringify(endpoint.body, null, 2) : '{}';
  return {
    cURL: 'curl -X ' + endpoint.method + " '" + url + "' \\\n  -H \"apikey: $" + keyVar + '"' + (hasBody ? " \\\n  -H 'Content-Type: application/json' \\\n  -d '" + json.replace(/'/g, "'\\''") + "'" : ''),
    JavaScript: "const response = await fetch('" + url + "', {\n  method: '" + endpoint.method + "',\n  headers: {\n    apikey: process.env." + keyVar + ',' + (hasBody ? "\n    'Content-Type': 'application/json'," : '') + '\n  },' + (hasBody ? '\n  body: JSON.stringify(' + json.replace(/\n/g, '\n  ') + '),' : '') + '\n});\nconst data = await response.json();',
    Python: 'import os, requests\n\nresponse = requests.' + endpoint.method.toLowerCase() + '(\n    "' + url + '",\n    headers={"apikey": os.environ["' + keyVar + '"]},' + (hasBody ? '\n    json=' + json.replace(/\btrue\b/g, 'True').replace(/\bfalse\b/g, 'False').replace(/\bnull\b/g, 'None').replace(/\n/g, '\n    ') + ',' : '') + '\n    timeout=30,\n)\ndata = response.json()',
  };
}
function codeBlock(sources) {
  const wrap = node('div', undefined, 'code');
  const head = node('div', undefined, 'code-head'); const tabs = node('div', undefined, 'code-tabs'); tabs.setAttribute('role', 'tablist');
  const pre = node('pre'); let active = Object.keys(sources)[0];
  const select = name => { active = name; pre.textContent = sources[name]; for (const tab of tabs.children) tab.setAttribute('aria-selected', String(tab.textContent === name)); };
  for (const name of Object.keys(sources)) { const tab = node('button', name); tab.type = 'button'; tab.setAttribute('role', 'tab'); tab.onclick = () => select(name); tabs.append(tab); }
  head.append(tabs, copyButton(() => sources[active], 'Copiar', 'Código copiado.', 'btn-on-dark'));
  wrap.append(head, pre); select(active); return wrap;
}
function methodBadge(method) { return node('span', method, 'method method-' + method.toLowerCase()); }
function endpointPrompt(endpoint, instance) {
  return [
    'Preciso integrar meu sistema com a API de WhatsApp Tilinq.',
    '', 'Endpoint: ' + endpoint.method + ' ' + location.origin + resolvePath(endpoint.path, instance),
    'Autenticação: cabeçalho HTTP apikey com ' + (endpoint.global ? 'a chave global (variável de ambiente TROVEN_API_KEY).' : 'o token da instância (variável de ambiente TILINQ_TOKEN).'),
    endpoint.about ? 'Observação: ' + endpoint.about : '',
    endpoint.body ? '\nCorpo JSON de exemplo:\n```json\n' + JSON.stringify(endpoint.body, null, 2) + '\n```' : '',
    '', 'Especificação OpenAPI completa: ' + location.origin + '/docs/openapi.json',
    '', 'Escreva o código para chamar este endpoint a partir do meu backend, com tratamento de erros e o token lido de variável de ambiente. Pergunte qual linguagem eu uso se não estiver claro.',
  ].filter(line => line !== '').join('\n');
}
function renderEndpoint(endpoint, instance) {
  const item = node('details', undefined, 'endpoint');
  const summary = node('summary'); const title = node('span', undefined, 'endpoint-title');
  title.append(node('strong', endpoint.title), node('code', resolvePath(endpoint.path, instance)));
  summary.append(methodBadge(endpoint.method), title, icon('chevron-down')); item.append(summary);
  item.addEventListener('toggle', () => {
    if (!item.open || item.querySelector('.endpoint-body')) return;
    const body = node('div', undefined, 'endpoint-body');
    if (endpoint.about) body.append(node('p', endpoint.about));
    body.append(codeBlock(snippets(endpoint, instance)));
    const actions = node('div', undefined, 'row-actions');
    actions.append(copyButton(() => endpointPrompt(endpoint, selectedInstance()), 'Copiar para IA', 'Texto para IA copiado. Cole no seu assistente.'));
    body.append(actions); item.append(body);
  });
  return item;
}
function credentialRow(list, label, valueNode, ...actions) {
  const dd = node('dd'); dd.append(valueNode, ...actions); list.append(node('dt', label), dd);
}
function secretValue(secret) {
  const mask = '•'.repeat(24); const value = node('span', mask, 'value'); let shown = false;
  const reveal = iconButton('Mostrar token', 'eye');
  reveal.onclick = () => { shown = !shown; value.textContent = shown ? secret : mask; reveal.replaceChildren(icon(shown ? 'eye-off' : 'eye')); reveal.setAttribute('aria-label', shown ? 'Ocultar token' : 'Mostrar token'); reveal.title = reveal.getAttribute('aria-label'); };
  return [value, reveal, copyButton(secret, '', 'Token copiado. Guarde em local seguro.', 'btn-ghost')];
}
function renderCredentials(instance) {
  const list = $('credentials'); list.replaceChildren();
  credentialRow(list, 'URL base', node('span', location.origin, 'value'), copyButton(location.origin, '', 'URL copiada.', 'btn-ghost'));
  credentialRow(list, 'Cabeçalho', node('span', 'apikey: <token>', 'value'));
  if (instance && instance.token) {
    credentialRow(list, 'Token de ' + instance.name, ...secretValue(instance.token));
  } else if (instance) {
    credentialRow(list, 'Token de ' + instance.name, node('span', can('instances', 'ver_token') ? 'Token indisponível para esta instância.' : 'Você não tem permissão para ver o token. Peça a quem administra o painel.', 'muted'));
  } else {
    credentialRow(list, 'Token da instância', node('span', 'Selecione uma instância acima para ver o token dela.', 'muted'));
  }
  credentialRow(list, 'Chave global', node('span', 'AUTHENTICATION_API_KEY do servidor. Não aparece no painel. Necessária para criar e listar instâncias e para o MCP.', 'muted'));
  credentialRow(list, 'MCP (agentes de IA)', node('span', location.origin + '/mcp', 'value'), copyButton(location.origin + '/mcp', '', 'Endereço MCP copiado.', 'btn-ghost'));
  credentialRow(list, 'OpenAPI', node('span', location.origin + '/docs/openapi.json', 'value'), copyButton(location.origin + '/docs/openapi.json', '', 'URL copiada.', 'btn-ghost'));
}
function buildPrompt() {
  const instance = selectedInstance();
  const name = instance ? instance.name : '{instancia}';
  const encoded = instance ? encodeURIComponent(instance.name) : '{instancia}';
  const goal = $('ai-goal').value.trim();
  const token = can('instances', 'ver_token') && $('ai-include-token').checked && instance?.token ? instance.token : '';
  const lines = [
    '# Integração com o Tilinq (API de WhatsApp)', '',
    'Quero que você me ajude a integrar meu sistema ao Tilinq, uma API REST de WhatsApp (conexão via WhatsApp Web).', '',
    '## Objetivo', goal || '(Descreva aqui o que você quer construir.)', '',
    '## Acesso',
    '- URL base: ' + location.origin,
    '- Autenticação: cabeçalho HTTP `apikey` em todas as requisições.',
    '- Instância: `' + name + '`' + (instance ? ', estado atual: ' + (stateLabels[instance.state] || instance.state || 'desconhecido') : '') + '. Ela vai no final das rotas, ex.: `/message/sendText/' + encoded + '`.',
    token ? '- Token da instância: `' + token + '` (guarde na variável de ambiente TILINQ_TOKEN; nunca no front-end nem no Git).' : '- Token da instância: use a variável de ambiente `TILINQ_TOKEN` (o valor está no painel Tilinq, em API e integrações). Vale para as rotas da própria instância.',
    '- Chave global (`TROVEN_API_KEY`): só necessária para criar/listar instâncias e para o MCP.',
    '- Especificação OpenAPI completa: ' + location.origin + '/docs/openapi.json',
    '- Documentação interativa: ' + location.origin + '/docs/',
    '- Números: DDI + DDD + número, só dígitos (ex.: 5511999999999). Em respostas e webhooks o contato aparece como `5511999999999@s.whatsapp.net`.',
    '- Grupos: o identificador termina em `@g.us` e pode ser usado no campo `number`. Em mensagens de grupo, quem escreveu vem em `data.key.participant`.',
    '- Contatos `@lid`: o WhatsApp às vezes identifica o contato por um código terminado em `@lid`. Quando o número é conhecido, `data.key.remoteJid` já vem com ele. Se ainda vier `@lid`, o número não foi resolvido: responda usando esse mesmo valor no campo `number` e não o trate como telefone.', '',
    '## Endpoints principais',
  ];
  for (const endpoint of ENDPOINTS) {
    lines.push('', '### ' + endpoint.title, '`' + endpoint.method + ' ' + resolvePath(endpoint.path, instance) + '`' + (endpoint.global ? ' (chave global)' : ''));
    if (endpoint.about) lines.push(endpoint.about);
    if (endpoint.body) lines.push('```json', JSON.stringify(endpoint.body, null, 2), '```');
  }
  lines.push('', '## Receber mensagens (webhook)',
    'Configure com `POST /webhook/set/' + encoded + '` (exemplo acima) ou pelo painel. O Tilinq envia um POST JSON para a sua URL a cada evento.',
    'Eventos úteis: MESSAGES_UPSERT (mensagem recebida ou enviada), MESSAGES_UPDATE (entregue/lida), SEND_MESSAGE, CONNECTION_UPDATE (conectou/caiu), QRCODE_UPDATED.',
    'Formato aproximado de uma mensagem recebida (confira com um evento real):',
    '```json', JSON.stringify({event: 'messages.upsert', instance: name, data: {key: {remoteJid: EXAMPLE_NUMBER + '@s.whatsapp.net', fromMe: false, id: '3EB0...'}, pushName: 'Cliente', message: {conversation: 'Olá, quero saber do meu pedido'}, messageType: 'conversation', messageTimestamp: 1765400000}, date_time: '2026-12-11T10:00:00.000Z', server_url: location.origin, apikey: '<token da instância>'}, null, 2), '```',
    '- Texto simples vem em `data.message.conversation`; texto com formatação ou resposta em `data.message.extendedTextMessage.text`.',
    '- Resposta de botão: o formato depende da versão do WhatsApp, então trate os dois. O mais comum é `data.message.interactiveResponseMessage.nativeFlowResponseMessage.paramsJson`, um texto JSON que contém `id` (o identificador do botão) e `display_text`; em versões antigas vem em `data.message.buttonsResponseMessage.selectedButtonId`. Confirme com um evento real antes de depender de um formato.',
    '- Resposta de lista: `data.message.listResponseMessage.singleSelectReply.selectedRowId`.',
    '- Resposta de enquete: chega criptografada. Para ler os votos use `POST /chat/getPollVote/' + encoded + '`.',
    '- Ignore eventos com `data.key.fromMe = true` para não responder às próprias mensagens.',
    '- Responda ao webhook com HTTP 200 rapidamente e processe em segundo plano.',
    '- O mesmo evento pode chegar mais de uma vez: guarde o `data.key.id` já processado e ignore repetidos.',
    '- Mídia recebida (imagem, áudio, documento): ative `base64: true` no webhook para receber o arquivo em base64, ou baixe depois com `POST /chat/getBase64FromMediaMessage/' + encoded + '` enviando `{"message": {"key": {"id": "<data.key.id>"}}}`.',
    '', '## Segurança do webhook',
    'Qualquer pessoa que descubra a URL do seu webhook pode enviar eventos falsos. Proteja assim:',
    '- Ao configurar o webhook, envie `headers` com um segredo, por exemplo `{"x-webhook-secret": "<valor longo e aleatório>"}`. O Tilinq repete esse cabeçalho em cada chamada.',
    '- No seu servidor, compare o cabeçalho com o segredo guardado em variável de ambiente (comparação em tempo constante) e responda 401 se for diferente ou se faltar.',
    '- Use HTTPS na URL do webhook e não registre o segredo nem o token em logs.', '',
    '## MCP (opcional, para agentes de IA)',
    'Servidor MCP Streamable HTTP em ' + location.origin + '/mcp com cabeçalho `apikey` (chave global). Ferramentas: list_instances, create_instance, connect_instance, connection_state, send_text, set_webhook, get_webhook, api_request, api_documentation.', '',
    '## Regras importantes',
    '- HTTP 200/201 significa que a API aceitou o envio, não que a mensagem foi entregue. Use MESSAGES_UPDATE para acompanhar o status.',
    '- Não repita envios automaticamente sem controle de duplicidade.',
    '- Botões: até 3 respostas rápidas (`reply`), ou até 2 entre `url`, `call` e `copy`, ou 1 botão `pix` sozinho. Não misture respostas rápidas com os outros tipos. Listas: no máximo 10 itens no total.',
    '- Envios em massa: espace as mensagens (alguns segundos entre uma e outra, usando `delay` ou uma fila), evite mandar a mesma mensagem idêntica para muita gente e só escreva para quem espera receber. Envio agressivo pode bloquear o número.',
    '- Se o envio falhar com erro de conexão, consulte `GET /instance/connectionState/' + encoded + '` antes de tentar de novo.',
    '- Chame a API sempre do backend; nunca exponha o token no navegador ou app.', '',
    'Com base nisso, gere o código da integração na stack que eu usar (pergunte se eu não disser), com tratamento de erros e configuração por variáveis de ambiente.');
  return lines.join('\n');
}
function renderApi() {
  const instance = selectedInstance();
  renderCredentials(instance);
  if (!$('ai-preview').hidden) $('ai-preview').textContent = buildPrompt();
  renderCatalog();
}
$('ai-instance').onchange = renderApi;
$('ai-include-token').onchange = () => { if (!$('ai-preview').hidden) $('ai-preview').textContent = buildPrompt(); };
$('ai-goal').oninput = () => { if (!$('ai-preview').hidden) $('ai-preview').textContent = buildPrompt(); };
$('ai-copy').onclick = async () => {
  if (await copyText(buildPrompt(), 'Texto copiado. Cole no ChatGPT, Claude ou outra IA.')) {
    const target = $('ai-copy'); target.replaceChildren(icon('check'), node('span', 'Copiado'));
    setTimeout(() => target.replaceChildren(icon('copy'), node('span', 'Copiar para IA')), 2000);
  }
};
$('ai-preview-toggle').onclick = () => {
  const preview = $('ai-preview'); preview.hidden = !preview.hidden;
  if (!preview.hidden) preview.textContent = buildPrompt();
  $('ai-preview-toggle').textContent = preview.hidden ? 'Ver texto' : 'Ocultar texto';
  $('ai-preview-toggle').setAttribute('aria-expanded', String(!preview.hidden));
};
let catalogKey = '';
$('endpoint-search').oninput = () => renderCatalog();
$('endpoint-category').onchange = () => renderCatalog();
/* ---------- Endpoint catalog, grouped by function ---------- */
const CATEGORIES = [
  ['instance', 'Instância', ['instance']],
  ['message', 'Mensagens', ['message']],
  ['chat', 'Conversas, contatos e perfil', ['chat']],
  ['group', 'Grupos', ['group']],
  ['settings', 'Comportamento e proxy', ['settings', 'proxy']],
  ['events', 'Webhook e eventos', ['webhook', 'websocket', 'rabbitmq', 'sqs', 'nats', 'pusher', 'kafka']],
  ['label', 'Etiquetas e ligações', ['label', 'call']],
  ['business', 'WhatsApp Business', ['business', 'template']],
  ['chatwoot', 'Chatwoot', ['chatwoot']],
  ['bots', 'Chatbots e IA', ['typebot', 'openai', 'dify', 'flowise', 'n8n', 'evoai', 'evolutionBot']],
  ['storage', 'Arquivos (S3)', ['s3']],
  ['system', 'Sistema e avançado', []],
];
const PROVIDERS = {webhook: 'Webhook', websocket: 'WebSocket', rabbitmq: 'RabbitMQ', sqs: 'SQS', nats: 'NATS', pusher: 'Pusher', kafka: 'Kafka', proxy: 'proxy', settings: 'comportamento', chatwoot: 'Chatwoot', typebot: 'Typebot', openai: 'OpenAI', dify: 'Dify', flowise: 'Flowise', n8n: 'n8n', evoai: 'EvoAI', evolutionBot: 'Evolution Bot'};
const GENERIC_TITLES = {set: 'Salvar configuração', find: 'Consultar configuração', create: 'Criar bot', fetch: 'Consultar bot', update: 'Atualizar bot', delete: 'Excluir bot', settings: 'Salvar ajustes padrão', fetchSettings: 'Consultar ajustes padrão', changeStatus: 'Mudar status da conversa', fetchSessions: 'Listar sessões', ignoreJid: 'Ignorar um contato', webhook: 'Receber webhook', start: 'Iniciar fluxo', creds: 'Credenciais', getModels: 'Listar modelos'};
const TITLES = {
  'instance/create': 'Criar instância', 'instance/fetchInstances': 'Listar instâncias', 'instance/connect': 'Gerar QR code', 'instance/connectionState': 'Estado da conexão', 'instance/restart': 'Reiniciar', 'instance/logout': 'Desconectar WhatsApp', 'instance/delete': 'Excluir instância', 'instance/setPresence': 'Definir presença (online/offline)',
  'message/sendText': 'Enviar texto', 'message/sendMedia': 'Enviar imagem, vídeo ou documento', 'message/sendWhatsAppAudio': 'Enviar áudio de voz', 'message/sendSticker': 'Enviar figurinha', 'message/sendPtv': 'Enviar vídeo redondo', 'message/sendButtons': 'Enviar botões', 'message/sendList': 'Enviar lista', 'message/sendCarousel': 'Enviar carrossel', 'message/sendPoll': 'Enviar enquete', 'message/sendLocation': 'Enviar localização', 'message/sendContact': 'Enviar contato', 'message/sendReaction': 'Reagir a uma mensagem', 'message/sendStatus': 'Publicar status', 'message/sendTemplate': 'Enviar modelo (API oficial)',
  'chat/whatsappNumbers': 'Verificar se o número tem WhatsApp', 'chat/findMessages': 'Buscar mensagens', 'chat/findChats': 'Listar conversas', 'chat/findChatByRemoteJid': 'Consultar uma conversa', 'chat/findContacts': 'Listar contatos', 'chat/findChannels': 'Listar canais', 'chat/findStatusMessage': 'Buscar status de entrega', 'chat/markMessageAsRead': 'Marcar como lida', 'chat/markMessageAsPlayed': 'Marcar áudio como ouvido', 'chat/markChatUnread': 'Marcar conversa como não lida', 'chat/archiveChat': 'Arquivar conversa', 'chat/deleteMessageForEveryone': 'Apagar mensagem para todos', 'chat/updateMessage': 'Editar mensagem', 'chat/sendPresence': 'Mostrar "digitando"', 'chat/updateBlockStatus': 'Bloquear ou desbloquear contato', 'chat/getBase64FromMediaMessage': 'Baixar mídia em base64', 'chat/getPollVote': 'Consultar votos da enquete', 'chat/fetchProfile': 'Consultar perfil', 'chat/fetchBusinessProfile': 'Consultar perfil comercial', 'chat/fetchProfilePictureUrl': 'Foto de um contato', 'chat/updateProfileName': 'Mudar nome do perfil', 'chat/updateProfileStatus': 'Mudar recado do perfil', 'chat/updateProfilePicture': 'Mudar foto do perfil', 'chat/removeProfilePicture': 'Remover foto do perfil', 'chat/fetchPrivacySettings': 'Consultar privacidade', 'chat/updatePrivacySettings': 'Mudar privacidade',
  'group/create': 'Criar grupo', 'group/fetchAllGroups': 'Listar grupos', 'group/findGroupInfos': 'Consultar grupo', 'group/participants': 'Listar participantes', 'group/updateParticipant': 'Adicionar, remover ou promover participantes', 'group/updateGroupSubject': 'Mudar nome do grupo', 'group/updateGroupDescription': 'Mudar descrição', 'group/updateGroupPicture': 'Mudar foto', 'group/updateSetting': 'Mudar permissões do grupo', 'group/updateMemberAddMode': 'Definir quem adiciona membros', 'group/toggleEphemeral': 'Mensagens temporárias', 'group/inviteCode': 'Obter link de convite', 'group/revokeInviteCode': 'Revogar link de convite', 'group/inviteInfo': 'Consultar convite', 'group/acceptInviteCode': 'Entrar pelo convite', 'group/sendInvite': 'Enviar convite', 'group/leaveGroup': 'Sair do grupo',
  'label/findLabels': 'Listar etiquetas', 'label/handleLabel': 'Aplicar ou remover etiqueta', 'call/offer': 'Fazer ligação',
  'business/getCatalog': 'Consultar catálogo', 'business/getCollections': 'Consultar coleções', 'template/create': 'Criar modelo', 'template/find': 'Listar modelos', 'template/edit': 'Editar modelo', 'template/delete': 'Excluir modelo',
  's3/getMedia': 'Listar arquivos', 's3/getMediaUrl': 'Obter link de um arquivo',
};
const categoryOf = tag => (CATEGORIES.find(([, , tags]) => tags.includes(tag)) || CATEGORIES[CATEGORIES.length - 1])[0];
function endpointTitle(path) {
  const [tag, action = tag] = path.split('/').filter(part => part && !part.startsWith('{'));
  if (TITLES[tag + '/' + action]) return TITLES[tag + '/' + action];
  if (PROVIDERS[tag] && GENERIC_TITLES[action]) return GENERIC_TITLES[action] + ' (' + PROVIDERS[tag] + ')';
  return path.split('/').filter(part => part && !part.startsWith('{')).join(' / ');
}
function loadOpenapi() {
  openapiPromise ||= fetch('/docs/openapi.json', {cache: 'no-store', signal: AbortSignal.timeout(20000)})
    .then(response => { if (!response.ok) throw Error('HTTP ' + response.status); return response.json(); })
    .then(data => (openapi = data))
    .catch(error => { openapiPromise = null; throw error; });
  return openapiPromise;
}
function resolveRef(schema, depth = 0) {
  if (!schema || typeof schema !== 'object' || depth > 8) return schema;
  if (Array.isArray(schema)) return schema.map(item => resolveRef(item, depth + 1));
  if (typeof schema.$ref === 'string' && schema.$ref.startsWith('#/')) {
    let target = openapi; for (const key of schema.$ref.slice(2).split('/')) target = target?.[key];
    return resolveRef(target, depth + 1);
  }
  return Object.fromEntries(Object.entries(schema).map(([key, value]) => [key, resolveRef(value, depth + 1)]));
}
function exampleFrom(schema, depth = 0) {
  if (!schema || depth > 4) return undefined;
  if (schema.example !== undefined) return schema.example;
  if (schema.enum) return schema.enum[0];
  if (schema.oneOf || schema.anyOf) return exampleFrom((schema.oneOf || schema.anyOf)[0], depth + 1);
  if (schema.type === 'object' || schema.properties) {
    const keys = Object.keys(schema.properties || {}); const required = schema.required || [];
    const chosen = required.length ? keys.filter(key => required.includes(key)) : keys.slice(0, 4);
    return Object.fromEntries(chosen.map(key => [key, key === 'number' ? EXAMPLE_NUMBER : exampleFrom(schema.properties[key], depth + 1)]));
  }
  if (schema.type === 'array') { const item = exampleFrom(schema.items, depth + 1); return item === undefined ? [] : [item]; }
  return {string: 'texto', integer: 0, number: 0, boolean: false}[schema.type];
}
async function renderCatalog() {
  const target = $('endpoint-catalog');
  if (!openapi) {
    target.replaceChildren(node('p', 'Carregando os endpoints…', 'catalog-note'));
    try { await loadOpenapi(); } catch { target.replaceChildren(node('p', 'Não foi possível carregar /docs/openapi.json. Abra a documentação interativa para ver os endpoints.', 'catalog-note')); return; }
  }
  const instance = selectedInstance(); const query = $('endpoint-search').value.trim().toLocaleLowerCase('pt-BR');
  const picker = $('endpoint-category'); const chosen = picker.value;
  // The instance list refreshes periodically: keep what the person opened unless something changed.
  const key = JSON.stringify([instance?.name, query, chosen]);
  if (key === catalogKey && target.querySelector('.category')) return;
  catalogKey = key;
  const groups = new Map(CATEGORIES.map(([id]) => [id, []]));
  let total = 0;
  for (const [path, operations] of Object.entries(openapi.paths || {})) {
    if (path.startsWith('/console/') || path === '/') continue;
    for (const [method, operation] of Object.entries(operations)) {
      if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue;
      total++;
      const category = categoryOf(path.split('/')[1]);
      const curated = ENDPOINTS.find(item => item.method === method.toUpperCase() && item.path.replace('{instance}', '{instanceName}') === path);
      const title = curated?.title || endpointTitle(path);
      const label = CATEGORIES.find(([id]) => id === category)[1];
      if (query && ![method, path, title, label].join(' ').toLocaleLowerCase('pt-BR').includes(query)) continue;
      groups.get(category).push({method: method.toUpperCase(), path, operation, curated, title});
    }
  }
  if (picker.options.length === 1) for (const [id, label] of CATEGORIES) if (groups.get(id).length) picker.append(new Option(label, id));
  $('endpoint-count').textContent = total + ' endpoints, separados por função.';
  const fragment = document.createDocumentFragment();
  for (const [id, label] of CATEGORIES) {
    const entries = groups.get(id);
    if (!entries.length || (chosen && chosen !== id)) continue;
    entries.sort((a, b) => Number(!a.curated) - Number(!b.curated) || a.title.localeCompare(b.title, 'pt-BR'));
    const section = node('details', undefined, 'category');
    const summary = node('summary'); summary.append(node('strong', label), node('span', String(entries.length), 'count'), icon('chevron-down'));
    const list = node('div', undefined, 'category-list');
    section.append(summary, list);
    // Rows are built when the category is first opened.
    const fill = () => {
      if (list.childElementCount) return;
      for (const {method, path, operation, curated, title} of entries) {
        if (curated) { list.append(renderEndpoint(curated, instance)); continue; }
        const schema = resolveRef(operation.requestBody?.content?.['application/json']?.schema);
        const example = schema && Object.keys(schema.properties || {}).length ? exampleFrom(schema) : undefined;
        const guarded = Array.isArray(operation.security) && operation.security.length > 0;
        const global = guarded && !path.includes('{instanceName}');
        list.append(renderEndpoint({title, method, path, global, body: example,
          about: guarded ? (global ? 'Rota sem instância no caminho: use a chave global.' : 'Autentique com o token da instância.') : 'Rota pública, sem autenticação.'}, instance));
      }
    };
    section.addEventListener('toggle', () => { if (section.open) fill(); });
    if (query || chosen) { section.open = true; fill(); }
    fragment.append(section);
  }
  target.replaceChildren(fragment.childElementCount ? fragment : node('p', 'Nenhum endpoint encontrado para "' + query + '".', 'catalog-note'));
}

/* ---------- Webhook & events ---------- */
function validWebhookUrl(value) {
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw Error('Use uma URL HTTP/HTTPS sem usuário e senha.');
  return url.href;
}
function renderEventChecks(container, selected) {
  container.replaceChildren();
  const known = new Set(WEBHOOK_EVENTS.map(([id]) => id));
  const extra = selected.filter(id => !known.has(id)).map(id => [id, id, 'Evento configurado pela API']);
  for (const [id, label, detail] of [...WEBHOOK_EVENTS, ...extra]) {
    const option = node('label', undefined, 'check'); const input = node('input'); input.type = 'checkbox'; input.value = id; input.checked = selected.includes(id);
    const text = node('span'); text.append(node('strong', label)); if (detail) text.append(node('small', detail));
    option.title = id; option.append(input, text); container.append(option);
  }
}
const checkedEvents = container => [...container.querySelectorAll('input:checked')].map(input => input.value);

/* ---------- Team ---------- */
$('password-form').onsubmit = event => {
  event.preventDefault(); $('password-result').textContent = '';
  busy(event.submitter, async () => { await accountRequest('/password', 'POST', {currentPassword: $('current-password').value, password: $('new-password').value}); $('password-form').reset(); $('password-result').textContent = 'Senha alterada. Suas outras sessões foram encerradas.'; }, $('password-result'));
};

/* ---------- Wiring ---------- */
$('new-instance').onclick = openCreate;
$('refresh').onclick = () => busy($('refresh'), loadInstances);
$('search').oninput = renderInstances;
for (const item of document.querySelectorAll('[data-filter]')) item.onclick = () => {
  stateFilter = item.dataset.filter;
  for (const other of document.querySelectorAll('[data-filter]')) other.setAttribute('aria-pressed', String(other === item));
  renderInstances();
};
for (const item of document.querySelectorAll('[data-view]')) item.onclick = () => { showView(item.dataset.view); window.scrollTo({top: 0}); };
for (const item of document.querySelectorAll('[data-close]')) item.onclick = () => $(item.dataset.close).close();
window.addEventListener('popstate', () => { if (currentUser) route(); });
$('qr-dialog').addEventListener('close', () => { clearInterval(qrTimer); qrName = ''; $('qr-body').replaceChildren(); });
$('qr-refresh').onclick = () => busy($('qr-refresh'), renderQr, $('qr-error'));
$('create-form').onsubmit = event => {
  event.preventDefault(); $('create-error').textContent = ''; const name = $('instance-name').value.trim();
  if (!name) { $('create-error').textContent = 'Informe o nome da instância.'; return; }
  busy(event.submitter, async () => {
    const payload = {instanceName: name, integration: 'WHATSAPP-BAILEYS', qrcode: true};
    const webhookUrl = $('create-webhook-url').value.trim();
    if (webhookUrl) payload.webhook = {enabled: true, url: validWebhookUrl(webhookUrl), events: DEFAULT_EVENTS, byEvents: false, base64: false};
    await request('/instance/create', 'POST', payload);
    $('create-dialog').close(); $('instance-name').value = ''; $('create-webhook-url').value = ''; notify('Instância criada. Leia o QR code para continuar.');
    await loadInstances(); openInstance(name); openQr(name);
  }, $('create-error'));
};

hydrateIcons();
fetch('/manager/assets/version.txt', {cache: 'no-store'})
  .then(response => response.ok ? response.text() : '')
  .then(text => {
    const version = text.trim();
    if (!/^\d+\.\d+\.\d+$/.test(version)) return;
    $('app-version').textContent = version;
    $('sidebar-version').textContent = 'Versão ' + version;
  })
  .catch(() => {});
initSend();
initializeAccount();
