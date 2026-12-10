import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../config.js';

export let client;

export async function connect() {
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) return false;
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm');
  client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
  return true;
}

export async function unwrap(request) {
  const { data, error } = await request;
  if (error) throw new Error(error.message);
  return data;
}

export const rpc = (name, args) => unwrap(client.rpc(name, args));

export async function list(query, key = 'id', tie) {
  const rows = [];
  const size = 250;
  for (let start = 0; ; start += size) {
    const ordered = query().order(key);
    if (tie) ordered.order(tie);
    const page = await unwrap(ordered.range(start, start + size - 1));
    rows.push(...page);
    if (page.length < size) return rows;
  }
}

export const table = (name, key = 'id', tie) => list(() => client.from(name).select('*'), key, tie);

export async function loadData(admin) {
  const queries = {
    products: admin ? table('products') : list(() => client.rpc('seller_catalog')),
    balances: table('seller_inventory', 'seller_id', 'product_id'),
    sellers: table('sellers'),
    operations: table('stock_operations'),
    movements: admin ? table('inventory_movements') : list(() => client.rpc('seller_movements')),
    sales: table('sales'),
    settlements: table('monthly_settlements'),
    payments: table('settlement_payments'),
    settlementItems: table('settlement_items', 'settlement_id', 'sale_id'),
    inventory: admin ? table('inventory', 'product_id') : [],
    suppliers: admin ? table('suppliers') : [],
  };
  const values = await Promise.all(Object.values(queries));
  return Object.fromEntries(Object.keys(queries).map((key, index) => [key, values[index]]));
}
