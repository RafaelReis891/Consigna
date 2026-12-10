# Consigna

Aplicação responsiva para gestão de vendas em consignação. O administrador cadastra os produtos, controla os estoques, registra as vendas e acompanha o repasse. Cada vendedor entra pelo próprio e-mail e consulta seu estoque, suas movimentações, suas vendas e suas comissões.

## Instalação

Pré-requisitos: projeto no Supabase, Supabase CLI autenticada e hospedagem estática HTTPS. Use um projeto de teste para validar os fluxos antes de publicar.

1. Na raiz deste projeto, execute `supabase link --project-ref <referência-do-projeto>`, depois `supabase db push --dry-run` para conferir o destino e as migrations pendentes. Execute `supabase db push` no projeto escolhido. As migrations criam tabelas em `public`; em banco já utilizado, confira os nomes antes de aplicar.
2. Em `web/config.js`, preencha `SUPABASE_URL` com a URL do projeto e `SUPABASE_PUBLISHABLE_KEY` com a chave publicável de **Project Settings → API Keys**. São configurações públicas do frontend estático. Mantenha chaves secretas e `service_role` no ambiente do servidor. [Chaves da API do Supabase](https://supabase.com/docs/guides/getting-started/api-keys)
3. Em **Authentication → URL Configuration**, informe a URL HTTPS da aplicação como **Site URL** e adicione essa mesma URL com `?modo=senha` em **Redirect URLs**. Mantenha a barra final consistente, inclusive se publicar em um subdiretório. Desative o cadastro público em Authentication e defina a senha mínima como 12 caracteres. Configure um SMTP para entrega dos convites e redefinições aos vendedores. [URLs de redirecionamento](https://supabase.com/docs/guides/auth/redirect-urls)
4. Defina `APP_URL` no ambiente da Edge Function com a mesma URL do passo anterior, sem a query string. A função lê `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` no ambiente do Supabase. O aplicativo envia o token de sessão do administrador e a função o valida com o Auth antes de usar a chave de serviço. [Secrets em Edge Functions](https://supabase.com/docs/guides/functions/secrets)

   ```sh
   supabase secrets set APP_URL=https://seu-dominio
   supabase functions deploy invite-seller --no-verify-jwt
   ```

5. Na Hostinger, envie **o conteúdo** de `web/` para `public_html/` ou para o diretório do site. Ative HTTPS. Os arquivos da pasta `supabase/` são usados no Supabase. O frontend carrega o SDK Supabase fixado por versão via jsDelivr. Para verificar a instalação em desenvolvimento, sirva `web/` por HTTP local e ajuste a URL permitida no Supabase e na função para esse endereço.

## Primeiro administrador

Em **Authentication → Users**, crie o usuário administrador com um e-mail que você controla e confirme o e-mail conforme a opção escolhida. No SQL Editor do mesmo projeto, substitua o valor abaixo pelo UUID exibido para esse usuário e execute uma vez.

```sql
insert into public.profiles (id, role)
values ('UUID_DO_USUARIO_AUTH'::uuid, 'admin');
```

Acesse a aplicação com o e-mail e a senha desse usuário. Defina a senha pelo fluxo **Esqueci minha senha** caso tenha usado um convite para criar o usuário.

## Operação diária

1. Cadastre fornecedores e produtos. A foto do produto é informada por uma URL HTTPS acessível. A inativação de um produto bloqueia novas entradas e distribuições. Unidades que já estão com vendedores podem ser vendidas ou devolvidas.
2. Em **Vendedores**, cadastre os dados e escolha **Convidar**. O Supabase envia o convite ao e-mail cadastrado. O vendedor abre o link, define a senha e entra no próprio painel. Se o link expirar, o vendedor pode usar **Esqueci minha senha**. Um convite vincula a conta ao cadastro. Inativar esse cadastro impede a leitura dos dados do vendedor no banco e mantém seu histórico. Para trocar o e-mail de uma conta já vinculada, trate os registros de Auth e do cadastro em conjunto em uma operação administrativa.
3. Use **Estoque** para entradas e ajustes. Ajustes exigem motivo e podem ser lançados no estoque geral ou de um vendedor. Use **Distribuições** e **Devoluções** para transferir unidades entre esses estoques. Cada operação pode agrupar produtos.
4. Use **Vendas** para registrar unidades disponíveis do vendedor. A data informada é de Brasília. O banco usa o preço e o percentual em vigor na confirmação, preserva o valor praticado e grava a hora real do lançamento. O estorno devolve as unidades ao saldo do vendedor. Se a venda já estiver fechada, corrija primeiro o acerto.
5. Em **Acertos mensais**, selecione o vendedor e o mês, confira a prévia e confirme. O fechamento é permitido após o fim do mês e exige vendas elegíveis. Cada venda pode pertencer a apenas um fechamento vigente. Você pode informar um recebimento inicial ao confirmar ou abrir o fechamento para registrar pagamentos posteriores. O saldo a repassar determina a situação **Pendente**, **Parcialmente pago** ou **Pago**. Para corrigir um acerto, estorne os pagamentos registrados, estorne o fechamento e repita a operação. As reversões guardam motivo, data e responsável.
6. A comissão é considerada realizada proporcionalmente aos repasses recebidos. No pagamento integral, a comissão do acerto fica integralmente realizada. Um acerto com repasse zero, por exemplo quando a comissão é de 100%, fica pago ao ser fechado. Esse cálculo pressupõe que o vendedor retém a própria comissão.
7. Use **Relatórios** para filtrar por período da venda, produto e vendedor. Quantidades movimentadas usam a data do movimento. Saldos são os atuais. Recebimentos e comissão paga acompanham as vendas filtradas, com pagamentos parciais rateados entre as vendas do fechamento. O botão **Excel (CSV)** exporta a visão geral e os detalhamentos. Em **Imprimir / PDF**, selecione **Salvar como PDF** no navegador.

## Estrutura do banco

| Migration | Conteúdo |
| --- | --- |
| `20261209000100_schema.sql` | Perfis, fornecedores, produtos, vendedores, estoques, operações, movimentações, vendas, acertos, pagamentos, índice de unicidade, auditoria e RLS. |
| `20261209000200_operations.sql` | Funções transacionais para estoque, venda e estorno de venda. |
| `20261209000300_settlements_access.sql` | Prévia, fechamento, pagamentos, estornos financeiros e vínculo com Supabase Auth. |

`stock_operations` mantém os cabeçalhos de distribuições, devoluções, entradas e ajustes. `inventory_movements` mantém os itens com saldos anteriores e posteriores. Cada venda tem um único produto, de modo que seus valores históricos ficam em `sales`. `settlement_items` mantém as vendas incluídas no fechamento e preserva os vínculos liberados por estorno. O banco armazena valores em `numeric` e serializa operações de estoque e financeiras com um bloqueio transacional, adequado ao volume de um pequeno negócio.

As tabelas protegidas exigem sessão autenticada. As políticas RLS restringem cada vendedor aos próprios registros. A projeção de catálogo oculta custo de aquisição e fornecedor e a projeção de movimentações oculta o saldo geral. Saldos, vendas e fechamentos são gravados pelas funções SQL, que validam o perfil administrativo e os dados da operação.

## Validação antes de publicar

- Crie um administrador e dois vendedores no projeto de teste. Confira que o vendedor A recebe apenas os próprios dados, inclusive após acessar estoque, vendas e acertos, e que um vendedor inativo perde acesso.
- Entre com o administrador, registre entrada e distribuição, confirme a redução do estoque geral e valide uma tentativa acima do saldo. Registre venda e estorno, confira os saldos e altere o preço do produto para verificar que a venda mantém o preço original.
- Registre uma venda retroativa em um mês encerrado, confira e finalize a prévia, registre pagamentos parciais e verifique até a quitação. Teste o estorno de pagamento e fechamento e confira a reabertura do período.
- Valide o convite e a recuperação no SMTP de produção, a versão móvel, o CSV no Excel e o PDF no navegador.
