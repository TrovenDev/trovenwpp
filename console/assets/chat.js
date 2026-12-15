/* Conversations of one instance. Helpers ($, node, icon, button, request, can…) live in app.js.
   Everything that arrives from WhatsApp is written with textContent / DOM nodes, never as HTML. */
'use strict';

window.Chat = (() => {
  const EMOJI_CDN = 'https://cdn.jsdelivr.net/npm/emoji-datasource-apple@15.0.1/img/apple/64/';
  const EMOJI_DATA = 'https://cdn.jsdelivr.net/npm/emojibase-data@15.3.2/pt/compact.json';
  const EMOJI_RE = /\p{Regional_Indicator}{2}|[#*0-9]️?⃣|\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})*(?:‍\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})*)*/gu;
  const EMOJI_GROUPS = [['recent', '🕘', 'Recentes', []], ['people', '😀', 'Carinhas e pessoas', [0, 1]], ['nature', '🐻', 'Animais e natureza', [3]], ['food', '🍔', 'Comidas e bebidas', [4]], ['activity', '⚽', 'Atividades', [6]], ['travel', '🚗', 'Viagens e lugares', [5]], ['objects', '💡', 'Objetos', [7]], ['symbols', '❤️', 'Símbolos', [8]], ['flags', '🏁', 'Bandeiras', [9]]];
  const SKIN_TONES = ['👋', '👋🏻', '👋🏼', '👋🏽', '👋🏾', '👋🏿'];
  const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
  const FILTERS = [['all', 'Todas'], ['unread', 'Não lidas'], ['groups', 'Grupos'], ['archived', 'Arquivadas']];
  const STATUS_RANK = {PENDING: 1, SERVER_ACK: 2, DELIVERY_ACK: 3, READ: 4, PLAYED: 5};
  const MAX_FILE = 16 * 1024 * 1024;
  const PAGE = 50;
  const POLL = 4000;

  let state = null, ui = null, emojiData = null, pickerUse = null;

  /* ---------- Text: emoji, WhatsApp formatting and links ---------- */
  const emojiCode = (emoji, bare) => [...emoji].map(c => c.codePointAt(0).toString(16).padStart(4, '0')).filter(h => !(bare && h === 'fe0f')).join('-');
  const EMOJI_SRC = new Map(); // emoji -> the address that worked (null: show it as text)
  function emojiImage(emoji, lazy) {
    const image = document.createElement('img');
    image.className = 'emoji'; image.alt = emoji; image.draggable = false;
    // Decoded in the same frame, so a rebuilt bubble or list row never shows a blank emoji.
    image.decoding = 'sync';
    if (lazy && !EMOJI_SRC.has(emoji)) image.loading = 'lazy';
    if (EMOJI_SRC.get(emoji) === null) return document.createTextNode(emoji);
    let attempt = 0;
    image.onerror = () => { if (attempt++ === 0) image.src = EMOJI_CDN + emojiCode(emoji, true) + '.png'; else { EMOJI_SRC.set(emoji, null); image.replaceWith(document.createTextNode(emoji)); } };
    image.onload = () => EMOJI_SRC.set(emoji, image.src);
    image.src = EMOJI_SRC.get(emoji) || EMOJI_CDN + emojiCode(emoji) + '.png';
    return image;
  }
  function withEmoji(parent, text) {
    let last = 0;
    for (const match of String(text).matchAll(EMOJI_RE)) {
      if (match.index > last) parent.append(text.slice(last, match.index));
      parent.append(emojiImage(match[0])); last = match.index + match[0].length;
    }
    if (last < text.length) parent.append(String(text).slice(last));
    return parent;
  }
  // Links open in a new tab; "@5511…" (or a hidden @lid id) shows the person's name instead of the number.
  function withLinks(parent, text) {
    let last = 0;
    for (const match of text.matchAll(/https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]|@(\d{6,20})(?!\d)/g)) {
      if (match.index > last) withEmoji(parent, text.slice(last, match.index));
      if (match[1]) parent.append(withEmoji(node('span', undefined, 'wa-mention'), '@' + nameOf(match[1])));
      else { const link = node('a', match[0]); link.href = match[0]; link.target = '_blank'; link.rel = 'noopener noreferrer'; parent.append(link); }
      last = match.index + match[0].length;
    }
    if (last < text.length) withEmoji(parent, text.slice(last));
    return parent;
  }
  const MARKS = [[/```([\s\S]+?)```/y, 'code'], [/`([^`\n]+)`/y, 'code'], [/\*(?=\S)([^*\n]*?\S)\*/y, 'strong'], [/_(?=\S)([^_\n]*?\S)_/y, 'em'], [/~(?=\S)([^~\n]*?\S)~/y, 's']];
  function richText(parent, text) {
    let buffer = '';
    const flush = () => { if (buffer) { withLinks(parent, buffer); buffer = ''; } };
    for (let i = 0; i < text.length;) {
      let matched = false;
      if ('*_~`'.includes(text[i]) && (i === 0 || /[\s(]/.test(text[i - 1]))) {
        for (const [pattern, tag] of MARKS) {
          pattern.lastIndex = i;
          const match = pattern.exec(text);
          if (!match) continue;
          flush();
          const element = node(tag);
          if (tag === 'code') element.textContent = match[1]; else richText(element, match[1]);
          parent.append(element); i += match[0].length; matched = true; break;
        }
      }
      if (!matched) buffer += text[i++];
    }
    flush(); return parent;
  }

  /* ---------- Reading what the API returns ---------- */
  function unwrap(message) {
    let inner = message || {};
    for (let depth = 0; depth < 4; depth++) {
      const wrapper = inner.ephemeralMessage || inner.viewOnceMessage || inner.viewOnceMessageV2 || inner.viewOnceMessageV2Extension || inner.editedMessage || inner.deviceSentMessage || inner.groupMentionedMessage || inner.associatedChildMessage || inner.botInvokeMessage || inner.questionMessage || inner.statusAddYours || (inner.documentWithCaptionMessage?.message && inner.documentWithCaptionMessage);
      if (!wrapper?.message) break;
      inner = wrapper.message;
    }
    return inner;
  }
  const FLOW_NAMES = {payment_info: 'Pagar com Pix', review_and_pay: 'Revisar e pagar', review_order: 'Revisar pedido', send_location: 'Enviar localização', open_webview: 'Abrir'};
  // Buttons, lists and templates: the text parts, the buttons and (for lists) the rows.
  function cardOf(m) {
    const card = {title: '', body: '', footer: '', buttons: [], list: null};
    if (m.buttonsMessage) {
      const b = m.buttonsMessage;
      Object.assign(card, {title: b.text || '', body: b.contentText || '', footer: b.footerText || ''});
      card.buttons = (b.buttons || []).map(item => ({label: item.buttonText?.displayText || '', kind: 'reply'}));
    } else if (m.listMessage) {
      const l = m.listMessage;
      Object.assign(card, {title: l.title || '', body: l.description || '', footer: l.footerText || ''});
      card.list = {label: l.buttonText || 'Ver opções', sections: (l.sections || []).map(section => ({title: section.title || '', rows: (section.rows || []).map(row => ({title: row.title || '', description: row.description || ''}))}))};
    } else if (m.templateMessage?.hydratedTemplate) {
      const t = m.templateMessage.hydratedTemplate;
      Object.assign(card, {title: t.hydratedTitleText || '', body: t.hydratedContentText || '', footer: t.hydratedFooterText || ''});
      card.buttons = (t.hydratedButtons || []).map(item => item.urlButton ? {label: item.urlButton.displayText, kind: 'link'} : item.callButton ? {label: item.callButton.displayText, kind: 'call'} : {label: item.quickReplyButton?.displayText || '', kind: 'reply'});
    } else if (m.interactiveMessage) {
      const i = m.interactiveMessage;
      Object.assign(card, {title: i.header?.title || '', body: i.body?.text || '', footer: i.footer?.text || ''});
      card.buttons = (i.nativeFlowMessage?.buttons || []).map(item => {
        let params = {}; try { params = JSON.parse(item.buttonParamsJson || '{}'); } catch { /* label stays empty */ }
        const kind = /url/.test(item.name) ? 'link' : /call/.test(item.name) ? 'call' : /copy/.test(item.name) ? 'copy' : 'reply';
        const named = FLOW_NAMES[item.name] || (item.name ? item.name.replace(/^cta_/, '').replace(/_/g, ' ') : '');
        return {label: params.display_text || params.title || named.charAt(0).toUpperCase() + named.slice(1), kind};
      });
      if (!card.buttons.length && i.nativeFlowMessage) card.note = 'Botões disponíveis só no celular';
    }
    card.buttons = card.buttons.filter(item => item.label);
    return card;
  }
  // Normalises any stored message into {type, text, …}.
  function read(record) {
    const m = unwrap(record.message);
    const info = record.contextInfo || Object.values(m).find(value => value?.contextInfo)?.contextInfo || null;
    const result = (type, extra) => ({type, info, ...extra});
    if (typeof m.conversation === 'string') return result('text', {text: m.conversation});
    if (m.extendedTextMessage) return result('text', {text: m.extendedTextMessage.text || ''});
    if (m.imageMessage) return result('image', {text: m.imageMessage.caption || ''});
    if (m.videoMessage || m.ptvMessage) return result('video', {text: m.videoMessage?.caption || ''});
    if (m.audioMessage) return result('audio', {seconds: m.audioMessage.seconds || 0, text: ''});
    const document = m.documentMessage || m.documentWithCaptionMessage;
    if (document) return result('document', {name: document.fileName || document.title || document.name || 'Documento', text: document.caption || ''});
    if (m.stickerMessage) return result('sticker', {text: ''});
    const place = m.locationMessage || m.liveLocationMessage;
    if (place) return result('location', {latitude: place.degreesLatitude, longitude: place.degreesLongitude, text: place.name || place.address || ''});
    if (m.contactMessage) return result('contact', {contacts: [m.contactMessage], text: m.contactMessage.displayName || 'Contato'});
    if (m.contactsArrayMessage) return result('contact', {contacts: m.contactsArrayMessage.contacts || [], text: m.contactsArrayMessage.displayName || 'Contatos'});
    const poll = m.pollCreationMessage || m.pollCreationMessageV2 || m.pollCreationMessageV3;
    if (poll) return result('poll', {text: poll.name || 'Enquete', options: (poll.options || []).map(option => option.optionName), multiple: poll.selectableOptionsCount !== undefined && poll.selectableOptionsCount !== 1});
    if (m.pollUpdateMessage) return result('pollVote', {target: m.pollUpdateMessage.pollCreationMessageKey?.id, picked: (m.pollUpdateMessage.vote?.selectedOptions || []).filter(name => typeof name === 'string'), text: ''});
    if (m.reactionMessage) return result('reaction', {target: m.reactionMessage.key?.id, text: m.reactionMessage.text || ''});
    const answer = m.buttonsResponseMessage?.selectedDisplayText || m.listResponseMessage?.title || m.templateButtonReplyMessage?.selectedDisplayText || m.interactiveResponseMessage?.body?.text;
    if (answer) return result('text', {text: answer});
    const interactive = m.interactiveMessage || m.buttonsMessage || m.listMessage || m.templateMessage?.hydratedTemplate;
    if (interactive) {
      const card = cardOf(m);
      return result('text', {text: card.body || card.title || card.list?.label || 'Mensagem com botões', card});
    }
    if (m.lottieStickerMessage) return result('sticker', {text: ''});
    // Everything else WhatsApp can send: a short line that says what it is, instead of "not supported".
    const note = notice(m);
    if (note) return result('notice', {text: note});
    if (Object.keys(m).every(key => TECHNICAL.has(key))) return result('hidden', {text: ''});
    const kind = Object.keys(m).find(key => !TECHNICAL.has(key)) || record.messageType || 'desconhecido';
    return result('unknown', {text: '', kind});
  }
  // Messages that only carry protocol data for the apps, never something to read.
  const TECHNICAL = new Set(['messageContextInfo', 'protocolMessage', 'senderKeyDistributionMessage', 'fastRatchetKeySenderKeyDistributionMessage', 'encReactionMessage', 'peerDataOperationRequestMessage', 'peerDataOperationRequestResponseMessage', 'appStateSyncKeyShare', 'appStateSyncKeyRequest', 'appStateFatalExceptionNotification', 'initialSecurityNotificationSettingSync', 'historySyncNotification', 'encEventUpdateMessage', 'secretEncryptedMessage', 'albumMessage', 'placeholderMessage', 'limitSharingMessage', 'requestWelcomeMessageMetadata', 'botFeedbackMessage', 'bcallMessage', 'messageHistoryBundle', 'messageHistoryNotice']);
  function notice(m) {
    if (m.pinInChatMessage) return m.pinInChatMessage.type === 2 ? 'Desafixou uma mensagem' : 'Fixou uma mensagem';
    if (m.keepInChatMessage) return m.keepInChatMessage.keepType === 2 ? 'Desfez o salvamento de uma mensagem temporária' : 'Salvou uma mensagem temporária';
    if (m.eventMessage) return 'Evento: ' + (m.eventMessage.name || 'sem nome');
    if (m.groupInviteMessage) return 'Convite para o grupo ' + (m.groupInviteMessage.groupName || '');
    if (m.callLogMesssage || m.callLogMessage) return 'Chamada de voz ou vídeo';
    if (m.scheduledCallCreationMessage) return 'Chamada agendada: ' + (m.scheduledCallCreationMessage.title || '');
    if (m.scheduledCallEditMessage) return 'Chamada agendada alterada';
    if (m.orderMessage) return 'Pedido: ' + (m.orderMessage.itemCount || 1) + ' item(ns)' + (m.orderMessage.message ? ' — ' + m.orderMessage.message : '');
    if (m.productMessage) return 'Produto: ' + (m.productMessage.product?.title || 'catálogo');
    if (m.requestPaymentMessage) return 'Pedido de pagamento';
    if (m.sendPaymentMessage) return 'Pagamento enviado';
    if (m.cancelPaymentRequestMessage || m.declinePaymentRequestMessage) return 'Pedido de pagamento cancelado';
    if (m.groupStatusMentionMessage || m.statusMentionMessage) return 'Mencionou o grupo em um status';
    if (m.newsletterAdminInviteMessage) return 'Convite para administrar um canal';
    if (m.requestPhoneNumberMessage) return 'Pediu o número de telefone';
    if (m.stickerPackMessage) return 'Pacote de figurinhas';
    if (m.chat) return 'Conversa compartilhada';
    if (m.highlyStructuredMessage) return m.highlyStructuredMessage.hydratedHsm?.hydratedTemplate?.hydratedContentText || 'Mensagem de modelo';
    return '';
  }
  const SUMMARY = {image: ['image', 'Foto'], video: ['video', 'Vídeo'], audio: ['mic', 'Áudio'], document: ['file-text', 'Documento'], sticker: ['sticker', 'Figurinha'], location: ['map-pin', 'Localização'], contact: ['contact', 'Contato'], poll: ['chart-bar', 'Enquete']};
  function summary(content) {
    if (content.type === 'reaction') return {text: content.text ? 'Reagiu com ' + content.text : 'Removeu a reação'};
    if (content.type === 'text' || content.type === 'notice') return {text: content.text};
    if (content.type === 'pollVote') return {icon: 'chart-bar', text: content.picked.length ? 'Votou em ' + content.picked.join(', ') : 'Votou na enquete'};
    const entry = SUMMARY[content.type];
    if (!entry) return {text: content.type === 'hidden' ? '' : 'Mensagem não suportada'};
    return {icon: entry[0], text: content.text || (content.type === 'document' ? content.name : entry[1])};
  }
  const digitsOf = jid => String(jid).split('@')[0].split(':')[0];
  function formatNumber(jid) {
    if (String(jid).endsWith('@lid')) return 'Número oculto';
    const number = digitsOf(jid);
    const brazil = number.match(/^55(\d{2})(\d{4,5})(\d{4})$/);
    return brazil ? '+55 ' + brazil[1] + ' ' + brazil[2] + '-' + brazil[3] : '+' + number;
  }
  const isGroup = jid => jid.endsWith('@g.us');
  // A message carries both ids of a person: the hidden one (@lid) and the phone.
  function learnPair(first, second) {
    const ids = [first, second].filter(Boolean).map(String);
    const hidden = ids.find(id => id.endsWith('@lid')), phone = ids.find(id => id.endsWith('@s.whatsapp.net'));
    if (hidden && phone) learn([hidden, phone], {phone});
  }
  const usableName = name => !!name && name !== 'Você' && !/^[+\d\s().-]+$/.test(name);
  // Group members are known by phone and by a hidden id (@lid); both point to the same person.
  function learn(ids, data) {
    const known = ids.map(id => state.people.get(digitsOf(id))).find(Boolean) || {};
    const person = {name: known.name || '', phone: known.phone || ''};
    if (usableName(data.name) && (!person.name || data.strong)) person.name = data.name;
    if (data.phone && !person.phone) person.phone = data.phone;
    for (const id of ids) if (id) state.people.set(digitsOf(id), person);
    return person;
  }
  const withNames = text => String(text).replace(/@(\d{6,20})(?!\d)/g, (_, digits) => '@' + nameOf(digits));
  function nameOf(jidOrDigits, fallback = 'Participante') {
    const digits = digitsOf(jidOrDigits), person = state?.people.get(digits);
    if (person?.name) return person.name;
    if (person?.phone) return formatNumber(person.phone);
    if (String(jidOrDigits).endsWith('@s.whatsapp.net') || (!String(jidOrDigits).includes('@') && digits.length <= 13)) return formatNumber(digits + '@s.whatsapp.net');
    return fallback;
  }
  function titleOf(chat) {
    const jid = chat.remoteJid;
    if (isGroup(jid)) return state.groups.get(jid) || chat.chatName || 'Grupo ' + digitsOf(jid).slice(-4);
    const person = state.people.get(digitsOf(jid));
    if (person?.name) return person.name;
    if (person?.phone) return formatNumber(person.phone);
    const name = chat.pushName;
    const own = chat.lastMessage?.key?.fromMe && !chat.isSaved;
    if (!usableName(name) || own) return formatNumber(jid);
    return name;
  }
  const secondsOf = value => Number(value?.low ?? value) || 0;
  const time = seconds => new Date(seconds * 1000).toLocaleTimeString('pt-BR', {hour: '2-digit', minute: '2-digit'});
  function day(seconds, short) {
    const date = new Date(seconds * 1000), today = new Date();
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    if (date.toDateString() === today.toDateString()) return short ? time(seconds) : 'Hoje';
    if (date.toDateString() === yesterday.toDateString()) return 'Ontem';
    return date.toLocaleDateString('pt-BR', short ? {day: '2-digit', month: '2-digit', year: '2-digit'} : {day: '2-digit', month: 'long', year: 'numeric'});
  }
  const statuses = record => (record.MessageUpdate || []).map(item => item.status).concat(record.status || []);
  const isDeleted = record => record.key?.deleted || statuses(record).includes('DELETED');
  const rankOf = record => Math.max(0, ...statuses(record).map(status => STATUS_RANK[status] || 0));
  function ticks(rank) {
    const mark = icon(rank >= 3 ? 'check-check' : rank === 1 ? 'clock' : 'check');
    mark.classList.add('ticks'); if (rank >= 4) mark.classList.add('is-read');
    mark.removeAttribute('aria-hidden'); mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', rank >= 4 ? 'Lida' : rank === 3 ? 'Entregue' : rank === 1 ? 'Enviando' : 'Enviada');
    return mark;
  }

  /* ---------- API ---------- */
  const api = (path, method = 'POST', body = {}, timeout) => request(path + '/' + encodeURIComponent(state.name), method, body, timeout);
  const online = () => instances.find(item => item.name === state?.name)?.state === 'open';
  const maySend = () => can('messages') && online();
  const alive = owner => state === owner;

  async function loadChats() {
    const owner = state;
    const rows = await api('/chat/findChats');
    if (!alive(owner)) return;
    state.chats = (Array.isArray(rows) ? rows : []).filter(chat => chat.remoteJid && chat.remoteJid !== 'status@broadcast' && !chat.remoteJid.endsWith('@newsletter') && !chat.remoteJid.endsWith('@broadcast'));
    for (const chat of state.chats) learnPair(chat.remoteJid, chat.lastMessage?.key?.remoteJidAlt);
    for (const chat of state.chats) if (!chat.profilePicUrl) chat.profilePicUrl = state.pictures.get(chat.remoteJid)?.url || chat.profilePicUrl;
    state.loaded = true; renderList(); renderHead();
    resolvePeople(state.chats.map(chat => chat.remoteJid).filter(jid => !isGroup(jid)));
  }
  // Asks the server who is behind each id. Ids without a name are asked again later: the phone may still send it.
  async function resolvePeople(jids) {
    const owner = state, now = Date.now();
    const wanted = [...new Set(jids.filter(jid => jid && !isGroup(jid) && !(owner.asked.get(jid) > now)))].slice(0, 400);
    if (!wanted.length) return;
    for (const jid of wanted) owner.asked.set(jid, now + 45000);
    try {
      const rows = await request('/chat/resolveContacts/' + encodeURIComponent(owner.name), 'POST', {jids: wanted}, 30000);
      if (!alive(owner)) return;
      let changed = false;
      for (const row of rows || []) {
        if (row.name) owner.asked.set(row.jid, now + 600000);
        if (!row.name && !row.phone) continue;
        const before = JSON.stringify(owner.people.get(digitsOf(row.jid)));
        const person = learn([row.jid, row.phone && row.phone + '@s.whatsapp.net'].filter(Boolean), {name: row.name, phone: row.phone && row.phone + '@s.whatsapp.net', strong: true});
        if (JSON.stringify(person) !== before) changed = true;
      }
      if (changed) { renderList(); renderHead(); if (owner.jid && owner.ready) renderMessages(); }
    } catch { /* The list keeps the numbers. */ }
  }
  async function loadGroups() {
    const owner = state;
    if (!online() || owner.groupsLoaded || !owner.chats.some(chat => isGroup(chat.remoteJid))) return;
    owner.groupsLoaded = true;
    try {
      const rows = await request('/group/fetchAllGroups/' + encodeURIComponent(owner.name) + '?getParticipants=false', 'GET', undefined, 60000);
      if (!alive(owner)) return;
      for (const group of rows || []) if (group.id && group.subject) owner.groups.set(group.id, group.subject);
      renderList(); renderHead();
    } catch { /* Group names are optional; the list keeps the generic label. */ }
  }
  const iso = seconds => new Date(seconds * 1000).toISOString();
  // Without options: the newest page. `before`: older history up to that second. `after`: everything since that second.
  async function loadMessages({before, after, limit = PAGE} = {}) {
    const owner = state, jid = owner.jid;
    const where = {key: {remoteJid: jid, remoteJidAlt: jid}};
    if (before) where.messageTimestamp = {gte: iso(0), lte: iso(before)};
    if (after) where.messageTimestamp = {gte: iso(after), lte: iso(Date.now() / 1000 + 86400)};
    const data = await api('/chat/findMessages', 'POST', {where, page: 1, offset: limit});
    if (!alive(owner) || owner.jid !== jid) return [];
    const fresh = [], records = data?.messages?.records || [];
    for (const record of records) {
      const id = record.key?.id; if (!id) continue;
      if (!owner.messages.has(id)) fresh.push(record);
      owner.messages.set(id, record);
    }
    const more = (data?.messages?.total || 0) > records.length;
    if (before) owner.hasOlder = more && fresh.length > 0;
    else if (after) owner.hasOlder = true;
    else if (owner.hasOlder === undefined) owner.hasOlder = more;
    owner.ready = true;
    return fresh;
  }
  async function loadParticipants() {
    const owner = state, jid = owner.jid;
    if (!isGroup(jid) || !online()) return;
    try {
      const data = await request('/group/participants/' + encodeURIComponent(owner.name) + '?groupJid=' + encodeURIComponent(jid), 'GET', undefined, 30000);
      if (!alive(owner) || owner.jid !== jid) return;
      owner.participants = (data?.participants || []).map(item => {
        const phone = [item.phoneNumber, item.jid, item.id].find(value => String(value || '').endsWith('@s.whatsapp.net')) || '';
        learn([item.id, item.lid, item.phoneNumber, item.jid].filter(Boolean), {name: item.name || item.notify, phone, strong: true});
        return {jid: item.id, phone};
      });
      owner.elements.clear(); renderMessages();
      resolvePeople(owner.participants.map(item => item.jid));
    } catch { /* Without the member list, names come from the messages themselves. */ }
  }
  const search = body => api('/chat/searchMessages', 'POST', body, 30000).then(rows => Array.isArray(rows) ? rows : []);
  const ordered = () => [...state.messages.values()].sort((a, b) => secondsOf(a.messageTimestamp) - secondsOf(b.messageTimestamp));
  async function markRead(records) {
    if (!records.length || !online() || document.hidden) return;
    const keys = records.map(record => ({id: record.key.id, fromMe: false, remoteJid: record.key.remoteJid}));
    try { await api('/chat/markMessageAsRead', 'POST', {readMessages: keys}); } catch { /* A later poll tries again. */ }
  }
  // Confirms what just arrived in the open conversation plus whatever is still counted as unread.
  function markSeen(fresh = []) {
    const unread = Math.min(Math.max(currentChat()?.unreadCount || 0, 0), 50);
    const incoming = ordered().filter(record => !record.key.fromMe);
    return markRead([...new Set([...(unread ? incoming.slice(-unread) : []), ...fresh.filter(record => !record.key.fromMe)])]);
  }

  async function poll() {
    const owner = state;
    if (!owner) return;
    clearTimeout(owner.timer);
    if ($('instance').hidden || detailTab !== 'chat') return;
    if (!document.hidden) {
      try {
        await loadChats();
        if (alive(owner) && owner.jid) {
          const fresh = await loadMessages();
          if (alive(owner)) { renderMessages(); markSeen(fresh); }
        }
        if (alive(owner)) { loadGroups(); ui.error.hidden = true; renderComposerState(); }
      } catch (error) {
        if (alive(owner)) { ui.error.textContent = error.message; ui.error.hidden = false; }
      }
    }
    if (alive(owner)) { clearTimeout(owner.timer); owner.timer = setTimeout(poll, POLL); }
  }

  /* ---------- Skeleton ---------- */
  function iconAction(label, iconName, handler) {
    const item = node('button', undefined, 'chat-icon'); item.type = 'button'; item.title = label; item.setAttribute('aria-label', label);
    item.append(icon(iconName)); item.onclick = handler; return item;
  }
  const SEEN_PICTURES = new Set();
  function avatar(jid, title, picture, reuse) {
    const key = jid + '|' + title + '|' + picture;
    if (reuse && state.avatars.has(key)) return state.avatars.get(key);
    const box = node('span', undefined, 'chat-avatar');
    if (isGroup(jid)) box.append(icon('users')); else box.textContent = /^[+\d]/.test(title) ? title.slice(-2) : initials(title);
    if (picture && /^https:\/\//.test(picture)) {
      const image = node('img'); image.alt = ''; image.referrerPolicy = 'no-referrer';
      // The list is rebuilt often: a picture seen before appears at once, a new one fades in over the initials.
      if (!SEEN_PICTURES.has(picture)) { image.loading = 'lazy'; image.style.opacity = '0'; image.style.transition = 'opacity .2s'; }
      image.onload = () => { SEEN_PICTURES.add(picture); image.style.opacity = ''; };
      image.onerror = () => image.remove(); image.src = picture; box.append(image);
    }
    if (reuse) state.avatars.set(key, box);
    return box;
  }
  function build() {
    const root = document.querySelector('[data-panel="chat"]');
    const app = node('div', undefined, 'wa');

    const side = node('aside', undefined, 'wa-side'); side.setAttribute('aria-label', 'Conversas');
    const top = node('div', undefined, 'wa-side-top');
    const searchWrap = node('label', undefined, 'wa-search'); searchWrap.append(icon('search'));
    const search = node('input'); search.type = 'search'; search.placeholder = 'Pesquisar conversa'; search.setAttribute('aria-label', 'Pesquisar conversa');
    search.oninput = () => { state.query = search.value; state.limit = 100; renderList(); searchEverywhere(); };
    searchWrap.append(search);
    const create = iconAction('Nova conversa', 'plus', openNew); create.hidden = !can('messages');
    top.append(searchWrap, create);
    const filters = node('div', undefined, 'wa-filters');
    for (const [key, label] of FILTERS) {
      const item = node('button', label); item.type = 'button'; item.dataset.filter = key;
      item.onclick = () => { state.filter = key; state.limit = 100; renderList(); };
      filters.append(item);
    }
    const list = node('ul', undefined, 'wa-list');
    const error = node('p', undefined, 'wa-error'); error.setAttribute('role', 'alert'); error.hidden = true;
    side.append(top, filters, error, list);

    const main = node('section', undefined, 'wa-main'); main.setAttribute('aria-label', 'Mensagens');
    const blank = node('div', undefined, 'wa-blank');
    blank.append(art('sem-resultados'), node('h3', 'Escolha uma conversa'), node('p', 'As mensagens desta instância aparecem aqui.'));
    const view = node('div', undefined, 'wa-view'); view.hidden = true;
    const head = node('header', undefined, 'wa-head');
    const scroll = node('div', undefined, 'wa-scroll');
    const older = button('Carregar mensagens anteriores', 'refresh-cw'); older.classList.add('wa-older');
    older.onclick = () => busy(older, async () => {
      const before = scroll.scrollHeight - scroll.scrollTop;
      await loadMessages({before: secondsOf(ordered()[0]?.messageTimestamp) || Date.now() / 1000}); renderMessages(); scroll.scrollTop = scroll.scrollHeight - before;
    });
    const messages = node('div', undefined, 'wa-messages');
    scroll.append(older, messages);
    const jump = iconAction('Ir para a última mensagem', 'chevron-down', () => scroll.scrollTo({top: scroll.scrollHeight, behavior: 'smooth'}));
    jump.className = 'wa-jump'; jump.hidden = true;
    scroll.onscroll = () => { jump.hidden = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 200; };

    const composer = buildComposer();
    view.append(head, scroll, jump, composer);
    main.append(blank, view); ui = Object.assign(ui || {}, {main});
    app.append(side, main);
    root.replaceChildren(app);

    for (const type of ['dragover', 'drop']) view.addEventListener(type, event => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      if (type === 'drop') attach(event.dataTransfer.files[0]);
    });
    ui = Object.assign(ui || {}, {root, app, search, filters, list, error, blank, view, head, scroll, older, messages, jump, create});
  }

  /* ---------- Chat list ---------- */
  function visibleChats() {
    const query = state.query.trim().toLocaleLowerCase('pt-BR');
    return state.chats.filter(chat => {
      if (state.filter === 'archived') { if (!chat.archived) return false; }
      else if (chat.archived) return false;
      if (state.filter === 'unread' && !chat.unreadCount) return false;
      if (state.filter === 'groups' && !isGroup(chat.remoteJid)) return false;
      return !query || titleOf(chat).toLocaleLowerCase('pt-BR').includes(query) || (query.replace(/\D/g, '') && digitsOf(chat.remoteJid).includes(query.replace(/\D/g, '')));
    });
  }
  // Photos come from WhatsApp one at a time, so a long list does not hit its rate limit.
  function wantPictures(rows) {
    if (!online()) return;
    for (const chat of rows) {
      const hit = state.pictures.get(chat.remoteJid);
      if (chat.profilePicUrl || (hit && (hit.url || Date.now() - hit.at < 600000))) continue;
      state.pictures.set(chat.remoteJid, {url: null, at: Date.now()});
      state.pictureQueue.push(chat.remoteJid);
    }
    pumpPictures();
  }
  function pumpPictures() {
    const owner = state;
    if (!owner || owner.pictureBusy >= 2 || !owner.pictureQueue.length) return;
    const jid = owner.pictureQueue.shift(); owner.pictureBusy++;
    api('/chat/fetchProfilePictureUrl', 'POST', {number: jid}).then(data => {
      const url = data?.profilePictureUrl;
      if (!url || state !== owner) return;
      owner.pictures.set(jid, {url, at: Date.now()});
      const chat = owner.chats.find(item => item.remoteJid === jid);
      if (chat) { chat.profilePicUrl = url; renderList(); }
    }).catch(() => {}).finally(() => { owner.pictureBusy--; setTimeout(pumpPictures, 250); });
  }
  function renderList() {
    for (const item of ui.filters.children) item.setAttribute('aria-pressed', String(item.dataset.filter === state.filter));
    const rows = visibleChats();
    wantPictures(rows.slice(0, state.limit));
    const signature = JSON.stringify([state.found.map(record => record.key.id), state.filter, state.query, state.jid, state.limit, state.loaded, rows.slice(0, state.limit).map(chat => [chat.remoteJid, titleOf(chat), chat.profilePicUrl, chat.unreadCount, chat.lastMessage?.id, chat.lastMessage?.status])]);
    if (signature === state.listSignature) return;
    state.listSignature = signature;
    const items = rows.slice(0, state.limit).map(chat => {
      const title = titleOf(chat), last = chat.lastMessage;
      // A row that did not change is put back as it was: nothing in it reloads or flashes.
      const rowKey = JSON.stringify([chat.remoteJid, title, chat.profilePicUrl, chat.unreadCount, last?.key?.id, last?.status, rankOf(state.messages.get(last?.key?.id) || {}), chat.remoteJid === state.jid, last && withNames(summary(read(last)).text)]);
      const known = state.rows.get(chat.remoteJid);
      if (known?.key === rowKey) { known.used = true; return known.li; }
      const item = node('button', undefined, 'wa-chat'); item.type = 'button';
      if (chat.remoteJid === state.jid) item.setAttribute('aria-current', 'true');
      if (chat.unreadCount > 0) item.classList.add('is-unread');
      const text = node('span', undefined, 'wa-chat-text');
      const first = node('span', undefined, 'wa-chat-line');
      first.append(withEmoji(node('strong'), title), node('time', last ? day(secondsOf(last.messageTimestamp), true) : ''));
      const second = node('span', undefined, 'wa-chat-line');
      const preview = node('span', undefined, 'wa-chat-preview');
      if (last) {
        const info = summary(read(last));
        if (last.key?.fromMe) preview.append(ticks(Math.max(2, STATUS_RANK[last.status] || 0, rankOf(state.messages.get(last.key.id) || {}))));
        if (info.icon) preview.append(icon(info.icon));
        withEmoji(preview, withNames(info.text).replace(/[*_~`]/g, '').replace(/\s+/g, ' ').slice(0, 90));
      }
      second.append(preview);
      if (chat.unreadCount > 0) second.append(node('span', chat.unreadCount > 99 ? '99+' : String(chat.unreadCount), 'wa-unread'));
      text.append(first, second);
      item.append(avatar(chat.remoteJid, title, chat.profilePicUrl, true), text);
      item.onclick = () => openChat(chat.remoteJid);
      const li = node('li'); li.append(item); state.rows.set(chat.remoteJid, {key: rowKey, li, used: true}); return li;
    });
    for (const [jid, row] of state.rows) if (row.used) row.used = false; else state.rows.delete(jid);
    if (rows.length > state.limit) {
      const more = button('Mostrar mais conversas', 'chevron-down', 'btn-ghost'); more.onclick = () => { state.limit += 100; renderList(); };
      const li = node('li', undefined, 'wa-more'); li.append(more); items.push(li);
    }
    if (state.query.trim().length >= 3 && state.found.length) {
      items.push(node('li', 'Mensagens', 'wa-section'));
      for (const record of state.found) {
        const jid = record.key.remoteJid, chat = state.chats.find(item => item.remoteJid === jid);
        const li = node('li');
        li.append(resultItem(record, state.query.trim(), chat ? titleOf(chat) : formatNumber(jid), () => openChat(jid, {id: record.key.id, time: secondsOf(record.messageTimestamp)})));
        items.push(li);
      }
    }
    if (!items.length) items.push(node('li', !state.loaded ? 'Carregando conversas…' : state.query ? 'Nenhuma conversa com esse nome.' : state.filter === 'archived' ? 'Nenhuma conversa arquivada.' : state.filter === 'unread' ? 'Tudo lido.' : 'Nenhuma conversa ainda.', 'wa-empty'));
    ui.list.replaceChildren(...items);
  }

  /* ---------- Open conversation ---------- */
  const currentChat = () => state.chats.find(chat => chat.remoteJid === state.jid) || (state.jid ? {remoteJid: state.jid, unreadCount: 0} : null);
  function renderHead() {
    const chat = currentChat(); if (!chat || !ui) return;
    const title = titleOf(chat);
    const signature = JSON.stringify([chat.remoteJid, title, chat.profilePicUrl, chat.archived]);
    if (signature === state.headSignature) return;
    state.headSignature = signature;
    const back = iconAction('Voltar às conversas', 'chevron-down', closeConversation); back.classList.add('wa-back');
    const text = node('div', undefined, 'wa-head-text');
    text.append(withEmoji(node('strong'), title), node('span', isGroup(chat.remoteJid) ? 'Grupo' : formatNumber(state.people.get(digitsOf(chat.remoteJid))?.phone || chat.remoteJid)));
    const more = iconAction('Opções da conversa', 'ellipsis-vertical', () => {
      const actions = [];
      if (can('chat', 'editar')) {
        actions.push([chat.archived ? 'Desarquivar' : 'Arquivar', chat.archived ? 'archive-restore' : 'archive', () => archive(chat)]);
        actions.push(['Marcar como não lida', 'mail', () => markUnread(chat)]);
      }
      actions.push(['Copiar número', 'copy', () => copyText(isGroup(chat.remoteJid) ? chat.remoteJid : digitsOf(chat.remoteJid), 'Copiado.')]);
      if (can('chat', 'excluir')) actions.push(['Excluir conversa', 'trash-2', () => removeChat(chat), 'is-danger']);
      menu(more, actions);
    });
    ui.head.replaceChildren(back, avatar(chat.remoteJid, title, chat.profilePicUrl), text, iconAction('Pesquisar mensagens', 'search', openFind), more);
  }

  async function openChat(jid, target) {
    closeMenus(); resetComposer();
    Object.assign(state, {jid, messages: new Map(), hasOlder: undefined, ready: false, headSignature: '', elements: new Map(), participants: [], mentions: []});
    closeFind();
    ui.blank.hidden = true; ui.view.hidden = false; ui.app.classList.add('has-chat');
    ui.messages.replaceChildren(node('p', 'Carregando mensagens…', 'wa-empty')); ui.older.hidden = true;
    renderList(); renderHead(); renderComposerState();
    const owner = state;
    try {
      await loadMessages();
      if (!alive(owner) || owner.jid !== jid) return;
      renderMessages(true);
      loadParticipants();
      if (target) await jumpTo(target.id, target.time);
      await markSeen();
      if (matchMedia('(pointer: fine)').matches && maySend()) ui.input.focus();
    } catch (error) {
      if (alive(owner) && owner.jid === jid) ui.messages.replaceChildren(node('p', error.message, 'wa-empty'));
    }
  }
  function closeConversation() {
    closeMenus(); resetComposer();
    state.jid = null; state.headSignature = '';
    ui.view.hidden = true; ui.blank.hidden = false; ui.app.classList.remove('has-chat');
    renderList();
  }

  /* ---------- Media ---------- */
  const SAFE_TYPES = /^(image\/(png|jpe?g|webp|gif)|video\/(mp4|webm|3gpp|quicktime)|audio\/(ogg|mpeg|mp4|aac|wav|webm|amr))/;
  function blobFrom(base64, mimetype) {
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    // Anything that the browser could execute (HTML, SVG…) is downloaded as a plain file.
    return new Blob([bytes], {type: SAFE_TYPES.test(mimetype) ? mimetype : 'application/octet-stream'});
  }
  function media(record, convertToMp4 = false) {
    const id = record.key.id, cache = state.media;
    if (!cache.has(id)) {
      const job = api('/chat/getBase64FromMediaMessage', 'POST', {message: {key: {id}}, convertToMp4}, 90000).then(data => {
        if (!data?.base64) throw Error('Este arquivo não está mais disponível.');
        const url = URL.createObjectURL(blobFrom(data.base64, data.mimetype || ''));
        if (cache !== state?.media) URL.revokeObjectURL(url);
        return job.file = {url, name: data.fileName || 'arquivo'};
      });
      job.catch(() => cache.delete(id));
      cache.set(id, job);
    }
    return cache.get(id);
  }
  function save(file, name) { const link = node('a'); link.href = file.url; link.download = name || file.name; document.body.append(link); link.click(); link.remove(); }
  function lightbox(url) {
    const dialog = $('chat-viewer'); const image = dialog.querySelector('img'); image.src = url; dialog.showModal();
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) { observer.unobserve(entry.target); entry.target.load(); }
  }, {rootMargin: '200px'});
  function visual(record, content) {
    const sticker = content.type === 'sticker';
    const box = node('button', undefined, 'wa-image' + (sticker ? ' is-sticker' : '')); box.type = 'button';
    box.setAttribute('aria-label', sticker ? 'Figurinha' : 'Abrir foto');
    box.append(icon(sticker ? 'sticker' : 'image'));
    const show = async file => {
      const image = node('img'); image.alt = content.text || (sticker ? 'Figurinha' : 'Foto');
      image.src = file.url;
      // Swap the placeholder only once the picture is decoded, so nothing flashes or jumps.
      const stick = atBottom();
      await image.decode().catch(() => {});
      box.replaceChildren(image); box.classList.add('is-loaded'); box.onclick = () => lightbox(file.url);
      if (stick) toBottom();
    };
    box.load = () => media(record).then(show).catch(() => { box.replaceChildren(icon('circle-alert'), node('span', 'Indisponível. Tocar para tentar de novo.')); box.onclick = () => box.load(); });
    // A rebuilt bubble (new tick, reaction…) reuses the picture already downloaded: no placeholder in between.
    const ready = state.media.get(record.key.id)?.file;
    if (ready) { box.classList.add('is-loaded'); const image = node('img'); image.alt = content.text || (sticker ? 'Figurinha' : 'Foto'); image.src = ready.url; box.replaceChildren(image); box.onclick = () => lightbox(ready.url); }
    else observer.observe(box);
    return box;
  }
  // Video, audio and documents are only downloaded when the person asks for them.
  function onDemand(record, content) {
    const box = node('div', undefined, 'wa-file');
    const audio = content.type === 'audio', video = content.type === 'video';
    const label = audio ? 'Áudio' + (content.seconds ? ' · ' + Math.floor(content.seconds / 60) + ':' + String(content.seconds % 60).padStart(2, '0') : '') : video ? 'Vídeo' : content.name;
    const load = button(label, audio || video ? 'play' : 'download', 'btn-secondary');
    load.onclick = () => busy(load, async () => {
      const needsMp4 = audio && !new Audio().canPlayType('audio/ogg; codecs=opus');
      const file = await media(record, needsMp4);
      if (!audio && !video) return save(file, content.name);
      const player = node(audio ? 'audio' : 'video'); player.controls = true; player.src = file.url; player.preload = 'metadata';
      box.replaceChildren(player); player.play().catch(() => {});
    });
    box.append(load); return box;
  }

  /* ---------- Message list ---------- */
  const atBottom = () => ui.scroll.scrollHeight - ui.scroll.scrollTop - ui.scroll.clientHeight < 80;
  const toBottom = () => { ui.scroll.scrollTop = ui.scroll.scrollHeight; };
  const senderIds = record => [record.key.participantAlt, record.key.participant, record.participant].filter(Boolean);
  function author(record) {
    if (record.key.fromMe) return 'Você';
    if (!isGroup(state.jid)) return titleOf(currentChat());
    const ids = senderIds(record);
    const known = ids.map(id => state.people.get(digitsOf(id))).find(person => person?.name || person?.phone);
    if (known) return known.name || formatNumber(known.phone);
    if (usableName(record.pushName)) return record.pushName;
    const phone = ids.find(id => id.endsWith('@s.whatsapp.net'));
    return phone ? formatNumber(phone) : 'Participante';
  }
  function quoteBlock(info) {
    if (!info?.quotedMessage) return null;
    const target = state.messages.get(info.stanzaId);
    const quoted = summary(read({message: info.quotedMessage}));
    const box = node('button', undefined, 'wa-quote'); box.type = 'button';
    const who = target ? author(target) : info.participant ? nameOf(info.participant, 'Mensagem') : 'Mensagem';
    const line = node('span'); if (quoted.icon) line.append(icon(quoted.icon)); withEmoji(line, quoted.text.slice(0, 140));
    box.append(node('strong', who), line);
    box.onclick = () => jumpTo(info.stanzaId);
    return box;
  }
  const ACTION_ICON = {link: 'external-link', call: 'circle-alert', copy: 'file-text'};
  function cardParts(card) {
    const parts = [];
    if (card.footer) parts.push(withEmoji(node('span', undefined, 'wa-card-footer'), card.footer));
    if (card.note) parts.push(node('span', card.note, 'wa-note'));
    if (card.buttons.length || card.list) {
      const actions = node('div', undefined, 'wa-actions');
      for (const item of card.buttons) {
        const action = node('div', undefined, 'wa-action is-' + item.kind);
        if (ACTION_ICON[item.kind] && item.kind !== 'call' && item.kind !== 'copy') action.append(icon(ACTION_ICON[item.kind]));
        action.append(withEmoji(node('span'), item.label)); actions.append(action);
      }
      if (card.list) {
        const details = node('details', undefined, 'wa-list'), head = node('summary', undefined, 'wa-action');
        head.append(icon('list'), node('span', card.list.label)); details.append(head);
        for (const section of card.list.sections) {
          if (section.title) details.append(withEmoji(node('strong', undefined, 'wa-list-title'), section.title));
          for (const row of section.rows) {
            const line = node('div', undefined, 'wa-list-row'); line.append(withEmoji(node('span'), row.title));
            if (row.description) line.append(withEmoji(node('small'), row.description)); details.append(line);
          }
        }
        actions.append(details);
      }
      parts.push(actions);
    }
    return parts;
  }
  function messageElement(record, content, reactions, votes = new Map()) {
    const mine = !!record.key.fromMe, deleted = isDeleted(record);
    const row = node('div', undefined, 'wa-row ' + (mine ? 'is-mine' : 'is-theirs'));
    const bubble = node('div', undefined, 'wa-bubble');
    if (!mine && isGroup(state.jid)) bubble.append(withEmoji(node('strong', undefined, 'wa-author'), author(record)));
    if (deleted) bubble.append(node('p', 'Mensagem apagada', 'wa-deleted'));
    else {
      const quote = quoteBlock(content.info); if (quote) bubble.append(quote);
      if (content.info?.isForwarded) bubble.append(node('span', 'Encaminhada', 'wa-note'));
      if (content.type === 'image' || content.type === 'sticker') bubble.append(visual(record, content));
      if (content.type === 'sticker') bubble.classList.add('is-sticker');
      if (['video', 'audio', 'document'].includes(content.type)) bubble.append(onDemand(record, content));
      if (content.type === 'location') {
        const link = node('a', undefined, 'wa-card'); link.target = '_blank'; link.rel = 'noopener noreferrer';
        link.href = 'https://maps.google.com/?q=' + encodeURIComponent(Number(content.latitude) + ',' + Number(content.longitude));
        link.append(icon('map-pin'), node('span', content.text || 'Abrir localização no mapa')); bubble.append(link);
      }
      if (content.type === 'contact') for (const contact of content.contacts) {
        const phone = String(contact.vcard || '').match(/TEL[^:]*:([+\d\s()-]+)/)?.[1]?.trim();
        const card = node('div', undefined, 'wa-card'); card.append(icon('contact'), node('span', (contact.displayName || 'Contato') + (phone ? ' · ' + phone : ''))); bubble.append(card);
      }
      if (content.type === 'poll') {
        bubble.classList.add('is-poll');
        bubble.append(withEmoji(node('strong', undefined, 'wa-poll-title'), content.text));
        const hint = node('span', undefined, 'wa-poll-hint'); hint.append(icon('circle-check'), document.createTextNode(content.multiple ? 'Selecione uma ou mais opções' : 'Selecione uma opção')); bubble.append(hint);
        const total = votes.size, mine = votes.get('me') || [];
        for (const option of content.options) {
          const count = [...votes.values()].filter(picked => picked.includes(option)).length, chosen = mine.includes(option);
          const line = node('div', undefined, 'wa-poll-option' + (chosen ? ' is-picked' : ''));
          const mark = node('span', undefined, 'wa-poll-mark'); if (chosen) mark.append(icon('check'));
          const label = withEmoji(node('span', undefined, 'wa-poll-label'), option || '');
          const bar = node('span', undefined, 'wa-poll-bar'), fill = node('span'); fill.style.width = (total ? Math.round(count / total * 100) : 0) + '%'; bar.append(fill);
          line.append(mark, label, node('span', String(count), 'wa-poll-count'), bar); bubble.append(line);
        }
        bubble.append(node('span', total === 0 ? 'Nenhum voto ainda' : total === 1 ? '1 voto' : total + ' votos', 'wa-poll-total'));
      }
      if (content.type === 'notice') bubble.append(node('p', content.text, 'wa-notice'));
      if (content.type === 'unknown') bubble.append(node('p', 'Mensagem não suportada aqui (' + content.kind + '). Veja no celular.', 'wa-deleted'));
      if (content.card?.title && content.card.body) bubble.append(withEmoji(node('strong', undefined, 'wa-card-title'), content.card.title));
      if (content.text && ['text', 'image', 'video', 'document'].includes(content.type)) {
        const only = content.type === 'text' && /^(\s*(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|️|‍)){1,9}\s*$/u.test(content.text) && (content.text.match(EMOJI_RE) || []).length <= 3;
        bubble.append(richText(node('p', undefined, only ? 'wa-text is-big' : 'wa-text'), content.text));
      }
      if (content.card) bubble.append(...cardParts(content.card));
    }
    const meta = node('span', undefined, 'wa-meta');
    if (statuses(record).includes('EDITED')) meta.append(node('span', 'editada'));
    meta.append(node('time', time(secondsOf(record.messageTimestamp))));
    if (mine && !deleted) meta.append(ticks(Math.max(rankOf(record), 2)));
    bubble.append(meta);
    if (!deleted) {
      // Right click opens the actions; on a touch screen a long press does.
      bubble.oncontextmenu = event => { if (!event.target.closest('a')) { event.preventDefault(); messageMenu(pointAnchor(event.clientX, event.clientY), record, content); } };
      let hold = null, origin = null;
      const release = () => { clearTimeout(hold); hold = null; };
      bubble.onpointerdown = event => {
        if (event.pointerType !== 'touch' || event.target.closest('a, button')) return;
        origin = [event.clientX, event.clientY];
        hold = setTimeout(() => { hold = null; messageMenu(pointAnchor(origin[0], origin[1]), record, content); }, 500);
      };
      bubble.onpointermove = event => { if (hold && Math.hypot(event.clientX - origin[0], event.clientY - origin[1]) > 10) release(); };
      bubble.onpointerup = bubble.onpointercancel = release;
    }
    if (reactions.length) {
      const emojis = new Set(reactions.map(([, emoji]) => emoji));
      const bar = node('button', undefined, 'wa-reactions'); bar.type = 'button'; bar.setAttribute('aria-label', 'Ver reações');
      for (const emoji of emojis) bar.append(emojiImage(emoji));
      if (reactions.length > 1) bar.append(node('span', String(reactions.length)));
      bar.onclick = event => { event.stopPropagation(); reactionMenu(bar, record, reactions); };
      bubble.append(bar); row.classList.add('has-reactions');
    }
    row.append(bubble); return row;
  }
  function renderMessages(forceBottom = false) {
    const records = ordered(), reactions = new Map(), polls = new Map(), visible = [];
    for (const record of records) {
      const content = read(record);
      if (content.type === 'reaction') {
        const who = record.key.fromMe ? 'me' : senderIds(record)[0] || record.key.remoteJid;
        if (!reactions.has(content.target)) reactions.set(content.target, new Map());
        if (content.text) reactions.get(content.target).set(who, content.text); else reactions.get(content.target).delete(who);
      } else if (content.type === 'pollVote') {
        const who = record.key.fromMe ? 'me' : senderIds(record)[0] || record.key.remoteJid;
        if (!polls.has(content.target)) polls.set(content.target, new Map());
        if (content.picked.length) polls.get(content.target).set(who, content.picked); else polls.get(content.target).delete(who);
      } else if (content.type !== 'hidden') visible.push([record, content]);
    }
    for (const record of records) learnPair(record.key.remoteJid, record.key.remoteJidAlt);
    if (isGroup(state.jid)) for (const record of records) if (!record.key.fromMe && usableName(record.pushName)) learn(senderIds(record), {name: record.pushName});
    state.reactions = reactions;
    if (isGroup(state.jid)) resolvePeople(records.flatMap(record => record.key.fromMe ? [] : senderIds(record).slice(0, 1))
      .concat(records.flatMap(record => read(record).info?.mentionedJid || [])));
    const stick = forceBottom || atBottom();
    const nodes = [], used = new Set();
    let lastDay = '';
    for (const [record, content] of visible) {
      const id = record.key.id;
      const label = day(secondsOf(record.messageTimestamp));
      if (label !== lastDay) {
        lastDay = label; used.add('day:' + label);
        if (!state.elements.has('day:' + label)) state.elements.set('day:' + label, {element: node('div', label, 'wa-day')});
        nodes.push(state.elements.get('day:' + label).element);
      }
      const list = [...(reactions.get(id)?.entries() || [])], votes = polls.get(id) || new Map();
      const signature = JSON.stringify([record.message, statuses(record), list, [...votes], record.key.deleted, state.messages.has(content.info?.stanzaId), isGroup(state.jid) && author(record), withNames(content.text || "")]);
      let entry = state.elements.get(id);
      if (!entry || entry.signature !== signature) {
        const element = messageElement(record, content, list, votes);
        entry?.element.replaceWith(element);
        entry = {element, signature}; state.elements.set(id, entry);
      }
      used.add(id); nodes.push(entry.element);
    }
    for (const [id, entry] of state.elements) if (!used.has(id)) { entry.element.remove(); state.elements.delete(id); }
    if (!nodes.length) nodes.push(node('p', 'Nenhuma mensagem guardada nesta conversa.', 'wa-empty'));
    // Move only what is out of place, so a playing audio or video is not interrupted.
    nodes.forEach((element, index) => { if (ui.messages.children[index] !== element) ui.messages.insertBefore(element, ui.messages.children[index] || null); });
    while (ui.messages.children.length > nodes.length) ui.messages.lastChild.remove();
    ui.older.hidden = !state.hasOlder;
    if (stick) toBottom();
  }

  /* ---------- Floating menus ---------- */
  function closeMenus() {
    for (const item of document.querySelectorAll('.wa-menu, .wa-picker')) item.remove();
    pickerUse = null;
  }
  const pointAnchor = (x, y) => ({point: true, getBoundingClientRect: () => ({left: x, right: x, top: y, bottom: y})});
  function place(panel, anchor) {
    document.body.append(panel);
    const box = anchor.getBoundingClientRect(), width = panel.offsetWidth, height = panel.offsetHeight;
    panel.style.left = Math.max(8, Math.min(anchor.point ? box.left : box.right - width, window.innerWidth - width - 8)) + 'px';
    panel.style.top = Math.max(8, box.bottom + height + 8 < window.innerHeight ? box.bottom + 4 : box.top - height - 4) + 'px';
  }
  function menu(anchor, actions, extra) {
    closeMenus();
    const panel = node('div', undefined, 'wa-menu'); panel.setAttribute('role', 'menu');
    if (extra) panel.append(extra);
    for (const [label, iconName, handler, className] of actions) {
      const item = node('button', undefined, className); item.type = 'button'; item.setAttribute('role', 'menuitem');
      item.append(icon(iconName), node('span', label));
      item.onclick = () => { closeMenus(); handler(); };
      panel.append(item);
    }
    place(panel, anchor);
    panel.querySelector('button')?.focus({preventScroll: true});
  }
  function messageMenu(anchor, record, content) {
    const mine = !!record.key.fromMe, actions = [];
    let quick = null;
    const myReaction = state.reactions?.get(record.key.id)?.get('me');
    if (maySend()) {
      quick = node('div', undefined, 'wa-quick');
      for (const emoji of myReaction && !QUICK_REACTIONS.includes(myReaction) ? [myReaction, ...QUICK_REACTIONS.slice(0, 5)] : QUICK_REACTIONS) {
        const chosen = emoji === myReaction;
        const item = node('button'); item.type = 'button'; item.append(emojiImage(emoji));
        item.setAttribute('aria-label', chosen ? 'Remover reação ' + emoji : 'Reagir com ' + emoji); item.setAttribute('aria-pressed', String(chosen));
        item.title = chosen ? 'Remover reação' : '';
        item.onclick = () => { closeMenus(); react(record, chosen ? '' : emoji); }; quick.append(item);
      }
      const other = iconAction('Outra reação', 'plus', event => { event.stopPropagation(); closeMenus(); picker(anchor, emoji => { closeMenus(); react(record, emoji); }); });
      quick.append(other);
      actions.push(['Responder', 'reply', () => startReply(record, content)]);
      if (myReaction) actions.push(['Remover reação', 'x', () => react(record, '')]);
    }
    if (content.text) actions.push(['Copiar texto', 'copy', () => copyText(content.text, 'Mensagem copiada.')]);
    if (['image', 'video', 'audio', 'document', 'sticker'].includes(content.type)) actions.push(['Baixar', 'download', () => media(record).then(file => save(file, content.name)).catch(error => notify(error.message, true))]);
    // WhatsApp only accepts edits during the first 15 minutes.
    if (mine && maySend() && content.type === 'text' && Date.now() / 1000 - secondsOf(record.messageTimestamp) < 900) actions.push(['Editar', 'pencil', () => startEdit(record, content)]);
    if (mine && can('chat', 'excluir') && online()) actions.push(['Apagar para todos', 'trash-2', () => removeMessage(record), 'is-danger']);
    menu(anchor, actions, quick);
  }

  function reactionMenu(anchor, record, reactions) {
    const panel = node('div', undefined, 'wa-reactors');
    for (const [who, emoji] of reactions) {
      const line = node('div'); line.append(emojiImage(emoji), node('span', who === 'me' ? 'Você' : isGroup(state.jid) ? nameOf(who) : titleOf(currentChat())));
      panel.append(line);
    }
    const mine = reactions.find(([who]) => who === 'me');
    menu(anchor, mine && maySend() ? [['Remover sua reação', 'x', () => react(record, '')]] : [], panel);
  }

  /* ---------- Jump to a message, loading the history it needs ---------- */
  async function jumpTo(id, time) {
    const owner = state, jid = state.jid;
    if (!state.messages.has(id)) {
      try {
        if (!time) {
          const data = await api('/chat/findMessages', 'POST', {where: {key: {id}}, page: 1, offset: 1});
          time = secondsOf(data?.messages?.records?.[0]?.messageTimestamp);
          if (!time) return notify('A mensagem original não está guardada no servidor.', true);
        }
        await loadMessages({after: time, limit: 2000});
        if (!alive(owner) || owner.jid !== jid) return;
        renderMessages();
      } catch (error) { return notify(error.message, true); }
    }
    const element = state.elements.get(id)?.element;
    if (!element) return notify('Não foi possível chegar até essa mensagem: há mensagens demais depois dela.', true);
    element.scrollIntoView({block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
    element.classList.add('is-flash'); setTimeout(() => element.classList.remove('is-flash'), 1600);
  }

  /* ---------- Search: text and/or date ---------- */
  function snippet(parent, text, query) {
    const flat = text.replace(/\s+/g, ' ');
    const at = query ? flat.toLocaleLowerCase('pt-BR').indexOf(query.toLocaleLowerCase('pt-BR')) : -1;
    if (at < 0) return withEmoji(parent, flat.slice(0, 120));
    const start = Math.max(0, at - 40);
    if (start) parent.append('…');
    withEmoji(parent, flat.slice(start, at));
    parent.append(withEmoji(node('mark'), flat.slice(at, at + query.length)));
    withEmoji(parent, flat.slice(at + query.length, at + query.length + 80));
    return parent;
  }
  function resultItem(record, query, title, onPick) {
    const item = node('button', undefined, 'wa-result'); item.type = 'button';
    const top = node('span', undefined, 'wa-chat-line');
    const seconds = secondsOf(record.messageTimestamp), label = day(seconds, true);
    top.append(withEmoji(node('strong'), title), node('time', label.includes(':') ? label : label + ' ' + time(seconds)));
    const info = summary(read(record));
    const line = node('span', undefined, 'wa-chat-preview');
    if (info.icon) line.append(icon(info.icon));
    snippet(line, withNames(info.text || ''), query);
    item.append(top, line); item.onclick = onPick;
    return item;
  }
  function dayRange(value) {
    if (!value) return {};
    const [year, month, date] = value.split('-').map(Number);
    const from = Math.floor(new Date(year, month - 1, date).getTime() / 1000);
    return {from, to: from + 86399};
  }
  function openFind() {
    if (ui.find) { ui.find.querySelector('input').focus(); return; }
    const panel = node('aside', undefined, 'wa-find'); panel.setAttribute('aria-label', 'Pesquisar mensagens');
    const head = node('div', undefined, 'wa-find-head');
    head.append(iconAction('Fechar pesquisa', 'x', closeFind), node('strong', 'Pesquisar mensagens'));
    const fields = node('div', undefined, 'wa-find-fields');
    const text = node('input'); text.type = 'search'; text.placeholder = 'Texto da mensagem'; text.setAttribute('aria-label', 'Texto da mensagem'); text.maxLength = 200;
    const date = node('input'); date.type = 'date'; date.setAttribute('aria-label', 'Data'); date.max = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    fields.append(text, date);
    const status = node('p', 'Digite pelo menos 2 letras ou escolha uma data.', 'wa-empty');
    const list = node('div', undefined, 'wa-find-results');
    const more = button('Mostrar mais', 'chevron-down', 'btn-ghost'); more.hidden = true;
    panel.append(head, fields, status, list, more);
    ui.main.append(panel); ui.find = panel;
    let timer, page = 1, run = 0;
    const go = async (next = false) => {
      const query = text.value.trim(), range = dayRange(date.value), mine = ++run, owner = state, jid = state.jid;
      if (!next) { page = 1; list.replaceChildren(); more.hidden = true; }
      if (query.length < 2 && !date.value) { status.textContent = 'Digite pelo menos 2 letras ou escolha uma data.'; status.hidden = false; return; }
      status.textContent = 'Pesquisando…'; status.hidden = false;
      try {
        const rows = await search({remoteJid: jid, ...(query.length >= 2 && {text: query}), ...range, page, limit: 50});
        if (mine !== run || !alive(owner) || owner.jid !== jid) return;
        for (const record of rows) list.append(resultItem(record, query, author(record), () => { if (matchMedia('(max-width: 760px)').matches) closeFind(); jumpTo(record.key.id, secondsOf(record.messageTimestamp)); }));
        status.hidden = list.children.length > 0; status.textContent = 'Nada encontrado' + (date.value ? ' nesse dia.' : '.');
        more.hidden = rows.length < 50;
      } catch (error) { if (mine === run) status.textContent = error.message; }
    };
    text.oninput = () => { clearTimeout(timer); timer = setTimeout(go, 350); };
    date.onchange = () => go();
    more.onclick = () => { page++; go(true); };
    text.focus();
  }
  function closeFind() { ui?.find?.remove(); if (ui) ui.find = null; }

  // Searching the chat list also looks inside the messages of every conversation.
  let globalTimer = 0, globalRun = 0;
  function searchEverywhere() {
    clearTimeout(globalTimer);
    const query = state.query.trim(), owner = state, mine = ++globalRun;
    if (query.length < 3) { if (state.found.length) { state.found = []; renderList(); } return; }
    globalTimer = setTimeout(async () => {
      try {
        const rows = await search({text: query, limit: 30});
        if (mine !== globalRun || !alive(owner)) return;
        owner.found = rows.filter(record => record.key?.remoteJid && !record.key.remoteJid.endsWith('@broadcast'));
        renderList();
      } catch { /* The conversation list still works without message results. */ }
    }, 400);
  }

  /* ---------- Emoji picker ---------- */
  const plain = text => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  function recentEmojis() { try { return JSON.parse(localStorage.getItem('tilinq-emojis') || '[]').filter(item => typeof item === 'string'); } catch { return []; } }
  function remember(emoji) { try { localStorage.setItem('tilinq-emojis', JSON.stringify([emoji, ...recentEmojis().filter(item => item !== emoji)].slice(0, 32))); } catch { /* storage blocked */ } }
  function skinTone() { try { return Number(localStorage.getItem('tilinq-emoji-tone')) || 0; } catch { return 0; } }
  async function picker(anchor, use) {
    closeMenus(); pickerUse = use;
    const panel = node('div', undefined, 'wa-picker'); panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Emojis');
    const search = node('input'); search.type = 'search'; search.placeholder = 'Buscar emoji'; search.setAttribute('aria-label', 'Buscar emoji');
    const tabs = node('div', undefined, 'wa-picker-tabs');
    const title = node('p', undefined, 'wa-picker-title');
    const grid = node('div', undefined, 'wa-picker-grid'); grid.append(node('p', 'Carregando emojis…', 'wa-empty'));
    const tones = node('div', undefined, 'wa-picker-tones');
    panel.append(search, tabs, title, grid, tones);
    place(panel, anchor);
    try {
      emojiData ||= fetch(EMOJI_DATA).then(response => { if (!response.ok) throw Error(); return response.json(); });
      const all = (await emojiData).filter(item => item.group !== undefined && item.group !== 2).sort((a, b) => a.order - b.order);
      if (!panel.isConnected) return;
      let group = recentEmojis().length ? 'recent' : 'people';
      const toned = item => (skinTone() && item.skins?.find(skin => skin.tone === skinTone())?.unicode) || item.unicode;
      const draw = () => {
        const query = plain(search.value.trim());
        for (const tab of tabs.children) tab.setAttribute('aria-pressed', String(!query && tab.dataset.group === group));
        const [, , label, numbers] = EMOJI_GROUPS.find(item => item[0] === group);
        title.textContent = query ? 'Resultados' : label;
        const list = query ? all.filter(item => plain(item.label + ' ' + (item.tags || []).join(' ')).includes(query)).map(toned).slice(0, 120)
          : group === 'recent' ? recentEmojis() : all.filter(item => numbers.includes(item.group)).map(toned);
        grid.replaceChildren(...list.map(emoji => {
          const item = node('button'); item.type = 'button'; item.setAttribute('aria-label', emoji);
          const image = emojiImage(emoji, true); item.append(image);
          item.onclick = () => { remember(emoji); pickerUse?.(emoji); };
          return item;
        }));
        if (!list.length) grid.append(node('p', query ? 'Nenhum emoji encontrado.' : 'Os emojis que você usar aparecem aqui.', 'wa-empty'));
        grid.scrollTop = 0;
      };
      for (const [key, symbol, label] of EMOJI_GROUPS) {
        const tab = node('button'); tab.type = 'button'; tab.title = label; tab.setAttribute('aria-label', label); tab.dataset.group = key; tab.append(emojiImage(symbol));
        tab.onclick = () => { group = key; search.value = ''; draw(); }; tabs.append(tab);
      }
      SKIN_TONES.forEach((symbol, tone) => {
        const item = node('button'); item.type = 'button'; item.setAttribute('aria-label', tone ? 'Tom de pele ' + tone : 'Tom padrão'); item.setAttribute('aria-pressed', String(skinTone() === tone)); item.append(emojiImage(symbol));
        item.onclick = () => { try { localStorage.setItem('tilinq-emoji-tone', String(tone)); } catch { /* storage blocked */ } for (const other of tones.children) other.setAttribute('aria-pressed', String(other === item)); draw(); };
        tones.append(item);
      });
      search.oninput = draw; draw();
      if (matchMedia('(pointer: fine)').matches) search.focus({preventScroll: true});
    } catch {
      emojiData = null;
      grid.replaceChildren(node('p', 'Não foi possível carregar os emojis. Confira a internet e tente de novo.', 'wa-empty'));
    }
  }

  /* ---------- Composer ---------- */
  function buildComposer() {
    const composer = node('div', undefined, 'wa-composer');
    const context = node('div', undefined, 'wa-context'); context.hidden = true;
    const offline = node('p', undefined, 'wa-offline'); offline.hidden = true;
    const bar = node('div', undefined, 'wa-bar');
    const emoji = iconAction('Emojis', 'smile', event => { event.stopPropagation(); if (document.querySelector('.wa-picker')) closeMenus(); else picker(emoji, insert); });
    const clip = iconAction('Anexar', 'paperclip', event => {
      event.stopPropagation();
      const extras = EXTRA_FORMATS.map(kind => [FORMATS[kind].label, FORMATS[kind].icon, () => openFormat(kind)]);
      menu(clip, [['Fotos e vídeos', 'image', () => choose('media', 'image/*,video/*')], ['Documento', 'file-text', () => choose('document', '')], ['Áudio', 'mic', () => choose('audio', 'audio/*')], ['Figurinha', 'sticker', () => choose('sticker', 'image/*')], ...extras]);
    });
    const file = node('input'); file.type = 'file'; file.hidden = true;
    file.onchange = () => { attach(file.files[0], file.dataset.kind); file.value = ''; };
    const choose = (kind, accept) => { file.dataset.kind = kind; file.accept = accept; file.click(); };
    const input = emojiEditor(4096); input.placeholder = 'Digite uma mensagem'; input.setAttribute('aria-label', 'Mensagem');
    input.oninput = event => { input.refresh(event); grow(); toggleSend(); suggest(); };
    input.onblur = () => setTimeout(hideSuggestions, 150);
    input.onkeydown = event => {
      if (mentionKeys(event)) return;
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && matchMedia('(pointer: fine)').matches) { event.preventDefault(); submit(); }
      if (event.key === 'Escape') { resetContext(); closeMenus(); }
    };
    input.onpaste = event => {
      event.preventDefault();
      const pasted = [...event.clipboardData.files][0];
      if (pasted) attach(pasted); else { input.setRangeText(event.clipboardData.getData('text/plain'), input.selectionStart, input.selectionEnd, 'end'); grow(); toggleSend(); }
    };
    input.ondrop = event => event.preventDefault();
    const send = iconAction('Enviar', 'send', () => submit()); send.classList.add('wa-send');
    const mic = iconAction('Gravar áudio', 'mic', () => record()); mic.classList.add('wa-send');
    const recording = node('div', undefined, 'wa-recording'); recording.hidden = true;
    bar.append(emoji, clip, file, input, recording, mic, send);
    const mentions = node('ul', undefined, 'wa-mentions'); mentions.setAttribute('role', 'listbox'); mentions.setAttribute('aria-label', 'Mencionar'); mentions.hidden = true;
    composer.append(mentions, context, offline, bar);
    ui = Object.assign(ui || {}, {composer, context, offline, bar, emoji, clip, input, send, mic, recording, mentions});
    return composer;
  }
  // The message box: plain text, but emoji are drawn as the same iOS images used in the conversation.
  // It answers like a textarea (value, selectionStart/End, setRangeText, placeholder) so the rest of the composer stays the same.
  function emojiEditor(maxLength) {
    const box = node('div', undefined, 'wa-input');
    box.setAttribute('role', 'textbox'); box.setAttribute('aria-multiline', 'true'); box.tabIndex = 0;
    try { box.contentEditable = 'plaintext-only'; } catch { box.contentEditable = 'true'; }
    if (box.contentEditable !== 'plaintext-only') box.contentEditable = 'true';
    let caret = [0, 0];
    const textOf = root => { let text = ''; for (const child of root.childNodes) text += child.nodeType === 3 ? child.data : child.nodeName === 'IMG' ? child.alt : child.nodeName === 'BR' ? '\n' : (text && child.nodeName === 'DIV' ? '\n' : '') + textOf(child); return text; };
    const inside = () => { const selection = getSelection(); return selection.rangeCount && box.contains(selection.getRangeAt(0).startContainer) ? selection.getRangeAt(0) : null; };
    const offsetAt = (container, offset) => { const range = document.createRange(); range.setStart(box, 0); range.setEnd(container, offset); const holder = node('div'); holder.append(range.cloneContents()); return textOf(holder).length; };
    const remember = () => { const range = inside(); if (range) caret = [offsetAt(range.startContainer, range.startOffset), offsetAt(range.endContainer, range.endOffset)]; };
    function placeCaret(position) {
      let left = position, target = null;
      for (const child of box.childNodes) {
        const size = child.nodeType === 3 ? child.data.length : (child.alt || '').length;
        if (child.nodeType === 3 && left <= size) { target = [child, left]; break; }
        if (child.nodeType !== 3 && left < size) { target = [box, [...box.childNodes].indexOf(child)]; break; }
        left -= size;
      }
      const range = document.createRange();
      if (target) range.setStart(...target); else range.setStart(box, box.childNodes.length);
      range.collapse(true);
      const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
      caret = [position, position];
    }
    function render(text, position) {
      box.replaceChildren(); withEmoji(box, String(text).slice(0, maxLength));
      if (document.activeElement === box || position !== undefined) placeCaret(position ?? String(text).length);
    }
    Object.defineProperties(box, {
      value: {get: () => textOf(box), set: text => { render(text || '', document.activeElement === box ? String(text || '').length : undefined); caret = [String(text || '').length, String(text || '').length]; }},
      selectionStart: {get: () => { remember(); return caret[0]; }},
      selectionEnd: {get: () => { remember(); return caret[1]; }},
      placeholder: {get: () => box.dataset.placeholder || '', set: text => { box.dataset.placeholder = text; }},
    });
    box.setRangeText = (text, start, end) => {
      const value = textOf(box), next = (value.slice(0, start) + text + value.slice(end)).slice(0, maxLength);
      box.focus({preventScroll: true}); render(next, Math.min(start + text.length, next.length));
    };
    // Typed or pasted emoji become images; the caret stays where it was.
    box.refresh = event => {
      if (event?.isComposing) return;
      const value = textOf(box);
      const typedEmoji = [...box.childNodes].some(child => child.nodeType === 3 && new RegExp(EMOJI_RE.source, 'u').test(child.data));
      if (!value || (!box.textContent && !box.querySelector('img'))) { box.replaceChildren(); return; }
      if (typedEmoji || value.length > maxLength || box.querySelector('div, span, b, i, font')) { remember(); render(value, Math.min(caret[1], maxLength)); }
    };
    box.addEventListener('keyup', remember); box.addEventListener('mouseup', remember); box.addEventListener('blur', remember);
    box.addEventListener('keydown', event => {
      if (event.key === 'Enter' && event.shiftKey) { event.preventDefault(); remember(); box.setRangeText('\n', caret[0], caret[1]); box.oninput?.({}); }
    });
    return box;
  }
  function grow() { ui.input.scrollTop = ui.input.scrollHeight; }
  function toggleSend() {
    const typing = !!ui.input.value.trim() || !!state?.attachment || !!state?.editing;
    const recording = !!state?.recorder;
    ui.send.hidden = !typing && !recording; ui.mic.hidden = typing || recording || !navigator.mediaDevices?.getUserMedia;
    if (ui.mic.hidden) ui.send.hidden = false;
  }
  function renderComposerState() {
    const allowed = maySend();
    ui.bar.hidden = !allowed; ui.offline.hidden = allowed;
    ui.offline.textContent = !can('messages') ? 'Sua conta pode ler, mas não enviar mensagens.' : 'Instância desconectada. Conecte o WhatsApp para enviar.';
  }
  function insert(text) {
    const {input} = ui, start = input.selectionStart ?? input.value.length, end = input.selectionEnd ?? start;
    input.setRangeText(text, start, end, 'end'); grow(); toggleSend();
    if (matchMedia('(pointer: fine)').matches) input.focus();
  }
  function contextBar(title, preview, iconName) {
    const text = node('div'); const line = node('span'); if (iconName) line.append(icon(iconName)); withEmoji(line, preview.slice(0, 160));
    text.append(node('strong', title), line);
    ui.context.replaceChildren(text, iconAction('Cancelar', 'x', () => resetContext()));
    ui.context.hidden = false; ui.input.focus();
  }
  function resetContext() {
    if (!state) return;
    if (state.editing) { ui.input.value = ''; grow(); }
    if (state.attachment?.url) URL.revokeObjectURL(state.attachment.url);
    state.reply = state.editing = state.attachment = null;
    ui.context.hidden = true; ui.context.replaceChildren(); ui.input.placeholder = 'Digite uma mensagem'; toggleSend();
  }
  function resetComposer() { stopRecording(false); resetContext(); ui.input.value = ''; if (state) state.mentions = []; hideSuggestions(); grow(); toggleSend(); }

  /* ---------- @mentions (groups) ---------- */
  let choices = [], active = 0;
  function hideSuggestions() { if (!ui?.mentions) return; ui.mentions.hidden = true; ui.mentions.replaceChildren(); choices = []; }
  function mentionQuery() {
    const {input} = ui, before = input.value.slice(0, input.selectionStart ?? input.value.length);
    return before.match(/(?:^|\s)@([^\s@]{0,30})$/)?.[1];
  }
  function suggest() {
    const query = mentionQuery();
    if (query === undefined || !isGroup(state.jid || '') || !state.participants.length) return hideSuggestions();
    const wanted = plain(query), digits = query.replace(/\D/g, '');
    const people = state.participants.map(item => ({jid: item.jid, label: nameOf(item.jid), phone: item.phone ? formatNumber(item.phone) : ''}))
      .filter(item => !wanted || plain(item.label).includes(wanted) || (digits && digitsOf(item.phone || item.jid).includes(digits)));
    choices = [...('todos'.startsWith(wanted) ? [{all: true, label: 'todos', phone: 'Avisa todos do grupo'}] : []), ...people].slice(0, 8);
    if (!choices.length) return hideSuggestions();
    active = Math.min(active, choices.length - 1);
    ui.mentions.replaceChildren(...choices.map((item, index) => {
      const li = node('li'); li.setAttribute('role', 'option'); li.setAttribute('aria-selected', String(index === active));
      li.append(item.all ? Object.assign(node('span', undefined, 'chat-avatar'), {textContent: '@'}) : avatar(item.jid, item.label), withEmoji(node('strong'), item.label), node('small', item.phone && item.phone !== item.label ? item.phone : ''));
      li.onmousedown = event => { event.preventDefault(); pickMention(item); };
      return li;
    }));
    ui.mentions.hidden = false;
  }
  function mentionKeys(event) {
    if (ui.mentions.hidden) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { active = (active + (event.key === 'ArrowDown' ? 1 : choices.length - 1)) % choices.length; suggest(); }
    else if (event.key === 'Enter' || event.key === 'Tab') pickMention(choices[active]);
    else if (event.key === 'Escape') hideSuggestions();
    else return false;
    event.preventDefault(); return true;
  }
  function pickMention(item) {
    const {input} = ui, end = input.selectionStart, start = end - mentionQuery().length - 1;
    const label = '@' + item.label;
    input.setRangeText(label + ' ', start, end, 'end');
    state.mentions.push({label, jid: item.jid, all: !!item.all});
    active = 0; hideSuggestions(); grow(); toggleSend(); input.focus();
  }
  // The name shown while typing becomes "@number" in the message, as WhatsApp expects.
  function applyMentions(text) {
    const mentioned = new Set(); let everyone = false;
    for (const item of [...state.mentions].sort((a, b) => b.label.length - a.label.length)) {
      if (!text.includes(item.label)) continue;
      if (item.all) { everyone = true; continue; }
      text = text.split(item.label).join('@' + digitsOf(item.jid)); mentioned.add(item.jid);
    }
    return {text, extra: {...(mentioned.size && {mentioned: [...mentioned]}), ...(everyone && {mentionsEveryOne: true})}};
  }

  /* ---------- Buttons, lists and the other formats (fields come from send.js) ---------- */
  const EXTRA_FORMATS = ['buttons', 'list', 'poll', 'location', 'contact', 'carousel', 'ptv'];
  let formatForm = null, formatKind = '';
  function openFormat(kind) {
    formatKind = kind;
    const root = $('chat-format-fields'); root.replaceChildren();
    $('chat-format-title').textContent = FORMATS[kind].label + ' para ' + titleOf(currentChat());
    $('chat-format-error').textContent = '';
    formatForm = FORMATS[kind].build(root);
    $('chat-format-dialog').showModal();
    root.querySelector('input, select, textarea')?.focus();
  }
  async function submitFormat(event) {
    event.preventDefault();
    const error = $('chat-format-error'); error.textContent = '';
    if (!formatForm.check()) { error.textContent = 'Corrija os campos marcados.'; $('chat-format-fields').querySelector('[aria-invalid="true"]')?.focus(); return; }
    const rule = formatForm.rules?.(); if (rule) { error.textContent = rule; return; }
    const owner = state, jid = state.jid, reply = state.reply;
    await busy(event.submitter, async () => {
      const body = {...await formatForm.body(jid), number: jid, ...(reply && {quoted: {key: {id: reply.key.id}}})};
      await api('/message/' + FORMATS[formatKind].endpoint, 'POST', body, 90000);
      $('chat-format-dialog').close();
      if (!alive(owner) || owner.jid !== jid) return;
      resetContext(); await loadMessages(); renderMessages(true); loadChats().catch(() => {});
    }, error);
  }
  function startReply(record, content) {
    resetContext(); state.reply = record;
    const info = summary(content); contextBar(author(record), info.text, info.icon);
  }
  function startEdit(record, content) {
    resetContext(); state.editing = record;
    contextBar('Editando mensagem', content.text); ui.input.value = content.text; grow(); toggleSend();
  }
  function attach(file, kind) {
    if (!file || !maySend()) return;
    if (file.size > MAX_FILE) return notify('O arquivo passa de 16 MB.', true);
    const type = file.type || 'application/octet-stream';
    const chosen = kind === 'media' || !kind ? (type.startsWith('image/') ? 'image' : type.startsWith('video/') ? 'video' : type.startsWith('audio/') && !kind ? 'audio' : 'document') : kind;
    const reply = state.reply;
    resetContext(); state.reply = reply;
    state.attachment = {file, kind: chosen, url: /^(image|video)\//.test(type) ? URL.createObjectURL(file) : ''};
    const labels = {image: 'Foto', video: 'Vídeo', audio: 'Áudio', sticker: 'Figurinha', document: 'Documento'};
    contextBar(labels[chosen] + (reply ? ' · em resposta' : ''), file.name, SUMMARY[chosen]?.[0]);
    if (state.attachment.url && chosen !== 'document') {
      const preview = node(type.startsWith('video/') ? 'video' : 'img', undefined, 'wa-context-preview'); preview.src = state.attachment.url; ui.context.prepend(preview);
    }
    if (chosen === 'audio' || chosen === 'sticker') ui.input.value = '';
    ui.input.placeholder = chosen === 'audio' || chosen === 'sticker' ? 'Toque em enviar' : 'Adicione uma legenda';
    toggleSend();
  }
  const toBase64 = blob => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(Error('Não foi possível ler o arquivo.'));
    reader.readAsDataURL(blob);
  });

  // Sends one request, then refreshes the open conversation.
  async function deliver(action) {
    const owner = state;
    ui.send.disabled = true; ui.composer.classList.add('is-sending');
    try {
      await action();
      if (!alive(owner)) return true;
      await loadMessages(); renderMessages(true); loadChats().catch(() => {});
      return true;
    } catch (error) {
      notify(error.name === 'TimeoutError' ? 'Demorou demais. Confira no celular antes de enviar de novo.' : error.message, true);
      return false;
    } finally { ui.send.disabled = false; ui.composer.classList.remove('is-sending'); }
  }
  async function submit() {
    if (state.recorder) return stopRecording(true);
    if (state.sending || !maySend() || !state.jid) return;
    const {attachment, editing, reply} = state, jid = state.jid;
    if (!ui.input.value.trim() && !attachment) return;
    const {text, extra} = editing ? {text: ui.input.value.trim(), extra: {}} : applyMentions(ui.input.value.trim());
    const quoted = reply ? {quoted: {key: {id: reply.key.id}}} : {};
    state.sending = true;
    const sent = await deliver(async () => {
      if (editing) return api('/chat/updateMessage', 'POST', {number: jid, key: {remoteJid: editing.key.remoteJid, fromMe: true, id: editing.key.id}, text});
      if (!attachment) return api('/message/sendText', 'POST', {number: jid, text, linkPreview: true, ...quoted, ...extra});
      const {file, kind} = attachment, data = await toBase64(file);
      if (kind === 'audio') return api('/message/sendWhatsAppAudio', 'POST', {number: jid, audio: data, ...quoted}, 120000);
      if (kind === 'sticker') return api('/message/sendSticker', 'POST', {number: jid, sticker: data, ...quoted}, 120000);
      return api('/message/sendMedia', 'POST', {number: jid, mediatype: kind, mimetype: file.type || 'application/octet-stream', fileName: file.name, media: data, ...(text && {caption: text}), ...quoted, ...extra}, 120000);
    });
    if (state) state.sending = false;
    if (sent && state?.jid === jid) { state.editing = null; state.mentions = []; resetContext(); ui.input.value = ''; grow(); toggleSend(); closeMenus(); }
  }
  async function record() {
    if (state.recorder || !maySend()) return;
    const owner = state, jid = state.jid;
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({audio: true}); }
    catch { return notify('O navegador não liberou o microfone.', true); }
    if (!alive(owner) || owner.jid !== jid) return stream.getTracks().forEach(track => track.stop());
    const recorder = new MediaRecorder(stream), chunks = [], started = Date.now();
    recorder.ondataavailable = event => chunks.push(event.data);
    const clock = node('span', '0:00');
    const timer = setInterval(() => { const seconds = Math.floor((Date.now() - started) / 1000); clock.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'); }, 500);
    recorder.onstop = () => {
      clearInterval(timer); stream.getTracks().forEach(track => track.stop());
      if (!recorder.keep || !alive(owner) || owner.jid !== jid) return;
      deliver(async () => api('/message/sendWhatsAppAudio', 'POST', {number: jid, audio: await toBase64(new Blob(chunks, {type: recorder.mimeType}))}, 120000));
    };
    state.recorder = recorder;
    ui.recording.replaceChildren(node('span', undefined, 'wa-dot'), node('span', 'Gravando'), clock, iconAction('Descartar áudio', 'trash-2', () => stopRecording(false)));
    ui.recording.hidden = false; ui.input.hidden = ui.clip.hidden = ui.emoji.hidden = true;
    recorder.start(); toggleSend();
  }
  function stopRecording(keep) {
    const recorder = state?.recorder; if (!recorder) return;
    state.recorder = null; recorder.keep = keep; recorder.stop();
    ui.recording.hidden = true; ui.input.hidden = ui.clip.hidden = ui.emoji.hidden = false; toggleSend();
  }

  /* ---------- Actions ---------- */
  async function act(work, done) {
    try { await work(); if (done) notify(done); await loadChats(); } catch (error) { notify(error.message, true); }
  }
  async function react(record, emoji) {
    await deliver(() => api('/message/sendReaction', 'POST', {key: {remoteJid: record.key.remoteJid, fromMe: !!record.key.fromMe, id: record.key.id, ...(record.key.participant && {participant: record.key.participant})}, reaction: emoji}));
  }
  async function removeMessage(record) {
    if (!await confirmAction({title: 'Apagar para todos?', text: 'A mensagem some para você e para quem recebeu.', confirm: 'Apagar para todos'})) return;
    const {id, remoteJid, participant} = record.key;
    await act(async () => {
      await api('/chat/deleteMessageForEveryone', 'DELETE', {id, fromMe: true, remoteJid, ...(participant && {participant})});
      state.messages.delete(id); await loadMessages(); renderMessages();
    }, 'Mensagem apagada.');
  }
  async function archive(chat) {
    await act(async () => {
      await api('/chat/archiveChat', 'POST', {chat: chat.remoteJid, archive: !chat.archived});
      chat.archived = !chat.archived; renderHead();
      if (chat.archived) closeConversation();
    }, chat.archived ? 'Conversa desarquivada no painel.' : 'Conversa arquivada no painel.');
  }
  async function markUnread(chat) {
    await act(async () => { await api('/chat/markChatUnread', 'POST', {chat: chat.remoteJid}); closeConversation(); }, 'Marcada como não lida no painel.');
  }
  async function removeChat(chat) {
    const text = 'As mensagens com ' + titleOf(chat) + ' são apagadas só do painel. No celular a conversa continua como está. Não dá para desfazer.';
    if (!await confirmAction({title: 'Excluir conversa?', text, confirm: 'Excluir conversa'})) return;
    const owner = state;
    await act(async () => {
      await api('/chat/deleteChat', 'DELETE', {chat: chat.remoteJid});
      if (!alive(owner)) return;
      owner.chats = owner.chats.filter(item => item.remoteJid !== chat.remoteJid);
      closeConversation();
      notify('Conversa excluída do painel.');
    });
  }
  function openNew() {
    $('chat-new-form').reset(); $('chat-new-error').textContent = ''; $('chat-new-dialog').showModal(); $('chat-new-number').focus();
  }

  /* ---------- Entry points ---------- */
  function open(name) {
    if (state?.name !== name) {
      reset();
      state = {name, chats: [], loaded: false, filter: 'all', query: '', limit: 100, jid: null, messages: new Map(), elements: new Map(), groups: new Map(), media: new Map(), avatars: new Map(), rows: new Map(), pictures: new Map(), pictureQueue: [], pictureBusy: 0, people: new Map(), asked: new Map(), participants: [], mentions: [], found: []};
      build(); renderList(); toggleSend();
    }
    ui.create.hidden = !can('messages'); renderComposerState(); poll();
  }
  function close() {
    if (!state) return;
    clearTimeout(state.timer); closeMenus(); stopRecording(false);
  }
  function reset() {
    if (!state) return;
    close(); resetContext(); observer.disconnect();
    for (const job of state.media.values()) job.then(file => URL.revokeObjectURL(file.url)).catch(() => {});
    state = null; ui.root.replaceChildren(); ui = null;
  }

  document.addEventListener('click', event => {
    // A button inside a menu may replace it with another panel; its click has already left the page.
    if (event.target.isConnected && !event.target.closest('.wa-menu, .wa-picker, .wa-head .chat-icon, .wa-bar .chat-icon')) closeMenus();
  });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') closeMenus(); });
  document.addEventListener('visibilitychange', () => { if (state && !document.hidden) poll(); });
  window.addEventListener('DOMContentLoaded', () => {
    $('chat-new-form').addEventListener('submit', event => {
      if (event.submitter?.value === 'cancel') return;
      event.preventDefault();
      const number = $('chat-new-number').value.replace(/[\s()+.-]/g, '');
      if (!/^\d{10,15}$/.test(number)) { $('chat-new-error').textContent = 'Use DDI + DDD + número. Ex.: 5511999999999.'; return; }
      $('chat-new-dialog').close(); openChat(number + '@s.whatsapp.net');
    });
    $('chat-viewer').addEventListener('click', () => $('chat-viewer').close());
    $('chat-format-form').addEventListener('submit', submitFormat);
    $('chat-format-cancel').onclick = () => $('chat-format-dialog').close();
  });

  return {open, close, reset};
})();
