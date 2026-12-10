import { settlementBalance } from './settlements.js';
import { productTotals } from './stock.js';
import { button, cards, cents, e, find, grid, input, label, money, number, options, range, section, select, sum, sumMoney, values } from './ui.js';

function paymentAllocation(data) {
  const sales = new Map(data.sales.map((sale) => [sale.id, sale]));
  const result = new Map();
  for (const close of data.settlements.filter((item) => !item.reversed_at)) {
    const items = data.settlementItems.filter((entry) => entry.settlement_id === close.id && !entry.released_at)
      .map((entry) => sales.get(entry.sale_id)).filter(Boolean).sort((a, b) => a.id.localeCompare(b.id));
    const { paid } = settlementBalance(close, data.payments);
    const received = BigInt(cents(paid));
    const net = BigInt(cents(close.net));
    const fee = BigInt(cents(close.fee));
    let totalNet = 0n;
    let totalFee = 0n;
    let previousPaid = 0n;
    let previousFee = 0n;
    for (const sale of items) {
      totalNet += BigInt(cents(sale.net));
      totalFee += BigInt(cents(sale.fee));
      const allocated = net ? totalNet * received / net : 0n;
      const allocatedFee = net && fee ? (totalFee * received + net / 2n) / net : totalFee;
      result.set(sale.id, { paid: Number(allocated - previousPaid), fee: Number(allocatedFee - previousFee) });
      previousPaid = allocated;
      previousFee = allocatedFee;
    }
  }
  return result;
}

function exportCsv(sections) {
  const csvCell = (value) => {
    const text = String(value ?? '');
    const safe = /^[\s\u0000-\u001f]*[=+@-]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const csv = sections.map(({ title, headers, rows }) =>
    [[title], headers, ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n')).join('\r\n\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: 'relatorio-consignacao.csv' });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function reportsPage(root, data) {
  const allocations = paymentAllocation(data);
  root.innerHTML = section('Filtros do relatório', `<form class="filters">
    ${input('from', 'De', 'date')}${input('to', 'Até', 'date')}
    ${select('seller', 'Vendedor', options(data.sellers), '', 'Todos')}
    ${select('product', 'Produto', options(data.products), '', 'Todos')}
    </form>`, `<div class="actions">${button('Excel (CSV)', 'data-csv')}${button('Imprimir / PDF', 'data-print', 'primary')}</div>`) + '<div data-report></div>';
  const form = root.querySelector('form');
  let exports = [];
  function render() {
    const { from, to, seller, product } = values(form);
    const sales = data.sales.filter((sale) => !sale.reversal_id && range(sale.sold_at, from, to)
      && (!seller || sale.seller_id === seller) && (!product || sale.product_id === product));
    const products = data.products.filter((item) => !product || item.id === product);
    const sellers = data.sellers.filter((item) => !seller || item.id === seller);
    const balanceRows = data.balances.filter((item) => (!seller || item.seller_id === seller) &&
      (!product || item.product_id === product));
    const general = seller ? '—' : number(sum(data.inventory.filter((item) => !product || item.product_id === product), 'quantity'));
    const total = (rows) => {
      const net = sumMoney(rows, 'net');
      const paid = rows.reduce((count, sale) => count + (allocations.get(sale.id)?.paid ?? 0), 0);
      const fee = rows.reduce((count, sale) => count + (allocations.get(sale.id)?.fee ?? 0), 0);
      return { paid: paid / 100, outstanding: (cents(net) - paid) / 100, fee: fee / 100 };
    };
    const totals = total(sales);
    const indicators = [['Total vendido', money(sumMoney(sales, 'gross'))], ['Comissões geradas', money(sumMoney(sales, 'fee'))],
      ['Recebido das vendas filtradas', money(totals.paid)], ['Repasse pendente', money(totals.outstanding)],
      ['Unidades no estoque geral', general], ['Unidades em consignação', number(sum(balanceRows, 'quantity'))]];
    const sellerHeaders = ['Vendedor', 'Unidades vendidas', 'Total vendido', 'Comissão gerada', 'Comissão paga', 'Recebido', 'Repasse pendente', 'Estoque atual'];
    const sellerRows = sellers.map((item) => {
      const selected = sales.filter((sale) => sale.seller_id === item.id);
      const result = total(selected);
      return [item.name, number(sum(selected, 'quantity')), money(sumMoney(selected, 'gross')), money(sumMoney(selected, 'fee')), money(result.fee),
        money(result.paid), money(result.outstanding), number(sum(balanceRows.filter((row) => row.seller_id === item.id), 'quantity'))];
    });
    const productHeaders = ['Produto', 'Adquirido', 'Distribuído', 'Vendido', 'Devolvido', 'Saldo geral', 'Vendedores com saldo atual'];
    const productRows = products.map((item) => {
      const totals = productTotals(data, item.id, from, to, range, seller);
      const holders = balanceRows.filter((row) => row.product_id === item.id && row.quantity > 0);
      return [item.name, seller ? '—' : number(totals.received), number(totals.distributed), number(totals.sold), number(totals.returned),
        seller ? '—' : number(data.inventory.find((row) => row.product_id === item.id)?.quantity ?? 0),
        holders.map((row) => `${label(data.sellers, row.seller_id)} (${number(row.quantity)})`).join(', ') || '—'];
    });
    const context = [from || to ? `Período ${from || 'sem início'} a ${to || 'sem fim'}` : 'Todos os períodos',
      seller ? find(data.sellers, seller)?.name : 'Todos os vendedores', product ? find(data.products, product)?.name : 'Todos os produtos'].join(' · ');
    exports = [
      { title: 'Visão geral', headers: ['Indicador', 'Total'], rows: indicators },
      { title: 'Por vendedor', headers: sellerHeaders, rows: sellerRows },
      { title: 'Por produto', headers: productHeaders, rows: productRows },
    ];
    root.querySelector('[data-report]').innerHTML = `<p class="report-context">${e(context)}</p>` + cards(indicators) +
      section('Por vendedor', grid(sellerHeaders, sellerRows.map((row) => row.map(e)))) +
      section('Por produto', grid(productHeaders, productRows.map((row) => row.map(e))));
  }
  form.onsubmit = (event) => event.preventDefault();
  form.oninput = render;
  root.querySelector('[data-csv]').onclick = () => exportCsv(exports);
  root.querySelector('[data-print]').onclick = () => window.print();
  render();
}
