import { client, unwrap } from './api.js';
import { button, e, input, notice, values } from './ui.js';

const description = 'Gerencie produtos, vendas e acertos em um só lugar.';
const minimumPasswordLength = 8;

export function authFrame(body) {
  return `<main class="auth"><div class="auth-brand"><img class="brand-mark" src="./logo.png" alt="Consigna" width="160" height="160">
    <p>${description}</p></div><div class="auth-card">${body}</div></main>`;
}

export function login(root, message = '') {
  root.innerHTML = authFrame(`<h1>Entrar</h1><p>Use o e-mail vinculado ao seu cadastro.</p>
    ${message ? `<p class="form-error" role="alert">${e(message)}</p>` : ''}
    <form class="auth-form">
      ${input('email', 'E-mail', 'email', '', 'required autocomplete="username"')}
      ${input('password', 'Senha', 'password', '', 'required autocomplete="current-password"')}
      <button class="button primary" type="submit">Entrar</button>
      ${button('Esqueci minha senha', 'data-recover')}
    </form>`);
  const form = root.querySelector('form');
  const submit = form.querySelector('[type="submit"]');
  form.onsubmit = async (event) => {
    event.preventDefault();
    submit.disabled = true;
    try {
      const credentials = values(form);
      await unwrap(client.auth.signInWithPassword({ ...credentials, email: credentials.email.trim() }));
    } catch (error) {
      notice(error.message, true);
    } finally {
      submit.disabled = false;
    }
  };
  form.querySelector('[data-recover]').onclick = () => recovery(root, form.elements.email.value);
}

function recovery(root, email) {
  root.innerHTML = authFrame(`<h1>Recuperar senha</h1><p>Enviaremos um link para redefinir sua senha.</p>
    <form class="auth-form">${input('email', 'E-mail', 'email', email, 'required autocomplete="email"')}
      <button class="button primary" type="submit">Solicitar link</button>${button('Voltar', 'data-back')}
    </form>`);
  const form = root.querySelector('form');
  form.querySelector('[data-back]').onclick = () => login(root);
  form.onsubmit = async (event) => {
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    const callback = new URL(location.pathname, location.origin);
    callback.searchParams.set('modo', 'senha');
    try {
      await unwrap(client.auth.resetPasswordForEmail(form.elements.email.value.trim(), { redirectTo: callback.href }));
      login(root);
      notice('Se o e-mail tiver uma conta, você receberá o link de recuperação.');
    } catch (error) {
      notice(error.message, true);
    } finally {
      submit.disabled = false;
    }
  };
}

export function setPassword(root, done) {
  root.innerHTML = authFrame(`<h1>Definir senha</h1><p>Crie uma senha com pelo menos ${minimumPasswordLength} caracteres.</p>
    <form class="auth-form">
      ${input('password', 'Nova senha', 'password', '', `required minlength="${minimumPasswordLength}" autocomplete="new-password"`)}
      ${input('confirm', 'Confirme a senha', 'password', '', `required minlength="${minimumPasswordLength}" autocomplete="new-password"`)}
      <button class="button primary" type="submit">Salvar senha</button>
    </form>`);
  const form = root.querySelector('form');
  form.onsubmit = async (event) => {
    event.preventDefault();
    const password = values(form);
    if (password.password !== password.confirm) { notice('As senhas precisam ser iguais.', true); return; }
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      await unwrap(client.auth.updateUser({ password: password.password }));
      notice('Senha atualizada.');
      await done();
    } catch (error) {
      notice(error.message, true);
    } finally {
      submit.disabled = false;
    }
  };
}
