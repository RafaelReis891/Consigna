import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const appUrl = Deno.env.get("APP_URL");
const projectUrl = Deno.env.get("SUPABASE_URL");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

Deno.serve(async (request) => {
  if (!appUrl || !projectUrl || !serviceKey) {
    return Response.json({ error: "Configure as variáveis da função." }, { status: 500 });
  }

  const origin = new URL(appUrl).origin;
  if (request.headers.get("origin") !== origin) return new Response(null, { status: 403 });

  const headers = {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Vary": "Origin",
  };
  const reply = (body: object, status = 200) => Response.json(body, { status, headers });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return reply({ error: "Método inválido." }, 405);

  const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return reply({ error: "Sessão obrigatória." }, 401);

  const client = createClient(projectUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: { user }, error: authError } = await client.auth.getUser(token);
  if (authError || !user) return reply({ error: "Sessão inválida." }, 401);
  const { data: profile, error: profileError } = await client.from("profiles")
    .select("role").eq("id", user.id).maybeSingle();
  if (profileError || profile?.role !== "admin") return reply({ error: "Acesso restrito." }, 403);

  const body = await request.json().catch(() => null);
  if (typeof body?.sellerId !== "string" || !uuid.test(body.sellerId)) {
    return reply({ error: "Selecione um vendedor válido." }, 400);
  }
  const { data: seller, error: sellerError } = await client.from("sellers")
    .select("id,email,active,user_id").eq("id", body.sellerId).maybeSingle();
  if (sellerError) return reply({ error: "Falha ao consultar o cadastro." }, 500);
  if (!seller?.active) return reply({ error: "Ative o cadastro antes de enviar o convite." }, 409);
  if (seller.user_id) return reply({ linked: true });

  const link = () => client.rpc("link_seller_account", {
    p_admin: user.id, p_seller: seller.id, p_email: seller.email,
  });
  const previous = await link();
  if (previous.error) return reply({ error: "Falha ao vincular o acesso do vendedor." }, 409);
  if (previous.data) return reply({ linked: true });

  const redirect = new URL(appUrl);
  redirect.searchParams.set("modo", "senha");
  const invitation = await client.auth.admin.inviteUserByEmail(seller.email, { redirectTo: redirect.href });
  const result = await link();
  if (result.data) return reply({ linked: true });
  if (invitation.error) {
    console.error("Erro no convite:", invitation.error.code);
    return reply({ error: "O Supabase não enviou o convite. Confira o e-mail, o SMTP e se já existe uma conta com esse endereço." }, 409);
  }
  return reply({ error: "O convite foi solicitado. Tente novamente para concluir o vínculo." }, 503);
});
