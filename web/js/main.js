import { client, connect, loadData, unwrap } from './api.js';
import { authFrame, login, setPassword } from './auth.js';
import { catalog } from './catalog.js';
import { dashboard, sellerStock } from './dashboard.js';
import { reportsPage } from './reports.js';
import { salesPage } from './sales.js';
import { settlementsPage } from './settlements.js';
import { stockPage } from './stock.js';
import { button, e, label, notice } from './ui.js';

const root = document.querySelector('#app');
const menus = {
  admin: [
    ['Visão geral', [['home', 'Painel'], ['reports', 'Relatórios']]],
    ['Cadastros', [['products', 'Produtos'], ['suppliers', 'Fornecedores'], ['sellers', 'Vendedores']]],
    ['Operações', [['inventory', 'Estoque'], ['distributions', 'Distribuições'], ['sales', 'Vendas'], ['returns', 'Devoluções']]],
    ['Financeiro', [['settlements', 'Acertos mensais']]],
  ],
  seller: [['Minha conta', [['home', 'Painel'], ['my-stock', 'Meu estoque'], ['sales', 'Minhas vendas'], ['settlements', 'Minhas comissões']]]],
};
const summaries = {
  admin: { home: 'Acompanhe vendas, recebimentos e estoque.', inventory: 'Controle o estoque geral e os saldos em consignação.',
    sales: 'Registre vendas e acompanhe o histórico.', settlements: 'Consolide vendas por mês e registre os recebimentos.' },
  seller: { home: 'Acompanhe suas vendas, seus produtos e suas comissões.', 'my-stock': 'Consulte seus produtos e movimentações.' },
};
const callback = new URL(location.href);
let passwordMode = callback.searchParams.get('modo') === 'senha';
const callbackError = new URLSearchParams(callback.hash.slice(1)).has('error') || callback.searchParams.has('error');
let account = null;
let role;
let data;
let page = 'home';
let inspectedSeller;
let generation = 0;
let refreshTask;
let initialized = false;

const loading = () => { root.innerHTML = authFrame('<p role="status">Carregando informações…</p>'); };

async function refresh({ background = false } = {}) {
  if (refreshTask) return refreshTask;
  const current = generation;
  const profileRole = role;
  refreshTask = loadData(profileRole === 'admin').then((next) => {
    if (generation !== current) return;
    if (profileRole === 'seller' && !next.sellers.length) {
      showBlocked();
      return;
    }
    data = next;
    if (!background || page === 'home') render();
  }).catch((error) => {
    if (generation !== current || background) return;
    notice(error.message, true);
    if (!data) {
      root.innerHTML = authFrame(`<h1>Falha ao carregar</h1><p>${e(error.message)}</p><div class="actions">
        ${button('Tentar novamente', 'data-retry')}${button('Sair', 'data-logout')}</div>`);
      root.querySelector('[data-retry]').onclick = () => { loading(); void refresh(); };
      root.querySelector('[data-logout]').onclick = logout;
    }
  }).finally(() => { if (current === generation) refreshTask = null; });
  return refreshTask;
}

function showBlocked() {
  data = null;
  root.innerHTML = authFrame(`<h1>Acesso indisponível</h1><p>O cadastro ainda precisa ser vinculado ou está inativo. Fale com o administrador.</p>
    ${button('Sair', 'data-logout')}`);
  root.querySelector('[data-logout]').onclick = logout;
}

async function logout() {
  try { await unwrap(client.auth.signOut({ scope: 'local' })); } catch (error) { notice(error.message, true); }
}

async function sessionChanged(session) {
  const id = session?.user.id ?? null;
  if (initialized && account === id) return;
  initialized = true;
  const current = ++generation;
  account = id;
  refreshTask = null;
  data = null;
  role = undefined;
  page = 'home';
  if (!id) {
    const message = callbackError || passwordMode ? 'O link está inválido ou expirou. Solicite outro em “Esqueci minha senha”.' : '';
    clearCallback();
    login(root, message);
    return;
  }
  if (passwordMode && !callbackError) {
    setPassword(root, async () => { clearCallback(); initialized = false; await sessionChanged(session); });
    return;
  }
  clearCallback();
  loading();
  try {
    const profile = await unwrap(client.from('profiles').select('role').eq('id', id).maybeSingle());
    if (current !== generation) return;
    if (!profile) { showBlocked(); return; }
    role = profile.role;
    await refresh();
  } catch (error) {
    if (current !== generation) return;
    showBlocked();
    notice(error.message, true);
  }
}

