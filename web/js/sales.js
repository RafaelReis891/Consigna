import { rpc } from './api.js';
import { button, cards, cents, date, dateTime, dayKey, e, find, grid, input, label, money, notice, number, options, range, section, select, status } from './ui.js';

export function salesTable(data, rows, admin, actions = false) {
  return grid(['Data da venda', ...(admin ? ['Vendedor'] : []), 'Produto', 'Unidades', 'Total', 'Comissão', 'Repasse', 'Situação', ...(actions ? ['Ações'] : [])],
    [...rows].sort((a, b) => b.sold_at.localeCompare(a.sold_at)).map((sale) => {
      const reversal = find(data.operations, sale.reversal_id);
      const closed = data.settlementItems.some((item) => item.sale_id === sale.id && !item.released_at);
      return [date(sale.sold_at), ...(admin ? [e(label(data.sellers, sale.seller_id))] : []),
        e(label(data.products, sale.product_id)), number(sale.quantity), money(sale.gross), money(sale.fee), money(sale.net),
        sale.reversal_id ? `${status('Estornada', 'warn')} <small>${e(reversal?.notes)}</small>` : status(closed ? 'Fechada' : 'Registrada', 'good'),
        ...(actions ? [!sale.reversal_id && !closed ? button('Estornar', `data-reverse="${sale.id}"`, 'small') : '—'] : [])];
    }), 'Nenhuma venda no período selecionado.');
}

export function salesPage(root, data, admin, refresh) {
  root.innerHTML = (admin ? section('Registrar venda', `<form class="form-grid panel-body" data-sale>
    ${select('seller', 'Vendedor', options(data.sellers.filter((item) => item.active)), '', 'Selecione', true)}
    <div data-product></div>
    ${input('quantity', 'Quantidade', 'number', 1, 'required min="1" step="1"')}
    ${input('sold_at', 'Data e hora da venda (Brasília)', 'datetime-local', dateTime(), 'required')}
    <div class="wide" data-preview></div>
    <div class="form-actions"><button class="button primary" type="submit">Registrar venda</button></div></form>`) : '') +
    section(admin ? 'Histórico de vendas' : 'Minhas vendas', `<form class="filters" data-filter>
      ${input('from', 'De', 'date')}${input('to', 'Até', 'date')}
      ${admin ? select('seller', 'Vendedor', options(data.sellers), '', 'Todos') : ''}
    </form><div data-results></div>`);

  const filter = root.querySelector('[data-filter]');
  function renderSales() {
    const rows = data.sales.filter((sale) => range(sale.sold_at, filter.elements.from.value, filter.elements.to.value)
      && (!filter.elements.seller?.value || filter.elements.seller.value === sale.seller_id));
    root.querySelector('[data-results]').innerHTML = salesTable(data, rows, admin, admin);
    for (const trigger of root.querySelectorAll('[data-reverse]')) {
      trigger.onclick = async () => {
        const reason = prompt('Informe o motivo do estorno da venda.');
        if (!reason?.trim() || !confirm('Confirmar estorno e devolver as unidades ao estoque do vendedor?')) return;
        trigger.disabled = true;
        try {
          await rpc('reverse_sale', { p_id: crypto.randomUUID(), p_sale: trigger.dataset.reverse, p_reason: reason });
          notice('Venda estornada.');
          await refresh();
        } catch (error) {
          notice(error.message, true);
        } finally {
          trigger.disabled = false;
        }
      };
    }
  }
  filter.oninput = renderSales;
  filter.onsubmit = (event) => event.preventDefault();
  renderSales();
  if (!admin) return;

  const form = root.querySelector('[data-sale]');
  const preview = form.querySelector('[data-preview]');
  const submit = form.querySelector('[type="submit"]');
  const balance = () => data.balances.find((row) => row.seller_id === form.elements.seller.value && row.product_id === form.elements.product.value);
  function showPreview() {
    const product = find(data.products, form.elements.product.value);
    const quantity = Number(form.elements.quantity.value);
    const available = balance()?.quantity ?? 0;
    form.elements.quantity.max = available || 1;
    submit.disabled = !product || !Number.isInteger(quantity) || quantity < 1 || quantity > available;
    if (!product) { preview.innerHTML = ''; return; }
    const gross = cents(product.price) * quantity;
    const fee = Math.round(gross * cents(product.commission) / 10000);
    preview.innerHTML = cards([['Preço unitário', money(product.price)], ['Comissão', `${number(product.commission)}%`],
      ['Total da venda', money(gross / 100)], ['Comissão gerada', money(fee / 100)], ['Repasse', money((gross - fee) / 100)]]);
  }
  function productsForSeller() {
    const items = data.balances.filter((row) => row.seller_id === form.elements.seller.value && row.quantity > 0)
      .map((row) => ({ id: row.product_id, name: `${label(data.products, row.product_id)} · saldo ${number(row.quantity)}` }));
    form.querySelector('[data-product]').innerHTML = select('product', 'Produto', options(items), '',
      items.length ? 'Selecione' : 'Sem produtos disponíveis', true);
    showPreview();
  }
  form.elements.seller.onchange = productsForSeller;
  form.oninput = showPreview;
  productsForSeller();
  let previousPayload;
  let requestId;
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!confirm('Confirmar a venda e a saída do estoque do vendedor?')) return;
    const product = find(data.products, form.elements.product.value);
    const args = {
      p_seller: form.elements.seller.value, p_product: form.elements.product.value,
      p_quantity: Number(form.elements.quantity.value), p_sold_at: `${form.elements.sold_at.value}:00-03:00`,
      p_unit_price: product.price, p_commission_rate: product.commission,
    };
    const fingerprint = JSON.stringify(args);
    if (fingerprint !== previousPayload) { requestId = crypto.randomUUID(); previousPayload = fingerprint; }
    const fields = [...form.elements];
    for (const field of fields) field.disabled = true;
    try {
      await rpc('record_sale', { ...args, p_id: requestId });
      notice('Venda registrada.');
      await refresh();
    } catch (error) {
      notice(error.message, true);
    } finally {
      for (const field of fields) field.disabled = false;
      showPreview();
    }
  };
}
