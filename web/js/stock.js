import { rpc } from './api.js';
import { button, date, e, find, grid, input, kinds, label, notice, number, options, section, select, textarea, values } from './ui.js';

const stockKinds = {
  inventory: ['ENTRADA', 'AJUSTE_POSITIVO', 'AJUSTE_NEGATIVO'],
  distributions: ['DISTRIBUICAO'],
  returns: ['DEVOLUCAO'],
};

export function productTotals(data, productId, from, to, inPeriod = () => true, sellerId = '') {
  const totals = { received: 0, distributed: 0, sold: 0, returned: 0 };
  const operationMap = new Map(data.operations.map((operation) => [operation.id, operation]));
  for (const movement of data.movements) {
    if (movement.product_id !== productId) continue;
    const operation = operationMap.get(movement.operation_id);
    if (!operation || (sellerId && operation.seller_id !== sellerId) || !inPeriod(operation.created_at, from, to)) continue;
    const field = { ENTRADA: 'received', DISTRIBUICAO: 'distributed', DEVOLUCAO: 'returned' }[operation.kind];
    if (field) totals[field] += movement.quantity;
  }
  totals.sold = data.sales.filter((sale) => sale.product_id === productId && !sale.reversal_id &&
    (!sellerId || sale.seller_id === sellerId) && inPeriod(sale.sold_at, from, to))
    .reduce((quantity, sale) => quantity + sale.quantity, 0);
  return totals;
}

export function movementHistory(data, { admin = true, allowed, sellerId } = {}) {
  const operations = new Map(data.operations.filter((operation) => (!allowed || allowed.includes(operation.kind)) &&
    (!sellerId || operation.seller_id === sellerId)).map((operation) => [operation.id, operation]));
  const rows = data.movements.filter((movement) => operations.has(movement.operation_id))
    .sort((a, b) => operations.get(b.operation_id).created_at.localeCompare(operations.get(a.operation_id).created_at));
  const change = (before, after) => before == null ? '—' : `${number(before)} → ${number(after)}`;
  return grid(['Data', 'Tipo', ...(admin ? ['Vendedor'] : []), 'Produto', 'Unidades',
    ...(admin ? ['Saldo geral'] : []), 'Saldo do vendedor', 'Observação', 'Operação'], rows.map((movement) => {
    const operation = operations.get(movement.operation_id);
    return [date(operation.created_at), e(kinds[operation.kind]), ...(admin ? [e(label(data.sellers, operation.seller_id))] : []),
      e(label(data.products, movement.product_id)), number(movement.quantity),
      ...(admin ? [change(movement.general_before, movement.general_after)] : []),
      change(movement.seller_before, movement.seller_after), e(operation.notes || '—'),
      `<code title="${e(operation.id)}">${e(operation.id.slice(0, 8))}</code>`];
  }), 'Ainda não há movimentações neste histórico.');
}

