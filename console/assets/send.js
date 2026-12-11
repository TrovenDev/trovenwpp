'use strict';

/* Sending messages from inside an instance. Every format declares its own fields,
   validation, preview and request body. Helpers ($, node, button, request…) live in app.js. */
const SEND_MAX_FILE = 16 * 1024 * 1024;
const BUTTON_TYPES = [['reply', 'Resposta rápida'], ['url', 'Abrir link'], ['call', 'Ligar'], ['copy', 'Copiar código'], ['pix', 'Pagar com Pix']];
const PIX_KEYS = [['cpf', 'CPF'], ['cnpj', 'CNPJ'], ['phone', 'Telefone'], ['email', 'E-mail'], ['random', 'Chave aleatória']];
let sendKind = 'text', sendForm = null, fieldSequence = 0, sending = false;

/* ---------- Field builders ---------- */
function field(parent, {label, type = 'text', hint, placeholder, value = '', maxlength, optional, options, rows = 3}) {
  const id = 'send-field-' + (++fieldSequence);
  const wrap = node('div', undefined, 'field');
  const caption = node('label', label); caption.htmlFor = id;
  if (optional) caption.append(' ', node('span', 'opcional', 'optional'));
  const input = node(type === 'textarea' ? 'textarea' : type === 'select' ? 'select' : 'input');
  input.id = id;
  if (type === 'textarea') input.rows = rows;
  else if (type !== 'select') input.type = type;
  if (options) for (const [key, text] of options) input.append(new Option(text, key));
  if (value !== '') input.value = value;
  if (placeholder) input.placeholder = placeholder;
  if (maxlength) input.maxLength = maxlength;
  const error = node('small', undefined, 'field-error'); error.id = id + '-error';
  input.setAttribute('aria-describedby', error.id);
  wrap.append(caption, input);
  if (hint) wrap.append(node('small', hint, 'hint'));
  wrap.append(error); parent.append(wrap);
  const clear = () => { error.textContent = ''; input.removeAttribute('aria-invalid'); };
  input.addEventListener('input', clear); input.addEventListener('change', clear);
  return {
    wrap, input,
    get value() { return input.value.trim(); },
    fail(message) { error.textContent = message; input.setAttribute('aria-invalid', 'true'); return false; },
  };
}
function toggle(parent, label, detail) {
  const option = node('label', undefined, 'option'); const text = node('span');
  text.append(node('strong', label), node('small', detail));
  const input = node('input'); input.type = 'checkbox'; input.className = 'toggle';
  option.append(text, input); parent.append(option);
  return input;
}
function grid(parent) { const item = node('div', undefined, 'grid-2'); parent.append(item); return item; }

// A list of repeated blocks (buttons, rows, cards…) with add and remove.
function repeater(parent, {name, addLabel, min = 1, max, build, start = min}) {
  const wrap = node('div', undefined, 'repeater');
  const list = node('div', undefined, 'repeater-list');
  const add = button(addLabel, 'plus');
  const items = [];
  const sync = () => {
    items.forEach((item, index) => { item.title.textContent = name + ' ' + (index + 1); item.remove.hidden = items.length <= min; });
    add.hidden = items.length >= max;
  };
  const append = () => {
    const box = node('div', undefined, 'repeater-item'); const head = node('div', undefined, 'repeater-head');
    const title = node('strong'); const remove = iconButton('Remover ' + name.toLowerCase(), 'trash-2', 'btn-danger-ghost');
    head.append(title, remove); box.append(head);
    const item = {box, title, remove, api: build(box)};
    remove.onclick = () => { items.splice(items.indexOf(item), 1); box.remove(); sync(); renderPreview(); };
    items.push(item); list.append(box); sync();
  };
  add.onclick = () => { append(); renderPreview(); };
  wrap.append(list, add); parent.append(wrap);
  for (let i = 0; i < start; i++) append();
  return {get items() { return items.map(item => item.api); }};
}

