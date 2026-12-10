const escaped = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const e = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => escaped[character]);
export const money = (value) => Number(value ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const number = (value) => Number(value ?? 0).toLocaleString('pt-BR');
export const dayKey = (date = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date(date));
export const dateTime = (date = new Date()) => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short',
}).format(new Date(date)).replace(' ', 'T');
export const date = (value) => value ? (value.length === 10 ? value : dayKey(value)).split('-').reverse().join('/') : '—';
export const find = (items, id) => items.find((item) => item.id === id);
export const label = (items, id) => find(items, id)?.name ?? '—';
export const values = (form) => Object.fromEntries(new FormData(form));
export const sum = (items, field) => items.reduce((total, item) => total + Number(item[field] ?? 0), 0);
export const cents = (value) => Math.round(Number(value) * 100);
export const sumMoney = (items, field) => items.reduce((total, item) => total + cents(item[field]), 0) / 100;
export const range = (timestamp, from, to) => {
  const day = dayKey(timestamp);
  return (!from || day >= from) && (!to || day <= to);
};
export const kinds = {
  ENTRADA: 'Entrada', DISTRIBUICAO: 'Distribuição', DEVOLUCAO: 'Devolução', VENDA: 'Venda',
  ESTORNO_VENDA: 'Estorno de venda', AJUSTE_POSITIVO: 'Ajuste positivo', AJUSTE_NEGATIVO: 'Ajuste negativo',
};

export const empty = (message = 'Nenhum registro encontrado.') => `<div class="empty">${e(message)}</div>`;
export const section = (title, body, extra = '') => `<section class="panel"><div class="panel-head"><h2>${e(title)}</h2>${extra}</div>${body}</section>`;
export const cards = (items) => `<div class="metrics">${items.map(([title, value, detail]) => `
  <article class="metric"><span>${e(title)}</span><strong>${e(value)}</strong>${detail ? `<small>${e(detail)}</small>` : ''}</article>`).join('')}</div>`;
export const status = (text, type = 'neutral') => `<span class="status ${type}">${e(text)}</span>`;
export const button = (text, attrs = '', style = '') => `<button type="button" class="button ${style}" ${attrs}>${e(text)}</button>`;

export function grid(headings, rows, message) {
  if (!rows.length) return empty(message);
  return `<div class="table-wrap" tabindex="0" role="region" aria-label="Tabela com rolagem"><table>
    <thead><tr>${headings.map((heading) => `<th scope="col">${e(heading)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell ?? '—'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

export const input = (name, title, type = 'text', value = '', attrs = '') => `
  <label>${e(title)}<input type="${type}" name="${name}" value="${e(value)}" ${attrs}></label>`;
export const textarea = (name, title, value = '', attrs = '') => `<label>${e(title)}<textarea name="${name}" ${attrs}>${e(value)}</textarea></label>`;
export function select(name, title, options, value = '', prompt = 'Selecione', required = false) {
  return `<label>${e(title)}<select name="${name}" aria-label="${e(title)}" ${required ? 'required' : ''}>
    <option value="">${e(prompt)}</option>${options.map(([id, name]) => `<option value="${e(id)}" ${id === value ? 'selected' : ''}>${e(name)}</option>`).join('')}
  </select></label>`;
}
export const options = (rows) => [...rows].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')).map(({ id, name }) => [id, name]);

export function productCell(product) {
  const photo = product?.photo_url;
  const image = photo && /^https:\/\//i.test(photo) ? `<img class="thumb" loading="lazy" src="${e(photo)}" alt="">` : '<span class="thumb placeholder" aria-hidden="true"></span>';
  return `<span class="product-cell">${image}<span><strong>${e(product?.name ?? 'Produto')}</strong><small>${e(product?.sku ?? '')}</small></span></span>`;
}

let noticeTimer;
export function notice(message, error = false) {
  const dialog = document.querySelector('dialog[open]');
  if (dialog && error) {
    const feedback = dialog.querySelector('[data-feedback]') ?? document.createElement('p');
    feedback.dataset.feedback = '';
    feedback.className = 'form-error';
    feedback.setAttribute('role', 'alert');
    feedback.textContent = message;
    if (!feedback.isConnected) dialog.append(feedback);
    feedback.scrollIntoView({ block: 'nearest' });
    return;
  }
  const element = document.querySelector('#notice');
  clearTimeout(noticeTimer);
  element.textContent = message;
  element.classList.toggle('error', error);
  element.hidden = false;
  noticeTimer = setTimeout(() => { element.hidden = true; }, error ? 12000 : 5000);
}
