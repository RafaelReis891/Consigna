import { client, unwrap } from './api.js';
import { button, e, find, grid, input, money, notice, options, productCell, section, select, status, textarea, values } from './ui.js';

const fields = {
  suppliers: [['name', 'Nome ou razão social', 'text', 'required'], ['document', 'CPF ou CNPJ'], ['phone', 'Telefone', 'tel'],
    ['email', 'E-mail', 'email'], ['address', 'Endereço'], ['notes', 'Observações', 'textarea']],
  sellers: [['name', 'Nome completo', 'text', 'required'], ['document', 'CPF'], ['phone', 'Telefone', 'tel'],
    ['email', 'E-mail de acesso', 'email', 'required'], ['address', 'Endereço'], ['notes', 'Observações', 'textarea']],
  products: [['name', 'Nome do produto', 'text', 'required'], ['sku', 'Código / SKU', 'text', 'required'], ['category', 'Categoria'],
    ['supplier_id', 'Fornecedor', 'supplier'], ['description', 'Descrição', 'textarea'], ['photo_url', 'URL HTTPS da foto', 'url', 'pattern="https://.+"'],
    ['cost', 'Custo de aquisição (R$)', 'number', 'required min="0" step="0.01"'], ['price', 'Preço de venda (R$)', 'number', 'required min="0" step="0.01"'],
    ['commission', 'Comissão (%)', 'number', 'required min="0" max="100" step="0.01"'], ['minimum', 'Estoque mínimo', 'number', 'required min="0" step="1"']],
};
const singular = { products: 'produto', suppliers: 'fornecedor', sellers: 'vendedor' };
const titles = { products: 'Catálogo de produtos', suppliers: 'Fornecedores cadastrados', sellers: 'Vendedores cadastrados' };

export function catalog(root, data, kind, refresh, inspectSeller) {
  const isProduct = kind === 'products';
  const isSeller = kind === 'sellers';
  const rows = [...data[kind]].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const state = (row) => status(row.active ? 'Ativo' : 'Inativo', row.active ? 'good' : 'neutral');
  const actions = (row) => `<div class="actions">${button('Editar', `data-edit="${row.id}"`, 'small')}
    ${isSeller ? button('Movimentações', `data-inspect="${row.id}"`, 'small') : ''}
    ${isSeller && row.active && !row.user_id ? button('Convidar', `data-invite="${row.id}"`, 'small primary') : ''}</div>`;
  const headings = isProduct ? ['Produto', 'Categoria', 'Fornecedor', 'Custo', 'Venda', 'Comissão', 'Status', 'Ações']
    : [isSeller ? 'Vendedor' : 'Fornecedor', 'Documento', 'Telefone', 'E-mail', 'Status', ...(isSeller ? ['Acesso'] : []), 'Ações'];
  const display = rows.map((row) => isProduct
    ? [productCell(row), e(row.category || '—'), e(find(data.suppliers, row.supplier_id)?.name ?? '—'), money(row.cost),
      money(row.price), `${e(row.commission)}%`, state(row), actions(row)]
    : [e(row.name), e(row.document || '—'), e(row.phone || '—'), e(row.email || '—'), state(row),
      ...(isSeller ? [row.user_id ? (row.active ? 'Vinculado' : 'Bloqueado') : 'Sem convite'] : []), actions(row)]);

  root.innerHTML = section(titles[kind], grid(headings, display, `Cadastre seu primeiro ${singular[kind]} para começar.`),
    button(`Cadastrar ${singular[kind]}`, 'data-edit=""', 'primary')) + '<dialog></dialog>';

  const dialog = root.querySelector('dialog');
  for (const trigger of root.querySelectorAll('[data-edit]')) {
    trigger.onclick = () => {
      const row = find(rows, trigger.dataset.edit);
      dialog.innerHTML = `<h2>${row ? 'Editar' : 'Cadastrar'} ${singular[kind]}</h2><form class="form-grid">
        ${fields[kind].map(([key, title, type, attrs]) => {
          const value = row?.[key] ?? (key === 'minimum' ? 0 : '');
          if (type === 'supplier') return select(key, title, options(data.suppliers.filter((supplier) => supplier.active || supplier.id === value)), value, 'Sem fornecedor');
          if (type === 'textarea') return textarea(key, title, value);
          return input(key, title, type, value, key === 'email' && row?.user_id ? 'readonly' : attrs);
        }).join('')}
        ${select('active', 'Status', [['true', 'Ativo'], ['false', 'Inativo']], String(row?.active ?? true), 'Selecione', true)}
        <div class="actions form-actions">${button('Cancelar', 'data-close')}<button class="button primary">Salvar</button></div>
      </form>`;
      dialog.querySelector('[data-close]').onclick = () => dialog.close();
      dialog.querySelector('form').onsubmit = async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const payload = values(form);
        for (const key of Object.keys(payload)) payload[key] = payload[key].trim() || null;
        payload.active = payload.active === 'true';
        if (payload.email) payload.email = payload.email.toLowerCase();
        if (row?.active && !payload.active && !confirm(`Inativar este ${singular[kind]}?`)) return;
        const submit = form.querySelector('[type="submit"], button:not([type])');
        submit.disabled = true;
        try {
          const target = client.from(kind);
          await unwrap(row ? target.update(payload).eq('id', row.id).select('id').single() : target.insert(payload).select('id').single());
          dialog.close();
          notice('Cadastro salvo.');
          await refresh();
        } catch (error) {
          notice(error.message, true);
        } finally {
          submit.disabled = false;
        }
      };
      dialog.showModal();
    };
  }
  for (const trigger of root.querySelectorAll('[data-inspect]')) trigger.onclick = () => inspectSeller(trigger.dataset.inspect);
  for (const trigger of root.querySelectorAll('[data-invite]')) {
    trigger.onclick = async () => {
      const row = find(rows, trigger.dataset.invite);
      if (!confirm(`Enviar convite de acesso para ${row.email}?`)) return;
      trigger.disabled = true;
      try {
        const { error } = await client.functions.invoke('invite-seller', { body: { sellerId: row.id } });
        if (error) {
          const response = await error.context?.json().catch(() => null);
          throw new Error(response?.error ?? error.message);
        }
        notice('Acesso vinculado. O vendedor pode usar o convite ou a recuperação de senha.');
        await refresh();
      } catch (error) {
        notice(error.message, true);
      } finally {
        trigger.disabled = false;
      }
    };
  }
}