/* ---------- Validators ---------- */
const required = (item, message = 'Preencha este campo.') => item.value ? true : item.fail(message);
function validUrl(value) { try { return ['http:', 'https:'].includes(new URL(value).protocol); } catch { return false; } }
const requiredUrl = item => !item.value ? item.fail('Informe o endereço.') : validUrl(item.value) ? true : item.fail('Use um endereço completo, começando com https://');
const optionalUrl = item => !item.value || validUrl(item.value) ? true : item.fail('Use um endereço completo, começando com https://');
const digits = value => value.replace(/[\s()+.-]/g, '');
function validPhone(value) {
  const number = digits(value);
  if (!/^\d{10,15}$/.test(number)) return false;
  return !number.startsWith('55') || number.length === 12 || number.length === 13;
}
const requiredPhone = item => !item.value ? item.fail('Informe o número.') : validPhone(item.value) ? true : item.fail('Use DDI + DDD + número. Ex.: 5511999999999.');
function destination(value) {
  if (/^[\d-]+@g\.us$/.test(value)) return value;
  const bare = value.replace(/@s\.whatsapp\.net$/, '');
  return validPhone(bare) ? digits(bare) : '';
}
// Runs every check so that all problems are shown at once.
const all = checks => checks.map(Boolean).every(Boolean);

