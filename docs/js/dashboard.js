import { salesTable } from './sales.js';
import { commissionBalance } from './settlements.js';
import { movementHistory, productTotals } from './stock.js';
import { cards, date, dayKey, e, empty, find, grid, money, number, productCell, section, status, sum, sumMoney } from './ui.js';

function chart(sales) {
  const data = new Map();
  const current = new Date(`${dayKey().slice(0, 7)}-01T12:00:00Z`);
  for (let index = 5; index >= 0; index--) {
    const point = new Date(current);
    point.setUTCMonth(point.getUTCMonth() - index);
    data.set(point.toISOString().slice(0, 7), []);
  }
  for (const sale of sales) data.get(dayKey(sale.sold_at).slice(0, 7))?.push(sale);
  const series = [...data].map(([key, entries]) => [key, sumMoney(entries, 'gross')]);
  const maximum = Math.max(...series.map(([, value]) => value));
  if (!maximum) return empty('O gráfico será exibido quando houver vendas nos últimos seis meses.');
  return `<div class="chart">${series.map(([key, value]) => {
    const month = new Intl.DateTimeFormat('pt-BR', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(`${key}-01T12:00:00Z`));
    return `<div class="chart-row"><span>${e(month)}</span>
      <meter value="${value}" min="0" max="${maximum}" aria-label="${e(month)}"></meter><strong>${money(value)}</strong></div>`;
  }).join('')}</div>`;
}

export function dashboard(root, data, admin) {
  const month = dayKey().slice(0, 7);
  const valid = data.sales.filter((sale) => !sale.reversal_id);
  const monthly = valid.filter((sale) => dayKey(sale.sold_at).startsWith(month));
  const stock = data.balances.filter((row) => row.quantity > 0);
  const payments = data.payments.filter((payment) => !payment.reversed_at);
  const fees = commissionBalance(valid, data.settlements, payments);
  const lastClosing = data.settlements.filter((item) => !item.reversed_at).sort((a, b) => b.period.localeCompare(a.period))[0];
  const fee = money(sumMoney(monthly, 'fee'));

  const metrics = admin ? [
    ['Vendas do mês', money(sumMoney(monthly, 'gross')), `${number(sum(monthly, 'quantity'))} unidades vendidas`],
    ['Comissões do mês', fee],
    ['Recebimentos do mês', money(sumMoney(payments.filter((payment) => payment.paid_on.startsWith(month)), 'amount'))],
    ['Estoque geral', number(sum(data.inventory, 'quantity')), 'Unidades disponíveis'],
    ['Em consignação', number(sum(stock, 'quantity')), 'Unidades com vendedores'],
  ] : [
    ['Produtos em posse', number(stock.length)],
    ['Unidades disponíveis', number(sum(stock, 'quantity'))],
    ['Unidades vendidas no mês', number(sum(monthly, 'quantity'))],
    ['Vendas do mês', money(sumMoney(monthly, 'gross'))],
    ['Comissão do mês', fee],
    ['Comissão pendente', money(fees.pending)],
    ['Último fechamento', lastClosing ? lastClosing.period.slice(0, 7).split('-').reverse().join('/') : '—'],
  ];

  const low = data.products.filter((product) => product.active && product.minimum > 0 &&
    (data.inventory.find((row) => row.product_id === product.id)?.quantity ?? 0) <= product.minimum);
  root.innerHTML = cards(metrics) + `<div class="dashboard-columns">
    ${section('Vendas nos últimos seis meses', chart(valid))}
    ${admin ? section('Estoque no mínimo', grid(['Produto', 'Saldo', 'Mínimo'], low.map((product) =>
      [productCell(product), status(number(data.inventory.find((row) => row.product_id === product.id)?.quantity), 'warn'), number(product.minimum)]),
      'Nenhum produto atingiu o mínimo.'))
      : section('Produtos disponíveis', grid(['Produto', 'Unidades'], stock.slice(0, 6).map((row) =>
        [productCell(find(data.products, row.product_id)), number(row.quantity)]), 'Nenhum produto disponível.'))}
    </div>` + section('Vendas recentes', salesTable(data, [...data.sales].sort((a, b) => b.sold_at.localeCompare(a.sold_at)).slice(0, 8), admin));
}

export function sellerStock(root, data, admin = false, sellerId = data.sellers[0]?.id) {
  const rows = data.balances.filter((item) => item.seller_id === sellerId);
  const seller = find(data.sellers, sellerId);
  const sales = data.sales.filter((item) => item.seller_id === sellerId);
  root.innerHTML = section(admin ? `Estoque de ${seller?.name ?? 'vendedor'}` : 'Produtos recebidos',
    grid(['Produto', 'Recebido', 'Vendido', 'Devolvido', 'Saldo atual', 'Preço', 'Comissão', 'Comissão por unidade'], rows.map((item) => {
      const product = find(data.products, item.product_id);
      const counts = productTotals(data, item.product_id, '', '', () => true, sellerId);
      return [productCell(product), number(counts.distributed), number(counts.sold), number(counts.returned), number(item.quantity),
        money(product?.price), `${number(product?.commission)}%`, money(Number(product?.price ?? 0) * Number(product?.commission ?? 0) / 100)];
    }), 'Ainda não há produtos recebidos.')) +
    (admin ? section('Vendas do vendedor', salesTable(data, sales, true)) : '') +
    section(admin ? 'Movimentações do vendedor' : 'Distribuições e devoluções',
      movementHistory(data, { admin, sellerId, allowed: admin ? undefined : ['DISTRIBUICAO', 'DEVOLUCAO'] }));
}