function clearCallback() {
  if (passwordMode || callbackError) history.replaceState(null, '', location.pathname);
  passwordMode = false;
}

function render() {
  const admin = role === 'admin';
  const menu = menus[role];
  const title = page === 'seller-detail' ? label(data.sellers, inspectedSeller)
    : menu.flatMap(([, links]) => links).find(([id]) => id === page)[1];
  const subheading = summaries[role][page];
  root.innerHTML = `<div class="shell">
    <aside class="sidebar" id="sidebar"><div class="brand"><img class="brand-mark" src="./logo.png" alt="" width="48" height="48">
      <div><strong>Consigna</strong><small>${admin ? 'Administração' : 'Vendedor'}</small></div></div>
      <nav aria-label="Menu principal">${menu.map(([group, links]) => `<div class="nav-group"><span>${group}</span>
        ${links.map(([id, name]) => `<button type="button" data-page="${id}" ${id === page ? 'aria-current="page"' : ''}>${name}</button>`).join('')}</div>`).join('')}</nav>
      <div class="account"><div><strong>${e(admin ? 'Administrador' : data.sellers[0]?.name)}</strong></div>
        ${button('Sair', 'data-logout', 'small')}</div>
    </aside>
    <div class="workspace"><header class="topbar">
      ${button('Menu', 'data-menu aria-expanded="false" aria-controls="sidebar"', 'menu-toggle')}
      <span class="topbar-name">Gestão de consignação</span>
      ${button('Atualizar dados', 'data-refresh', 'small')}
    </header><main id="main">
      <div class="page-heading"><div>${page === 'seller-detail' ? button('Voltar para vendedores', 'data-page="sellers"', 'small') : ''}
        <h1>${e(title)}</h1>${subheading ? `<p>${e(subheading)}</p>` : ''}</div></div><div id="content"></div>
    </main></div></div>`;

  const shell = root.querySelector('.shell');
  root.querySelector('[data-menu]').onclick = (event) => {
    const expanded = shell.classList.toggle('sidebar-open');
    event.currentTarget.setAttribute('aria-expanded', String(expanded));
  };
  root.querySelector('[data-logout]').onclick = logout;
  root.querySelector('[data-refresh]').onclick = async (event) => {
    const control = event.currentTarget;
    control.disabled = true;
    try { await refresh(); } finally { control.disabled = false; }
  };
  for (const control of root.querySelectorAll('[data-page]')) control.onclick = () => {
    page = control.dataset.page;
    render();
    window.scrollTo(0, 0);
  };

  const content = root.querySelector('#content');
  const inspect = (sellerId) => { inspectedSeller = sellerId; page = 'seller-detail'; render(); window.scrollTo(0, 0); };
  const views = {
    home: () => dashboard(content, data, admin),
    products: () => catalog(content, data, 'products', refresh, inspect),
    suppliers: () => catalog(content, data, 'suppliers', refresh, inspect),
    sellers: () => catalog(content, data, 'sellers', refresh, inspect),
    'seller-detail': () => sellerStock(content, data, true, inspectedSeller),
    'my-stock': () => sellerStock(content, data),
    inventory: () => stockPage(content, data, 'inventory', refresh),
    distributions: () => stockPage(content, data, 'distributions', refresh),
    returns: () => stockPage(content, data, 'returns', refresh),
    sales: () => salesPage(content, data, admin, refresh),
    settlements: () => settlementsPage(content, data, admin, refresh),
    reports: () => reportsPage(content, data),
  };
  views[page]();
}

try {
  if (await connect()) {
    client.auth.onAuthStateChange((event, session) => {
      if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'PASSWORD_RECOVERY') {
        if (event === 'PASSWORD_RECOVERY') passwordMode = true;
        setTimeout(() => { void sessionChanged(session); }, 0);
      }
    });
    setInterval(() => {
      if (data && page === 'home' && !document.hidden) void refresh({ background: true });
    }, 30000);
  } else {
    root.innerHTML = authFrame('<h1>Configuração necessária</h1><p>Preencha a URL e a chave publicável do Supabase no arquivo <code>web/config.js</code>.</p>');
  }
} catch (error) {
  root.innerHTML = authFrame(`<h1>Falha ao iniciar</h1><p>${e(error.message)}</p>`);
}