/* ---------- File or link ---------- */
function mediaSource(parent, {label, accept}) {
  const origin = field(parent, {label: 'Origem ' + label, type: 'select', options: [['url', 'Link da internet'], ['file', 'Arquivo deste computador']]});
  const url = field(parent, {label: 'Endereço do arquivo', type: 'url', placeholder: 'https://exemplo.com/arquivo'});
  const file = field(parent, {label: 'Arquivo', type: 'file', hint: 'Até 16 MB.'});
  if (accept) file.input.accept = accept;
  const sync = () => { url.wrap.hidden = origin.value !== 'url'; file.wrap.hidden = origin.value !== 'file'; };
  origin.input.addEventListener('change', sync); sync();
  const chosen = () => file.input.files[0];
  return {
    get name() { return origin.value === 'file' ? chosen()?.name || '' : url.value.split(/[?#]/)[0].split('/').pop(); },
    get mime() { return origin.value === 'file' ? chosen()?.type || '' : ''; },
    check() {
      if (origin.value === 'url') return requiredUrl(url);
      if (!chosen()) return file.fail('Escolha um arquivo.');
      return chosen().size <= SEND_MAX_FILE ? true : file.fail('O arquivo passa de 16 MB. Use um menor ou envie por link.');
    },
    read() {
      if (origin.value === 'url') return Promise.resolve(url.value);
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.onerror = () => reject(Error('Não foi possível ler o arquivo.'));
        reader.readAsDataURL(chosen());
      });
    },
  };
}

/* ---------- Buttons (used by "Botões" and "Carrossel") ---------- */
function buttonEditor(box, types) {
  const type = field(box, {label: 'Tipo', type: 'select', options: BUTTON_TYPES.filter(([key]) => types.includes(key))});
  const body = node('div'); box.append(body);
  let inputs = {};
  const build = () => {
    body.replaceChildren(); inputs = {};
    const kind = type.value;
    if (kind === 'pix') {
      const row = grid(body);
      inputs.name = field(row, {label: 'Nome de quem recebe', maxlength: 60});
      inputs.keyType = field(row, {label: 'Tipo de chave', type: 'select', options: PIX_KEYS});
      inputs.key = field(body, {label: 'Chave Pix'});
      return;
    }
    const row = grid(body);
    inputs.displayText = field(row, {label: 'Texto do botão', maxlength: 25});
    if (kind === 'reply') inputs.id = field(row, {label: 'Identificador', maxlength: 100, value: 'opcao-' + (++fieldSequence), hint: 'Volta no webhook quando a pessoa tocar.'});
    if (kind === 'url') inputs.url = field(row, {label: 'Link', type: 'url', placeholder: 'https://'});
    if (kind === 'call') inputs.phoneNumber = field(row, {label: 'Telefone', type: 'tel', placeholder: '5511999999999'});
    if (kind === 'copy') inputs.copyCode = field(row, {label: 'Código a copiar', placeholder: 'CUPOM10'});
  };
  type.input.addEventListener('change', () => { build(); renderPreview(); });
  build();
  return {
    type,
    get label() { return type.value === 'pix' ? 'Pagar com Pix' : inputs.displayText.value; },
    check() {
      const kind = type.value;
      if (kind === 'pix') {
        const key = inputs.key.value, keyType = inputs.keyType.value;
        const valid = {cpf: /^\d{11}$/.test(key.replace(/[.-]/g, '')), cnpj: /^\d{14}$/.test(key.replace(/[./-]/g, '')), phone: validPhone(key), email: /^\S+@\S+\.\S+$/.test(key), random: /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(key)}[keyType];
        return all([required(inputs.name), !key ? inputs.key.fail('Informe a chave Pix.') : valid || inputs.key.fail('A chave não corresponde ao tipo escolhido.')]);
      }
      const checks = [required(inputs.displayText)];
      if (kind === 'reply') checks.push(required(inputs.id));
      if (kind === 'url') checks.push(requiredUrl(inputs.url));
      if (kind === 'call') checks.push(requiredPhone(inputs.phoneNumber));
      if (kind === 'copy') checks.push(required(inputs.copyCode));
      return all(checks);
    },
    value() {
      const kind = type.value;
      if (kind === 'pix') {
        const keyType = inputs.keyType.value;
        let key = inputs.key.value;
        if (keyType === 'cpf' || keyType === 'cnpj') key = key.replace(/\D/g, '');
        if (keyType === 'phone') key = '+' + digits(key);
        return {type: 'pix', currency: 'BRL', name: inputs.name.value, keyType, key};
      }
      const result = {type: kind, displayText: inputs.displayText.value};
      if (kind === 'reply') result.id = inputs.id.value;
      if (kind === 'url') result.url = inputs.url.value;
      if (kind === 'call') result.phoneNumber = '+' + digits(inputs.phoneNumber.value);
      if (kind === 'copy') result.copyCode = inputs.copyCode.value;
      return result;
    },
  };
}
// WhatsApp rules enforced by the API.
function buttonMixError(types) {
  if (types.includes('pix') && types.length > 1) return 'O botão Pix precisa ser o único da mensagem.';
  if (types.includes('reply') && types.some(type => type !== 'reply')) return 'Respostas rápidas não podem ser misturadas com link, ligação ou código.';
  if (!types.includes('reply') && types.length > 2) return 'Com link, ligação ou código, use no máximo 2 botões.';
  return '';
}

/* ---------- Formats ---------- */
const FORMATS = {
  text: {
    label: 'Texto', icon: 'message-square', endpoint: 'sendText', delay: true,
    build(root) {
      const text = field(root, {label: 'Mensagem', type: 'textarea', rows: 5, maxlength: 4096, placeholder: 'Escreva a mensagem'});
      const preview = toggle(root, 'Mostrar prévia de links', 'Se o texto tiver um endereço, o WhatsApp mostra um cartão com a página.');
      return {
        check: () => required(text, 'Escreva a mensagem.'),
        body: () => ({text: text.input.value, linkPreview: preview.checked}),
        preview: () => ({text: text.input.value}),
      };
    },
  },
  media: {
    label: 'Mídia', icon: 'image', endpoint: 'sendMedia', delay: true,
    build(root) {
      const kind = field(root, {label: 'Tipo de arquivo', type: 'select', options: [['image', 'Imagem'], ['video', 'Vídeo'], ['document', 'Documento'], ['audio', 'Áudio como arquivo']]});
      const source = mediaSource(root, {label: 'do arquivo'});
      const name = field(root, {label: 'Nome do arquivo', optional: true, placeholder: 'orcamento.pdf', hint: 'Obrigatório para documentos.'});
      const caption = field(root, {label: 'Legenda', type: 'textarea', rows: 2, maxlength: 1024, optional: true});
      return {
        check: () => {
          const fileOk = source.check();
          const nameOk = kind.value !== 'document' || name.value || source.name.includes('.') ? true : name.fail('Informe o nome com a extensão, como contrato.pdf.');
          return fileOk && nameOk;
        },
        body: async () => {
          const body = {mediatype: kind.value, media: await source.read()};
          const fileName = name.value || source.name;
          if (fileName) body.fileName = fileName;
          if (source.mime) body.mimetype = source.mime;
          if (caption.value) body.caption = caption.value;
          return body;
        },
        preview: () => ({media: kind.input.selectedOptions[0].textContent + (name.value || source.name ? ': ' + (name.value || source.name) : ''), text: caption.value}),
      };
    },
  },
  audio: {
    label: 'Áudio de voz', icon: 'mic', endpoint: 'sendWhatsAppAudio', delay: true,
    build(root) {
      const source = mediaSource(root, {label: 'do áudio', accept: 'audio/*'});
      return {check: source.check, body: async () => ({audio: await source.read()}), preview: () => ({media: 'Mensagem de voz'})};
    },
  },
  sticker: {
    label: 'Figurinha', icon: 'sticker', endpoint: 'sendSticker', delay: true,
    build(root) {
      const source = mediaSource(root, {label: 'da imagem', accept: 'image/*'});
      return {check: source.check, body: async () => ({sticker: await source.read()}), preview: () => ({media: 'Figurinha'})};
    },
  },
  ptv: {
    label: 'Vídeo redondo', icon: 'video', endpoint: 'sendPtv', delay: true,
    build(root) {
      const source = mediaSource(root, {label: 'do vídeo', accept: 'video/mp4'});
      return {check: source.check, body: async () => ({video: await source.read()}), preview: () => ({media: 'Vídeo redondo'})};
    },
  },
  buttons: {
    label: 'Botões', icon: 'mouse-pointer-click', endpoint: 'sendButtons', delay: true,
    build(root) {
      const title = field(root, {label: 'Título', maxlength: 60, hint: 'Não aparece em mensagens de Pix.'});
      const description = field(root, {label: 'Descrição', type: 'textarea', rows: 2, maxlength: 1024, optional: true});
      const row = grid(root);
      const footer = field(row, {label: 'Rodapé', maxlength: 60, optional: true});
      const thumbnail = field(row, {label: 'Imagem do topo (link)', type: 'url', optional: true, placeholder: 'https://'});
      root.append(node('p', 'Até 3 respostas rápidas, ou até 2 entre link, ligação e código, ou 1 Pix sozinho.', 'hint rule'));
      const list = repeater(root, {name: 'Botão', addLabel: 'Adicionar botão', max: 3, build: box => buttonEditor(box, ['reply', 'url', 'call', 'copy', 'pix'])});
      const isPix = () => list.items.some(item => item.type.value === 'pix');
      return {
        check: () => all([isPix() || required(title, 'Informe o título.'), optionalUrl(thumbnail), ...list.items.map(item => item.check())]),
        rules: () => buttonMixError(list.items.map(item => item.type.value)),
        body: () => {
          const body = {title: title.value, buttons: list.items.map(item => item.value())};
          if (description.value) body.description = description.value;
          if (footer.value) body.footer = footer.value;
          if (thumbnail.value) body.thumbnailUrl = thumbnail.value;
          return body;
        },
        preview: () => ({media: thumbnail.value ? 'Imagem do topo' : '', title: isPix() ? '' : title.value, text: isPix() ? '' : description.value, footer: isPix() ? '' : footer.value, buttons: list.items.map(item => item.label).filter(Boolean)}),
      };
    },
  },
  list: {
    label: 'Lista', icon: 'list', endpoint: 'sendList', delay: true,
    build(root) {
      const row = grid(root);
      const title = field(row, {label: 'Título', maxlength: 60});
      const buttonText = field(row, {label: 'Texto do botão que abre a lista', maxlength: 20, value: 'Ver opções'});
      const description = field(root, {label: 'Descrição', type: 'textarea', rows: 2, maxlength: 1024, optional: true});
      const footer = field(root, {label: 'Rodapé', maxlength: 60, optional: true});
      root.append(node('p', 'No máximo 10 itens somando todas as seções.', 'hint rule'));
      const sections = repeater(root, {name: 'Seção', addLabel: 'Adicionar seção', max: 10, build: box => {
        const name = field(box, {label: 'Nome da seção', maxlength: 24});
        const rows = repeater(box, {name: 'Item', addLabel: 'Adicionar item', max: 10, build: inner => {
          const top = grid(inner);
          const itemTitle = field(top, {label: 'Título do item', maxlength: 24});
          const rowId = field(top, {label: 'Identificador', maxlength: 200, value: 'item-' + (++fieldSequence)});
          const detail = field(inner, {label: 'Descrição do item', maxlength: 72, optional: true});
          return {title: itemTitle, rowId, detail};
        }});
        return {name, rows};
      }});
      const rowsOf = () => sections.items.flatMap(section => section.rows.items);
      return {
        check: () => all([required(title, 'Informe o título.'), required(buttonText), ...sections.items.map(section => required(section.name, 'Dê um nome à seção.')), ...rowsOf().flatMap(item => [required(item.title), required(item.rowId)])]),
        rules: () => {
          const rows = rowsOf();
          if (rows.length > 10) return 'A lista aceita no máximo 10 itens. Você tem ' + rows.length + '.';
          return new Set(rows.map(item => item.rowId.value)).size === rows.length ? '' : 'Cada item precisa de um identificador diferente.';
        },
        body: () => ({
          title: title.value, description: description.value, footerText: footer.value, buttonText: buttonText.value,
          // The API rejects an empty row description, so it is left out.
          sections: sections.items.map(section => ({title: section.name.value, rows: section.rows.items.map(item => ({title: item.title.value, rowId: item.rowId.value, ...(item.detail.value && {description: item.detail.value})}))})),
        }),
        preview: () => ({title: title.value, text: description.value, footer: footer.value, buttons: [buttonText.value || 'Ver opções']}),
      };
    },
  },
  carousel: {
    label: 'Carrossel', icon: 'gallery-horizontal', endpoint: 'sendCarousel', delay: true,
    build(root) {
      const text = field(root, {label: 'Texto acima dos cartões', type: 'textarea', rows: 2, maxlength: 1024});
      const cards = repeater(root, {name: 'Cartão', addLabel: 'Adicionar cartão', max: 10, build: box => {
        const row = grid(box);
        const title = field(row, {label: 'Título', maxlength: 60, optional: true});
        const image = field(row, {label: 'Imagem (link)', type: 'url', optional: true, placeholder: 'https://'});
        const body = field(box, {label: 'Texto do cartão', type: 'textarea', rows: 2, maxlength: 1024});
        const footer = field(box, {label: 'Rodapé', maxlength: 60, optional: true});
        const buttons = repeater(box, {name: 'Botão', addLabel: 'Adicionar botão', max: 3, build: inner => buttonEditor(inner, ['reply', 'url', 'call', 'copy'])});
        return {title, image, body, footer, buttons};
      }});
      return {
        check: () => all([required(text), ...cards.items.flatMap(card => [required(card.body), optionalUrl(card.image), ...card.buttons.items.map(item => item.check())])]),
        body: () => ({body: text.value, cards: cards.items.map(card => ({
          body: card.body.value, buttons: card.buttons.items.map(item => item.value()),
          ...(card.title.value && {title: card.title.value}), ...(card.footer.value && {footer: card.footer.value}), ...(card.image.value && {imageUrl: card.image.value}),
        }))}),
        preview: () => ({text: text.value, cards: cards.items.map(card => ({title: card.title.value, text: card.body.value, buttons: card.buttons.items.map(item => item.label).filter(Boolean)}))}),
      };
    },
  },
  poll: {
    label: 'Enquete', icon: 'chart-bar', endpoint: 'sendPoll', delay: true,
    build(root) {
      const name = field(root, {label: 'Pergunta', maxlength: 255});
      const options = repeater(root, {name: 'Opção', addLabel: 'Adicionar opção', min: 2, max: 10, build: box => field(box, {label: 'Texto da opção', maxlength: 100})});
      const count = field(root, {label: 'Quantas opções a pessoa pode marcar', type: 'number', value: '1'});
      count.input.min = 1; count.input.max = 10;
      const values = () => options.items.map(item => item.value);
      return {
        check: () => all([required(name, 'Escreva a pergunta.'), ...options.items.map(item => required(item)),
          Number.isInteger(Number(count.value)) && Number(count.value) >= 1 && Number(count.value) <= options.items.length ? true : count.fail('Use um número de 1 a ' + options.items.length + '.')]),
        rules: () => new Set(values()).size === values().length ? '' : 'As opções da enquete não podem se repetir.',
        body: () => ({name: name.value, selectableCount: Number(count.value), values: values()}),
        preview: () => ({title: name.value, buttons: values().filter(Boolean)}),
      };
    },
  },
  location: {
    label: 'Localização', icon: 'map-pin', endpoint: 'sendLocation', delay: true,
    build(root) {
      const name = field(root, {label: 'Nome do lugar', maxlength: 100});
      const address = field(root, {label: 'Endereço', maxlength: 255});
      const row = grid(root);
      const latitude = field(row, {label: 'Latitude', placeholder: '-23.561414'});
      const longitude = field(row, {label: 'Longitude', placeholder: '-46.655881'});
      const number = item => Number(item.value.replace(',', '.'));
      const coordinate = (item, limit) => item.value && Number.isFinite(number(item)) && Math.abs(number(item)) <= limit ? true : item.fail('Use um número entre -' + limit + ' e ' + limit + '.');
      return {
        check: () => all([required(name), required(address), coordinate(latitude, 90), coordinate(longitude, 180)]),
        body: () => ({name: name.value, address: address.value, latitude: number(latitude), longitude: number(longitude)}),
        preview: () => ({media: 'Localização', title: name.value, text: address.value}),
      };
    },
  },
  contact: {
    label: 'Contato', icon: 'contact', endpoint: 'sendContact',
    build(root) {
      const contacts = repeater(root, {name: 'Contato', addLabel: 'Adicionar contato', max: 10, build: box => {
        const row = grid(box);
        const fullName = field(row, {label: 'Nome completo', maxlength: 100});
        const phone = field(row, {label: 'Telefone', type: 'tel', placeholder: '5511999999999'});
        const organization = field(row, {label: 'Empresa', optional: true, maxlength: 100});
        const email = field(row, {label: 'E-mail', type: 'email', optional: true});
        const url = field(box, {label: 'Site', type: 'url', optional: true, placeholder: 'https://'});
        return {fullName, phone, organization, email, url};
      }});
      return {
        check: () => all(contacts.items.flatMap(item => [required(item.fullName), requiredPhone(item.phone), !item.email.value || /^\S+@\S+\.\S+$/.test(item.email.value) || item.email.fail('E-mail inválido.'), optionalUrl(item.url)])),
        body: () => ({contact: contacts.items.map(item => ({
          fullName: item.fullName.value, phoneNumber: '+' + digits(item.phone.value), wuid: digits(item.phone.value),
          ...(item.organization.value && {organization: item.organization.value}), ...(item.email.value && {email: item.email.value}), ...(item.url.value && {url: item.url.value}),
        }))}),
        preview: () => ({media: 'Contato', buttons: contacts.items.map(item => item.fullName.value).filter(Boolean)}),
      };
    },
  },
  reaction: {
    label: 'Reação', icon: 'smile', endpoint: 'sendReaction',
    build(root) {
      const id = field(root, {label: 'ID da mensagem', placeholder: '3EB0…', hint: 'Aparece no resultado do envio e no webhook, em data.key.id.'});
      const emoji = field(root, {label: 'Emoji', maxlength: 16, optional: true, placeholder: '👍', hint: 'Um emoji só. Deixe vazio para remover a reação.'});
      const mine = toggle(root, 'A mensagem foi enviada por esta instância', 'Desligue se você está reagindo a uma mensagem recebida.');
      return {
        check: () => required(id, 'Informe o ID da mensagem.'),
        body: (number) => ({key: {id: id.value, remoteJid: number.includes('@') ? number : number + '@s.whatsapp.net', fromMe: mine.checked}, reaction: emoji.value}),
        preview: () => ({text: emoji.value || 'Remover reação'}),
      };
    },
  },
};

/* ---------- Screen ---------- */
function setSendKind(kind) {
  sendKind = kind;
  for (const item of $('send-formats').children) item.setAttribute('aria-checked', String(item.dataset.format === kind));
  const root = $('send-fields'); root.replaceChildren();
  sendForm = FORMATS[kind].build(root);
  $('send-delay-field').hidden = !FORMATS[kind].delay;
  $('send-result').replaceChildren(); $('send-result').classList.remove('is-error');
  renderPreview();
}
function renderPreview() {
  if (!sendForm) return;
  const data = sendForm.preview();
  const chat = $('send-preview'); chat.replaceChildren();
  const bubble = node('div', undefined, 'bubble'); chat.append(bubble);
  if (data.media) bubble.append(node('span', data.media, 'bubble-media'));
  if (data.title) bubble.append(node('strong', data.title));
  if (data.text) bubble.append(node('span', data.text));
  if (data.footer) bubble.append(node('small', data.footer));
  if (data.buttons?.length) { const list = node('div', undefined, 'bubble-buttons'); for (const text of data.buttons) list.append(node('span', text)); bubble.append(list); }
  if (!bubble.childNodes.length) { bubble.classList.add('is-empty'); bubble.textContent = 'Sua mensagem aparece aqui.'; }
  if (data.cards) {
    const row = node('div', undefined, 'bubble-cards');
    for (const card of data.cards) {
      const item = node('div', undefined, 'bubble');
      if (card.title) item.append(node('strong', card.title));
      item.append(node('span', card.text || 'Texto do cartão'));
      if (card.buttons.length) { const list = node('div', undefined, 'bubble-buttons'); for (const text of card.buttons) list.append(node('span', text)); item.append(list); }
      row.append(item);
    }
    chat.append(row);
  }
}
function resetSend() { $('send-form').reset(); setSendKind('text'); }
function syncSendState(instance) {
  const offline = instance?.state !== 'open';
  $('send-offline').hidden = !offline;
  $('send-submit').disabled = offline || sending;
}
async function submitSend(event) {
  event.preventDefault();
  const result = $('send-result'); result.replaceChildren(); result.classList.remove('is-error');
  const showError = message => { result.textContent = message; result.classList.add('is-error'); };
  const number = destination($('send-number').value.trim());
  const numberError = $('send-number-error');
  numberError.textContent = number ? '' : 'Use DDI + DDD + número (ex.: 5511999999999) ou o ID de um grupo (…@g.us).';
  $('send-number').setAttribute('aria-invalid', String(!number));
  const delayText = $('send-delay').value.trim(), delay = Number(delayText);
  const delayOk = !FORMATS[sendKind].delay || !delayText || (delay >= 0 && delay <= 20);
  $('send-delay-error').textContent = delayOk ? '' : 'Use de 0 a 20 segundos.';
  const fieldsOk = sendForm.check();
  if (!number || !fieldsOk || !delayOk) {
    showError('Corrija os campos marcados.');
    $('send-form').querySelector('[aria-invalid="true"]')?.focus();
    return;
  }
  const rule = sendForm.rules?.();
  if (rule) { showError(rule); return; }
  const name = detailName, format = FORMATS[sendKind], form = sendForm;
  sending = true;
  await busy($('send-submit'), async () => {
    const body = await form.body(number);
    if (sendKind !== 'reaction') body.number = number;
    if (format.delay && delay > 0) body.delay = Math.round(delay * 1000);
    const data = await request('/message/' + format.endpoint + '/' + encodeURIComponent(name), 'POST', body, 90000);
    result.append(node('span', 'Mensagem aceita pela API. Confira o recebimento no aparelho de destino.'));
    if (data?.key?.id) { const line = node('div', undefined, 'result-id'); line.append(node('code', data.key.id), copyButton(data.key.id, 'Copiar ID', 'ID copiado.')); result.append(line); }
  }, result);
  sending = false;
  syncSendState(currentInstance());
}
function initSend() {
  for (const [key, format] of Object.entries(FORMATS)) {
    const item = node('button'); item.type = 'button'; item.dataset.format = key; item.setAttribute('role', 'radio');
    item.append(icon(format.icon), node('span', format.label));
    item.onclick = () => setSendKind(key);
    $('send-formats').append(item);
  }
  $('send-form').addEventListener('input', renderPreview);
  $('send-form').addEventListener('change', renderPreview);
  $('send-form').onsubmit = submitSend;
  $('send-number').addEventListener('input', () => { $('send-number-error').textContent = ''; $('send-number').removeAttribute('aria-invalid'); });
  setSendKind('text');
}
