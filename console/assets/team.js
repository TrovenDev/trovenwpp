'use strict';

/* Users and permissions screens. Helpers ($, node, button, accountRequest, busy…) live in app.js.
   Every rule here is repeated by the server; hiding a control never replaces the server check. */
const PAGE_SIZE = 10;
const PRESETS = [['none', 'Sem acesso'], ['read', 'Somente leitura'], ['operator', 'Operador'], ['full', 'Completo']];
const SENSITIVE_ACTIONS = ['excluir', 'ver_token'];
let usersCache = [], moduleCatalog = null, usersPage = 1, permissionsPage = 1;
let editingUserId = null, editingPermissionId = null, userPhoto = '', resetUser = null;
let draft = {}, draftFull = false, draftCategory = '', draftTarget = null;
let selection = new Set(), selectionKind = '';

const roleText = user => user?.full ? 'Administrador' : 'Usuário';
const plain = text => (text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function setAvatar(target, user) {
  target.textContent = ''; target.style.backgroundImage = '';
  target.classList.toggle('has-photo', !!user.photo);
  if (user.photo) target.style.backgroundImage = 'url("' + user.photo + '")'; else target.textContent = initials(user.name);
}
function avatarNode(user, size = '') { const item = node('span', undefined, 'avatar ' + size); setAvatar(item, user); return item; }
// The first administrator is edited only by themselves; full-access accounts only by other full-access accounts.
const manageable = target => !(target.role === 'owner' && target.id !== currentUser.id) && !(target.full && !currentUser.full);

async function loadUsers() {
  const data = await accountRequest('/users');
  usersCache = data.users; return usersCache;
}
async function loadCatalog() {
  moduleCatalog ||= (await accountRequest('/permission-modules')).modules; return moduleCatalog;
}
function skeletons(target) { if (!target.children.length) target.replaceChildren(node('div', undefined, 'skeleton'), node('div', undefined, 'skeleton')); }
function pager(total, page, onChange) {
  const pages = Math.ceil(total / PAGE_SIZE);
  const wrap = node('div', undefined, 'pager'); wrap.hidden = pages <= 1;
  const previous = button('Anterior', '', 'btn-secondary'), next = button('Próxima', '', 'btn-secondary');
  previous.disabled = page <= 1; next.disabled = page >= pages;
  previous.onclick = () => onChange(page - 1); next.onclick = () => onChange(page + 1);
  wrap.append(previous, node('span', 'Página ' + page + ' de ' + pages, 'muted'), next); return wrap;
}
function emptyState(iconName, title, text) {
  const box = node('div', undefined, 'empty'); box.append(art(iconName), node('h3', title), node('p', text)); return box;
}

/* ---------- Selection bar ---------- */
function syncBulkBar() {
  const view = selectionKind === 'users' ? 'users' : 'permissions';
  const visible = selection.size > 0 && !$(view).hidden;
  $('bulk-bar').hidden = !visible;
  if (!visible) return;
  $('bulk-count').textContent = selection.size + (selection.size === 1 ? ' selecionado' : ' selecionados');
  $('bulk-action-label').textContent = selectionKind === 'users' ? 'Excluir selecionados' : 'Remover permissões';
}
function clearSelection() { selection = new Set(); selectionKind = ''; $('bulk-bar').hidden = true; }
function selectBox(kind, id) {
  const input = node('input'); input.type = 'checkbox'; input.setAttribute('aria-label', 'Selecionar');
  input.checked = selectionKind === kind && selection.has(id);
  input.onclick = event => event.stopPropagation();
  input.onchange = () => {
    if (selectionKind !== kind) { selection = new Set(); selectionKind = kind; }
    input.checked ? selection.add(id) : selection.delete(id);
    syncBulkBar();
  };
  return input;
}

/* ---------- Users list ---------- */
const searchable = (list, query) => list.filter(user => !query || plain(user.name + ' ' + user.email).includes(plain(query)));
async function showUsers() {
  $('new-user').hidden = !can('users', 'criar');
  skeletons($('users-list')); $('users-error').textContent = '';
  try { await loadUsers(); renderUsers(); } catch (error) { $('users-list').replaceChildren(); $('users-error').textContent = error.message; }
  syncBulkBar();
}
function renderUsers() {
  const list = $('users-list'), query = $('users-search').value.trim();
  const found = searchable(usersCache, query);
  const pageCount = Math.max(1, Math.ceil(found.length / PAGE_SIZE)); usersPage = Math.min(usersPage, pageCount);
  const rows = found.slice((usersPage - 1) * PAGE_SIZE, usersPage * PAGE_SIZE);
  $('users-summary').textContent = usersCache.length + (usersCache.length === 1 ? ' usuário' : ' usuários') + ' neste painel.';
  list.replaceChildren();
  if (!rows.length) { list.append(emptyState(query ? 'sem-resultados' : 'equipe', query ? 'Nenhum usuário encontrado' : 'Nenhum usuário', query ? 'Mude a busca.' : 'Cadastre a primeira pessoa da equipe.')); return; }
  for (const user of rows) {
    const editable = can('users', 'editar') && manageable(user);
    const row = node('article', undefined, 'row row-select' + (user.active ? '' : ' is-inactive') + (editable ? ' row-link' : ''));
    const removable = can('users', 'excluir') && manageable(user) && user.role !== 'owner' && user.id !== currentUser.id;
    const check = removable ? selectBox('users', user.id) : node('span');
    const main = node('div', undefined, 'row-main'); const title = node('h3', user.name);
    if (user.id === currentUser.id) title.append(' ', node('span', 'Você', 'badge badge-plain'));
    main.append(title, node('p', user.email));
    const created = node('span', new Date(user.createdAt).toLocaleDateString('pt-BR'), 'muted cell-date');
    const status = node('span', user.active ? roleText(user) : 'Desativada', 'badge badge-plain' + (user.active ? '' : ' badge-off'));
    const actions = node('div', undefined, 'row-actions');
    if (editable) { const edit = iconButton('Editar ' + user.name, 'pencil'); edit.onclick = event => { event.stopPropagation(); openUserEditor(user.id); }; actions.append(edit); }
    row.append(check, avatarNode(user), main, created, status, actions);
    if (editable) row.onclick = () => openUserEditor(user.id);
    list.append(row);
  }
  list.append(pager(found.length, usersPage, page => { usersPage = page; renderUsers(); }));
}
$('users-search').oninput = () => { usersPage = 1; renderUsers(); };
$('new-user').onclick = () => openUserEditor(null);

/* ---------- User editor ---------- */
// Photos are resized in the browser so they stay small enough to store with the account.
function resizePhoto(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file); const image = new Image();
    image.onload = () => {
      const side = Math.min(image.width, image.height), size = 192;
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
      canvas.getContext('2d').drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(url);
      for (const quality of [0.85, 0.7, 0.55]) { const result = canvas.toDataURL('image/jpeg', quality); if (result.length <= 55000) return resolve(result); }
      reject(Error('A foto ficou grande demais. Use outra imagem.'));
    };
    image.onerror = () => { URL.revokeObjectURL(url); reject(Error('Não foi possível ler esta imagem.')); };
    image.src = url;
  });
}
function renderPhoto() {
  const preview = $('user-photo-preview'); setAvatar(preview, {name: $('user-name').value || '?', photo: userPhoto});
  $('user-photo-remove').hidden = !userPhoto;
}
$('user-photo-pick').onclick = () => $('user-photo-input').click();
$('user-photo-remove').onclick = () => { userPhoto = ''; renderPhoto(); };
$('user-name').addEventListener('input', () => { if (!userPhoto) renderPhoto(); });
$('user-photo-input').onchange = async event => {
  const file = event.target.files[0]; event.target.value = '';
  if (!file) return;
  try { userPhoto = await resizePhoto(file); renderPhoto(); } catch (error) { notify(error.message, true); }
};
async function openUserEditor(id, push = true) {
  try {
    if (!usersCache.length || (id && !usersCache.some(user => user.id === id))) await loadUsers();
  } catch (error) { notify(error.message, true); showView('users', false); return; }
  const user = id ? usersCache.find(item => item.id === id) : null;
  if (id && (!user || !can('users', 'editar') || !manageable(user)) || !id && !can('users', 'criar')) { showView('users', false); return; }
  editingUserId = id; userPhoto = user?.photo || '';
  $('user-form').reset(); $('user-error').textContent = '';
  $('user-title').textContent = id ? 'Editar usuário' : 'Novo usuário';
  $('user-name').value = user?.name || ''; $('user-email').value = user?.email || '';
  $('user-password-fields').hidden = !!id; $('user-account-card').hidden = !id;
  for (const field of ['user-password', 'user-password-confirm']) $(field).required = !id;
  $('user-delete').hidden = !id || !can('users', 'excluir') || user.role === 'owner' || user.id === currentUser.id;
  $('user-save-label').textContent = id ? 'Salvar alterações' : 'Salvar usuário';
  if (user) {
    $('user-account-state').textContent = user.active ? 'Conta ativa' : 'Conta desativada';
    const self = user.id === currentUser.id || user.role === 'owner';
    $('user-reset-password').hidden = self; $('user-toggle-active').hidden = self;
    $('user-toggle-active').querySelector('span').textContent = user.active ? 'Desativar conta' : 'Reativar conta';
    $('user-permissions-link').hidden = !can('permissions', 'ver') || self;
  }
  renderPhoto(); editingPermissionId = null;
  showView('user', push); window.scrollTo({top: 0}); $('user-name').focus();
}
function readUserForm() {
  const name = $('user-name').value.trim(), email = $('user-email').value.trim();
  if (!name) throw Error('Informe o nome completo.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw Error('Informe um e-mail válido.');
  const body = {name, email, photo: userPhoto};
  if (!editingUserId) {
    const password = $('user-password').value;
    if (password.length < 12 || password.length > 128) throw Error('Use uma senha entre 12 e 128 caracteres.');
    if (password !== $('user-password-confirm').value) throw Error('As senhas não coincidem.');
    body.password = password;
  }
  return body;
}
$('user-form').onsubmit = event => {
  event.preventDefault();
  busy($('user-save'), async () => {
    const body = readUserForm(), id = editingUserId;
    if (id) {
      const data = await accountRequest('/users/' + encodeURIComponent(id), 'PATCH', body);
      if (id === currentUser.id) await refreshAccount(data.user);
      await loadUsers(); notify('Usuário atualizado.'); showView('users');
    } else {
      const data = await accountRequest('/users', 'POST', body);
      await loadUsers();
      if (can('permissions', 'editar')) { notify('Usuário cadastrado. Agora defina o que ele pode acessar.'); openPermissionEditor(data.user.id); }
      else { notify('Usuário cadastrado. Peça a quem administra as permissões para liberar o acesso dele.'); showView('users'); }
    }
  }, $('user-error'));
};
$('user-back').onclick = () => showView('users');
$('user-delete').onclick = async () => {
  const user = usersCache.find(item => item.id === editingUserId); if (!user) return;
  if (!await confirmAction({title: 'Excluir usuário?', text: user.name + ' perde o acesso ao painel e a conta é apagada. Isso não pode ser desfeito.', confirm: 'Excluir usuário'})) return;
  busy($('user-delete'), async () => { await accountRequest('/users/' + encodeURIComponent(user.id), 'DELETE'); await loadUsers(); notify('Usuário excluído.'); showView('users'); });
};
$('user-permissions-link').onclick = () => openPermissionEditor(editingUserId);
$('user-reset-password').onclick = () => {
  resetUser = usersCache.find(item => item.id === editingUserId); if (!resetUser) return;
  $('reset-password-name').textContent = resetUser.name + ' · ' + resetUser.email; $('reset-password-form').reset(); $('reset-password-error').textContent = ''; $('reset-password-dialog').showModal();
};
$('user-toggle-active').onclick = async () => {
  const user = usersCache.find(item => item.id === editingUserId); if (!user) return;
  if (!await confirmAction({title: (user.active ? 'Desativar' : 'Reativar') + ' conta?', text: user.active ? user.name + ' perde o acesso ao painel e as sessões abertas são encerradas.' : user.name + ' volta a acessar o painel com a senha atual.', confirm: user.active ? 'Desativar conta' : 'Reativar conta', danger: user.active})) return;
  busy($('user-toggle-active'), async () => { await accountRequest('/users/' + encodeURIComponent(user.id), 'PATCH', {active: !user.active}); await loadUsers(); notify(user.active ? 'Conta desativada.' : 'Conta reativada.'); showView('users'); });
};
$('reset-password-form').onsubmit = event => {
  event.preventDefault(); $('reset-password-error').textContent = '';
  busy(event.submitter, async () => { await accountRequest('/users/' + encodeURIComponent(resetUser.id) + '/password', 'POST', {password: $('reset-password-value').value}); $('reset-password-dialog').close(); notify('Senha redefinida. As sessões anteriores foram encerradas.'); }, $('reset-password-error'));
};
$('reset-password-dialog').addEventListener('close', () => { $('reset-password-value').value = ''; resetUser = null; });

/* ---------- Permissions list ---------- */
function countPermissions(user) {
  if (user.full) return 'Total';
  const total = Object.values(user.permissions || {}).reduce((sum, actions) => sum + actions.length, 0);
  return total ? total + (total === 1 ? ' permissão' : ' permissões') : 'Sem acesso';
}
async function showPermissions() {
  skeletons($('permissions-list')); $('permissions-error').textContent = '';
  try { await Promise.all([loadUsers(), loadCatalog()]); renderPermissions(); } catch (error) { $('permissions-list').replaceChildren(); $('permissions-error').textContent = error.message; }
  syncBulkBar();
}
const lockedReason = target => {
  if (target.role === 'owner' || target.id === currentUser.id) return 'Esta conta não pode ter as permissões alteradas aqui.';
  if (target.full && !currentUser.full) return 'Somente quem tem permissão total altera esta conta.';
  if (!can('permissions', 'editar')) return 'Você pode ver, mas não alterar permissões.';
  return '';
};
function renderPermissions() {
  const list = $('permissions-list'), query = $('permissions-search').value.trim();
  const found = searchable(usersCache, query);
  const pageCount = Math.max(1, Math.ceil(found.length / PAGE_SIZE)); permissionsPage = Math.min(permissionsPage, pageCount);
  const rows = found.slice((permissionsPage - 1) * PAGE_SIZE, permissionsPage * PAGE_SIZE);
  list.replaceChildren();
  if (!rows.length) { list.append(emptyState('sem-resultados', 'Nenhum usuário encontrado', 'Mude a busca.')); return; }
  for (const user of rows) {
    const open = !lockedReason(user);
    const row = node('article', undefined, 'row row-select row-link');
    const clearable = open && !user.full && Object.keys(user.permissions || {}).length > 0;
    const main = node('div', undefined, 'row-main'); main.append(node('h3', user.name), node('p', user.email));
    const count = node('span', countPermissions(user), 'badge badge-plain' + (user.full ? ' badge-ok' : ''));
    const actions = node('div', undefined, 'row-actions');
    const edit = iconButton((open ? 'Configurar permissões de ' : 'Ver permissões de ') + user.name, open ? 'pencil' : 'eye'); edit.onclick = event => { event.stopPropagation(); openPermissionEditor(user.id); };
    actions.append(edit);
    row.append(clearable ? selectBox('permissions', user.id) : node('span'), avatarNode(user), main, count, actions);
    row.onclick = () => openPermissionEditor(user.id);
    list.append(row);
  }
  list.append(pager(found.length, permissionsPage, page => { permissionsPage = page; renderPermissions(); }));
}
$('permissions-search').oninput = () => { permissionsPage = 1; renderPermissions(); };

/* ---------- Permission editor ---------- */
const moduleActions = module => module.actions.map(([action]) => action);
function presetFor(module, preset) {
  const all = moduleActions(module);
  if (preset === 'none') return new Set();
  if (preset === 'read') return new Set(['ver']);
  return new Set(preset === 'operator' ? all.filter(action => !SENSITIVE_ACTIONS.includes(action)) : all);
}
// A limited editor can only hand out access they hold themselves.
const grantable = (module, action) => currentUser.full || can(module.key, action);
function statusOf(module) {
  const chosen = draft[module.key];
  if (!chosen?.has('ver')) return ['Sem acesso', 'is-none'];
  const all = moduleActions(module);
  if (all.every(action => chosen.has(action))) return ['Acesso completo', 'is-full'];
  if (chosen.size === 1) return ['Somente leitura', 'is-read'];
  return ['Acesso parcial', 'is-partial'];
}
async function openPermissionEditor(id, push = true) {
  try {
    await loadCatalog();
    if (!usersCache.some(user => user.id === id)) await loadUsers();
  } catch (error) { notify(error.message, true); showView('permissions', false); return; }
  const target = usersCache.find(user => user.id === id);
  if (!target || !can('permissions', 'ver')) { showView('permissions', false); return; }
  editingPermissionId = id; draftTarget = target; draftFull = target.full; draftCategory = '';
  draft = Object.fromEntries(moduleCatalog.map(module => [module.key, new Set(target.permissions?.[module.key] || [])]));
  $('permission-error').textContent = '';
  $('permission-who').textContent = target.name;
  setAvatar($('permission-avatar'), target); $('permission-name').textContent = target.name; $('permission-email').textContent = target.email;
  renderPermissionEditor();
  showView('permission', push); window.scrollTo({top: 0});
}
function renderPermissionEditor() {
  const target = draftTarget, reason = lockedReason(target);
  $('permission-save').hidden = !!reason; $('permission-lock').hidden = !reason; $('permission-lock').textContent = reason;
  const body = $('permission-body'); body.replaceChildren();
  const head = node('div', undefined, 'perm-head'); head.append(node('h2', 'Acessos por módulo'));
  const total = node('label', undefined, 'perm-total'); const input = node('input'); input.type = 'checkbox'; input.className = 'toggle'; input.checked = draftFull;
  input.disabled = !!reason || !currentUser.full;
  input.onchange = () => { draftFull = input.checked; renderPermissionEditor(); };
  total.append(node('span', 'Permissão total'), input); head.append(total); body.append(head);
  if (draftFull) {
    const box = node('div', undefined, 'perm-full'); box.append(art('acesso-total'), node('strong', 'Acesso irrestrito'),
      node('p', 'Esta pessoa acessa todas as telas e ações, inclusive as que forem criadas no futuro. Desligue "Permissão total" para escolher módulo a módulo.', 'muted'));
    body.append(box); return;
  }
  const groups = new Map();
  for (const module of moduleCatalog) { if (!groups.has(module.category)) groups.set(module.category, []); groups.get(module.category).push(module); }
  if (!groups.has(draftCategory)) draftCategory = [...groups.keys()][0];
  const layout = node('div', undefined, 'perm-layout');
  const categories = node('div', undefined, 'perm-categories'); categories.setAttribute('role', 'tablist');
  for (const [name, modules] of groups) {
    const active = modules.filter(module => draft[module.key].has('ver')).length;
    const item = node('button', undefined, 'perm-category'); item.type = 'button'; item.setAttribute('role', 'tab'); item.setAttribute('aria-selected', String(name === draftCategory));
    item.append(node('span', name), node('span', active + '/' + modules.length, 'count' + (active ? ' has-active' : '')));
    item.onclick = () => { draftCategory = name; renderPermissionEditor(); }; categories.append(item);
  }
  const panel = node('div', undefined, 'perm-modules'); const modules = groups.get(draftCategory);
  const bar = node('div', undefined, 'perm-presets'); bar.append(node('span', 'Aplicar a todos de ' + draftCategory, 'muted'));
  const buttons = node('div', undefined, 'row-actions');
  for (const [preset, label] of PRESETS) {
    const item = button(label, '', 'btn-secondary'); item.disabled = !!reason;
    item.onclick = () => { for (const module of modules) draft[module.key] = new Set([...presetFor(module, preset)].filter(action => grantable(module, action) || draft[module.key].has(action))); renderPermissionEditor(); };
    buttons.append(item);
  }
  bar.append(buttons); panel.append(bar);
  const list = node('div', undefined, 'perm-list');
  for (const module of modules) {
    const [statusLabel, statusClass] = statusOf(module);
    const row = node('div', undefined, 'perm-row');
    const info = node('div', undefined, 'perm-info'); info.append(node('strong', module.label), node('span', statusLabel, 'perm-status ' + statusClass));
    const chips = node('div', undefined, 'perm-chips');
    for (const [action, label] of module.actions) {
      const chip = node('button', label, 'chip'); chip.type = 'button';
      const on = draft[module.key].has(action); chip.setAttribute('aria-pressed', String(on));
      chip.disabled = !!reason || (!on && !grantable(module, action));
      chip.onclick = () => {
        const chosen = draft[module.key];
        if (action === 'ver' && on) chosen.clear(); else { on ? chosen.delete(action) : chosen.add(action); chosen.add('ver'); }
        renderPermissionEditor();
      };
      chips.append(chip);
    }
    const all = node('button', statusClass === 'is-full' ? 'Limpar' : 'Tudo', 'link-quiet'); all.type = 'button'; all.disabled = !!reason;
    all.onclick = () => { draft[module.key] = statusClass === 'is-full' ? new Set() : new Set(moduleActions(module).filter(action => grantable(module, action) || draft[module.key].has(action))); renderPermissionEditor(); };
    row.append(info, chips, all); list.append(row);
  }
  panel.append(list); layout.append(categories, panel); body.append(layout);
}
$('permission-back').onclick = () => showView('permissions');
$('permission-save').onclick = () => busy($('permission-save'), async () => {
  const permissions = Object.fromEntries(Object.entries(draft).filter(([, chosen]) => chosen.has('ver')).map(([key, chosen]) => [key, [...chosen]]));
  await accountRequest('/users/' + encodeURIComponent(editingPermissionId) + '/permissions', 'PUT', {full: draftFull, permissions});
  await loadUsers(); notify('Permissões salvas. Valem na próxima ação da pessoa, sem precisar sair.'); showView('permissions');
}, $('permission-error'));

/* ---------- Bulk actions ---------- */
$('bulk-cancel').onclick = () => { clearSelection(); renderUsers(); renderPermissions(); };
$('bulk-action').onclick = async () => {
  const ids = [...selection], kind = selectionKind;
  const people = ids.map(id => usersCache.find(user => user.id === id)).filter(Boolean);
  const text = kind === 'users'
    ? 'Excluir ' + people.length + (people.length === 1 ? ' usuário' : ' usuários') + '? As contas são apagadas e isso não pode ser desfeito.'
    : 'Remover todas as permissões de ' + people.length + (people.length === 1 ? ' usuário' : ' usuários') + '? Eles continuam podendo entrar, mas ficam sem acesso a qualquer tela.';
  if (!await confirmAction({title: kind === 'users' ? 'Excluir usuários?' : 'Remover permissões?', text, confirm: kind === 'users' ? 'Excluir usuários' : 'Remover permissões'})) return;
  busy($('bulk-action'), async () => {
    let failed = 0;
    for (const user of people) {
      try {
        if (kind === 'users') await accountRequest('/users/' + encodeURIComponent(user.id), 'DELETE');
        else await accountRequest('/users/' + encodeURIComponent(user.id) + '/permissions', 'PUT', {full: false, permissions: {}});
      } catch { failed++; }
    }
    clearSelection(); await loadUsers(); renderUsers(); renderPermissions();
    notify(failed ? failed + ' de ' + people.length + ' não puderam ser alterados.' : 'Pronto.', !!failed);
  });
};