export function stockPage(root, data, page, refresh) {
  const allowed = stockKinds[page];
  const inventory = page === 'inventory';
  const title = { inventory: 'Movimentar estoque', distributions: 'Nova distribuição', returns: 'Nova devolução' }[page];
  const totals = data.products.map((product) => {
    const counts = productTotals(data, product.id);
    const general = data.inventory.find((row) => row.product_id === product.id)?.quantity ?? 0;
    const allocated = data.balances.filter((row) => row.product_id === product.id).reduce((total, row) => total + row.quantity, 0);
    return [e(product.name), number(general), number(allocated), number(counts.received), number(counts.distributed),
      number(counts.sold), number(counts.returned), number(product.minimum)];
  });
  root.innerHTML = (inventory ? section('Posição do estoque', grid(
    ['Produto', 'Disponível no estoque geral', 'Em posse dos vendedores', 'Adquirido', 'Distribuído', 'Vendido', 'Devolvido', 'Mínimo'], totals)) : '') +
    section(title, `<form class="form-grid panel-body">
      ${inventory ? select('kind', 'Operação', allowed.map((kind) => [kind, kinds[kind]]), 'ENTRADA', 'Selecione', true)
        : `<input type="hidden" name="kind" value="${allowed[0]}">`}
      <div data-seller></div><div class="wide line-list" data-lines></div>
      <div class="wide actions">${button('Adicionar produto', 'data-add', 'small')} <output data-total></output></div>
      ${textarea('notes', 'Observação / motivo')}
      <div class="form-actions"><button class="button primary" type="submit">Conferir operação</button></div>
    </form>`) + section('Histórico', movementHistory(data, { allowed })) + '<dialog></dialog>';

  const form = root.querySelector('form');
  const dialog = root.querySelector('dialog');
  const lines = form.querySelector('[data-lines]');
  const sellerField = form.querySelector('[data-seller]');
  const productOptions = () => {
    const kind = form.elements.kind.value;
    const seller = form.elements.seller?.value;
    return options(data.products.filter((product) => {
      if (kind === 'ENTRADA') return product.active;
      if (kind === 'AJUSTE_POSITIVO') return true;
      if (kind === 'DISTRIBUICAO' && !product.active) return false;
      const balance = seller && kind !== 'DISTRIBUICAO'
        ? data.balances.find((row) => row.seller_id === seller && row.product_id === product.id)
        : data.inventory.find((row) => row.product_id === product.id);
      return balance?.quantity > 0;
    })).map(([id, name]) => {
      const balance = seller && kind !== 'DISTRIBUICAO'
        ? data.balances.find((row) => row.seller_id === seller && row.product_id === id)
        : data.inventory.find((row) => row.product_id === id);
      return [id, `${name} · saldo ${number(balance?.quantity)}`];
    });
  };

  function updateTotal() {
    const total = [...lines.querySelectorAll('[name="quantity"]')].reduce((sum, field) => sum + Number(field.value), 0);
    form.querySelector('[data-total]').textContent = `${number(total)} unidades`;
    for (const remove of lines.querySelectorAll('[data-remove]')) remove.disabled = lines.children.length === 1;
    form.querySelector('[data-add]').disabled = lines.children.length >= 100;
  }

  function addLine(product = '', quantity = '') {
    const row = document.createElement('div');
    row.className = 'stock-line';
    row.innerHTML = select('product', 'Produto', productOptions(), product, 'Selecione', true) +
      input('quantity', 'Quantidade', 'number', quantity, 'required min="1" max="2147483647" step="1"') +
      button('Remover', 'data-remove', 'small');
    row.querySelector('[data-remove]').onclick = () => { row.remove(); updateTotal(); };
    lines.append(row);
    updateTotal();
  }

  function resetLines() { lines.replaceChildren(); addLine(); }

  function renderSeller() {
    const kind = form.elements.kind.value;
    sellerField.innerHTML = kind === 'ENTRADA' ? '' : select('seller', 'Vendedor',
      options(data.sellers.filter((seller) => kind !== 'DISTRIBUICAO' || seller.active)), '',
      inventory ? 'Estoque geral' : 'Selecione', !inventory);
    if (form.elements.seller) form.elements.seller.onchange = resetLines;
    form.elements.notes.required = kind.startsWith('AJUSTE');
    resetLines();
  }

  if (inventory) form.elements.kind.onchange = renderSeller;
  renderSeller();
  form.querySelector('[data-add]').onclick = () => addLine();
  form.oninput = updateTotal;
  let previousPayload;
  let requestId;
  form.onsubmit = (event) => {
    event.preventDefault();
    const fields = values(form);
    const items = [...lines.children].map((row) => ({
      product_id: row.querySelector('select').value, quantity: Number(row.querySelector('input').value),
    }));
    if (new Set(items.map((item) => item.product_id)).size !== items.length) {
      notice('Informe cada produto em uma única linha.', true);
      return;
    }
    const args = { p_kind: fields.kind, p_seller: fields.seller || null, p_items: items, p_notes: fields.notes };
    const fingerprint = JSON.stringify(args);
    if (fingerprint !== previousPayload) { requestId = crypto.randomUUID(); previousPayload = fingerprint; }
    dialog.innerHTML = `<h2>${e(kinds[fields.kind])}</h2>
      <p>${e(fields.seller ? label(data.sellers, fields.seller) : 'Estoque geral')}</p>
      ${grid(['Produto', 'Quantidade'], items.map((item) => [e(find(data.products, item.product_id)?.name), number(item.quantity)]))}
      <p><strong>${e(form.querySelector('[data-total]').textContent)}</strong></p>
      <div class="actions">${button('Voltar', 'data-back')}${button('Confirmar movimentação', 'data-confirm', 'primary')}</div>`;
    dialog.querySelector('[data-back]').onclick = () => dialog.close();
    dialog.querySelector('[data-confirm]').onclick = async (action) => {
      const trigger = action.currentTarget;
      trigger.disabled = true;
      const preventCancel = (cancel) => cancel.preventDefault();
      dialog.addEventListener('cancel', preventCancel);
      dialog.querySelector('[data-back]').disabled = true;
      try {
        await rpc('record_stock', { ...args, p_id: requestId });
        dialog.close();
        notice('Movimentação registrada.');
        await refresh();
      } catch (error) {
        notice(error.message, true);
      } finally {
        dialog.removeEventListener('cancel', preventCancel);
        dialog.querySelector('[data-back]').disabled = false;
        trigger.disabled = false;
      }
    };
    dialog.showModal();
  };
}
