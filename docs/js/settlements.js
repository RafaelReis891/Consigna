import { rpc } from './api.js';
import { button, cards, cents, date, dayKey, e, find, grid, input, label, money, notice, number, options, section, select, status, sumMoney } from './ui.js';

export function settlementBalance(settlement, payments) {
  const paid = sumMoney(payments.filter((item) => item.settlement_id === settlement.id && !item.reversed_at), 'amount');
  const outstanding = (cents(settlement.net) - cents(paid)) / 100;
  const state = settlement.reversed_at ? 'Estornado' : outstanding === 0 ? 'Pago' : paid ? 'Parcialmente pago' : 'Pendente';
  return { paid, outstanding, state };
}

export function commissionBalance(sales, settlements, payments) {
  const generated = sumMoney(sales.filter((sale) => !sale.reversal_id), 'fee');
  const paid = settlements.filter((item) => !item.reversed_at).reduce((total, settlement) => {
    const balance = settlementBalance(settlement, payments);
    return total + (balance.outstanding === 0 ? cents(settlement.fee)
      : Math.round(cents(settlement.fee) * cents(balance.paid) / cents(settlement.net)));
  }, 0);
  return { generated, paid: paid / 100, pending: (cents(generated) - paid) / 100 };
}

export function settlementsPage(root, data, admin, refresh) {
  const settlements = [...data.settlements].sort((a, b) => b.period.localeCompare(a.period) || b.created_at.localeCompare(a.created_at));
  const payments = [...data.payments].sort((a, b) => b.paid_on.localeCompare(a.paid_on));
  const fees = commissionBalance(data.sales, settlements, payments);
  root.innerHTML = (admin ? section('Prévia do fechamento', `<form class="form-grid panel-body" data-close-form>
    ${select('seller', 'Vendedor', options(data.sellers), '', 'Selecione', true)}
    ${input('period', 'Mês de referência', 'month', '', 'required')}
    <div class="form-actions"><button class="button primary" type="submit">Consultar período</button></div>
    <div class="wide" data-summary></div>
    </form>`) : cards([['Comissão gerada', money(fees.generated)], ['Comissão paga', money(fees.paid)], ['Comissão pendente', money(fees.pending)]])) +
    section('Fechamentos mensais', grid(['Período', ...(admin ? ['Vendedor'] : []), 'Unidades', 'Devoluções', 'Total vendido', 'Comissão',
      'Repasse', 'Recebido', 'Pendente', 'Situação', 'Ações'], settlements.map((item) => {
      const balance = settlementBalance(item, payments);
      return [e(item.period.slice(0, 7).split('-').reverse().join('/')), ...(admin ? [e(label(data.sellers, item.seller_id))] : []),
        number(item.units), number(item.returned), money(item.gross), money(item.fee), money(item.net), money(balance.paid),
        item.reversed_at ? '—' : money(balance.outstanding),
        status(balance.state, balance.state === 'Pago' ? 'good' : 'warn'),
        `<div class="actions">${button('Ver detalhes', `data-detail="${item.id}"`, 'small')}
          ${admin && !item.reversed_at && balance.outstanding > 0
            ? button('Registrar pagamento', `data-receive="${item.id}"`, 'small primary') : ''}</div>`];
    }))) + section('Histórico de pagamentos', grid(['Pagamento', 'Período', ...(admin ? ['Vendedor'] : []), 'Valor', 'Situação'],
    payments.map((item) => {
      const settlement = find(settlements, item.settlement_id);
      return [date(item.paid_on), e(settlement?.period.slice(0, 7).split('-').reverse().join('/')),
        ...(admin ? [e(label(data.sellers, settlement?.seller_id))] : []), money(item.amount),
        item.reversed_at ? `${status('Estornado', 'warn')} ${e(item.reversal_reason)}` : status('Recebido', 'good')];
    }))) + '<dialog></dialog>';

  const dialog = root.querySelector('dialog');
  async function execute(trigger, task, message) {
    const modalControls = dialog.open ? [...dialog.querySelectorAll('button, input')] : [trigger];
    const preventCancel = (event) => event.preventDefault();
    dialog.addEventListener('cancel', preventCancel);
    for (const control of modalControls) control.disabled = true;
    try {
      await task();
      if (dialog.open) dialog.close();
      notice(message);
      await refresh();
    } catch (error) {
      notice(error.message, true);
    } finally {
      dialog.removeEventListener('cancel', preventCancel);
      for (const control of modalControls) control.disabled = false;
    }
  }

  function openSettlement(id, focusPayment = false) {
    const item = find(settlements, id);
    const balance = settlementBalance(item, payments);
    const relatedPayments = payments.filter((payment) => payment.settlement_id === item.id);
    const saleIds = new Set(data.settlementItems.filter((link) => link.settlement_id === item.id).map((link) => link.sale_id));
    const included = data.sales.filter((sale) => saleIds.has(sale.id));
    dialog.innerHTML = `<h2>Fechamento de ${e(item.period.slice(0, 7).split('-').reverse().join('/'))}</h2>
      <p>Registrado em ${date(item.created_at)} · ${e(balance.state)}${item.reversal_reason ? ` · ${e(item.reversal_reason)}` : ''}</p>
      ${!item.reversed_at ? `<p>Saldo pendente <strong>${money(balance.outstanding)}</strong></p>` : ''}
      ${admin && !item.reversed_at && balance.outstanding > 0 ? `<h3>Registrar pagamento</h3>
        <form class="form-grid" data-pay>
          ${input('amount', 'Valor recebido (R$)', 'number', '',
            `required min="0.01" step="0.01" max="${balance.outstanding}"`)}
          ${input('paid_on', 'Data do pagamento', 'date', dayKey(), 'required')}
          <div class="form-actions"><button class="button primary" type="submit">Registrar pagamento</button></div>
        </form>
        <p>Em caso de pagamento parcial, informe apenas o valor que recebeu. O restante fica pendente.</p>` : ''}
      <h3>Vendas incluídas</h3>
      ${grid(['Venda', 'Produto', 'Quantidade', 'Total', 'Comissão'], included.map((sale) =>
        [date(sale.sold_at), e(label(data.products, sale.product_id)), number(sale.quantity), money(sale.gross), money(sale.fee)]))}
      <h3>Pagamentos</h3>
      ${grid(['Data', 'Valor', 'Situação', ...(admin ? ['Ação'] : [])], relatedPayments.map((payment) =>
        [date(payment.paid_on), money(payment.amount), payment.reversed_at ? `Estornado · ${e(payment.reversal_reason)}` : 'Recebido',
          ...(admin ? [!payment.reversed_at ? button('Estornar', `data-payment="${payment.id}"`, 'small') : '—'] : [])]))}
      <div class="actions dialog-actions">${button('Fechar', 'data-dismiss')}
      ${admin && !item.reversed_at ? button('Estornar fechamento', 'data-reverse', 'danger') : ''}</div>`;
    dialog.querySelector('[data-dismiss]').onclick = () => dialog.close();
    const reverse = (target, type, id) => {
      const reason = prompt('Informe o motivo do estorno.');
      if (!reason?.trim() || !confirm('Confirmar este estorno?')) return;
      return execute(target, () => rpc('reverse_finance', { p_type: type, p_id: id, p_reason: reason }), 'Estorno registrado.');
    };
    if (dialog.querySelector('[data-reverse]')) dialog.querySelector('[data-reverse]').onclick =
      (event) => reverse(event.currentTarget, 'settlement', item.id);
    for (const control of dialog.querySelectorAll('[data-payment]')) control.onclick = () => reverse(control, 'payment', control.dataset.payment);
    const payForm = dialog.querySelector('[data-pay]');
    let priorPayment;
    let paymentId;
    if (payForm) payForm.onsubmit = (event) => {
      event.preventDefault();
      const args = { p_settlement: item.id, p_amount: payForm.elements.amount.value, p_paid_on: payForm.elements.paid_on.value };
      if (!confirm(`Confirmar recebimento de ${money(args.p_amount)}?`)) return;
      const fingerprint = JSON.stringify(args);
      if (fingerprint !== priorPayment) { paymentId = crypto.randomUUID(); priorPayment = fingerprint; }
      return execute(payForm.querySelector('[type="submit"]'), () =>
        rpc('record_payment', { p_id: paymentId, ...args }), 'Pagamento registrado.');
    };
    dialog.showModal();
    if (focusPayment) payForm?.elements.amount.focus();
  }

  for (const trigger of root.querySelectorAll('[data-detail]')) {
    trigger.onclick = () => openSettlement(trigger.dataset.detail);
  }
  for (const trigger of root.querySelectorAll('[data-receive]')) {
    trigger.onclick = () => openSettlement(trigger.dataset.receive, true);
  }

  if (!admin) return;
  const form = root.querySelector('[data-close-form]');
  const summary = form.querySelector('[data-summary]');
  form.oninput = (event) => { if (!summary.contains(event.target)) summary.innerHTML = ''; };
  form.onsubmit = async (event) => {
    event.preventDefault();
    const args = { p_seller: form.elements.seller.value, p_period: `${form.elements.period.value}-01` };
    const controls = [...form.elements];
    summary.innerHTML = '';
    for (const field of controls) field.disabled = true;
    try {
      const existing = settlements.find((item) => item.seller_id === args.p_seller && item.period === args.p_period && !item.reversed_at);
      if (existing) {
        const balance = settlementBalance(existing, payments);
        summary.innerHTML = cards([['Vendido', money(existing.gross)], ['Comissão', money(existing.fee)],
          ['Devoluções', number(existing.returned)], ['Já recebido', money(balance.paid)], ['Saldo pendente', money(balance.outstanding)]]) +
          button(balance.outstanding > 0 ? 'Registrar pagamento' : 'Ver detalhes', 'data-open-settlement', 'primary');
        summary.querySelector('[data-open-settlement]').onclick = () => openSettlement(existing.id, balance.outstanding > 0);
        return;
      }
      const preview = await rpc('settlement_preview', args);
      const periodEnded = args.p_period.slice(0, 7) < dayKey().slice(0, 7);
      const eligible = preview.units > 0 && periodEnded;
      summary.innerHTML = cards([['Unidades vendidas', number(preview.units)], ['Vendas', money(preview.gross)],
        ['Comissão', money(preview.fee)], ['Repasse', money(preview.net)], ['Devoluções', number(preview.returned)],
        ['Recebido no fechamento', money(0)], ['Saldo pendente', money(preview.net)]]) +
        (eligible ? `${Number(preview.net) > 0 ? `<p class="closing-payment">Se ainda não recebeu, deixe o valor em branco. Ao confirmar, o repasse fica pendente.</p>
          <div class="form-grid closing-payment">
          ${input('initial_payment', 'Valor já recebido (opcional)', 'number', '', `min="0.01" max="${e(preview.net)}" step="0.01"`)}
          ${input('paid_on', 'Data do recebimento', 'date', dayKey())}</div>` : ''}
          ${button('Confirmar fechamento', 'data-confirm-close', 'primary')}`
          : `<p class="muted">${periodEnded
            ? 'Este vendedor não tem vendas registradas disponíveis para fechar neste mês.'
            : 'O fechamento ficará disponível depois que o mês terminar.'}</p>`);
      const close = summary.querySelector('[data-confirm-close]');
      let lastPayment;
      let id;
      if (close) close.onclick = () => {
        const initial = form.elements.initial_payment;
        const paidOn = form.elements.paid_on;
        if (initial?.value && (!initial.reportValidity() || !paidOn.value)) {
          if (!paidOn.value) notice('Informe a data do recebimento.', true);
          return;
        }
        if (!confirm('Confirmar a consolidação das vendas deste mês?')) return;
        const payment = { p_initial_payment: initial?.value || null, p_paid_on: initial?.value ? paidOn.value : null };
        const fingerprint = JSON.stringify(payment);
        if (fingerprint !== lastPayment) { id = crypto.randomUUID(); lastPayment = fingerprint; }
        const fields = [...form.elements].filter((field) => field !== close);
        for (const field of fields) field.disabled = true;
        return execute(close, () => rpc('close_settlement', { p_id: id, ...args, ...payment, p_preview: preview }), 'Fechamento registrado.')
          .finally(() => { for (const field of fields) field.disabled = false; });
      };
    } catch (error) {
      notice(error.message, true);
    } finally {
      for (const field of controls) field.disabled = false;
    }
  };
}
