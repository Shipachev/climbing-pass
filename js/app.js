import { confirmSheet } from './ui.js';
import { openLocal, enqueue, canLogout } from './data/local.js';
import { Sync, api } from './data/sync.js';
import { clone, today } from './domain/model.js';
import {
  active,
  archive,
  finished,
  visitsFor,
  addPass,
  addVisit,
  deleteVisit,
  newestVisits,
} from './passes.js';
const root = document.querySelector('#app');
let state,
  storageError = false,
  repository,
  sync,
  user,
  record;
let releaseVersion = '3.0.0';
let tasks = Promise.resolve();
let historyPosition = 0;
const e = (x) =>
  String(x ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const fmt = (d) =>
  d
    ? new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString('ru-RU', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      })
    : '';
const names = { home: 'Главная', history: 'История', settings: 'Настройки' };
const symbols = { home: 'home', history: 'history', settings: 'settings' };
const button = (text, action, cls = 'secondary') =>
  `<button class="${cls}" data-action="${action}">${text}</button>`;
const iconNames = {
  skipped: 'skip_next',
  pending: 'radio_button_unchecked',
  pass: 'confirmation_number',
  back: 'arrow_back',
  edit: 'edit',
  history: 'history',
  archive: 'archive',
  restore: 'unarchive',
  visits: 'how_to_reg',
  play: 'play_arrow',
  finish: 'check',
  reopen: 'repeat',
  delete: 'delete',
};
const svgIcon = (name) =>
  `<span class="cp-icon" aria-hidden="true">${iconNames[name] || name}</span>`;
const iconButton = (label, action, icon, accent = false) =>
  `<button class="icon-button${accent ? ' icon-accent' : ''}" data-action="${action}" aria-label="${e(label)}" title="${e(label)}">${svgIcon(icon)}</button>`;
const field = (label, key, value, type = 'text') =>
  `<label>${e(label)}<input type="${type}" data-field="${key}" value="${e(value)}"></label>`;
function toast(msg, error = false) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = msg;
  document.body.append(el);
  setTimeout(() => el.remove(), error ? 9000 : 2500);
}
async function mutate(fn, rerender = true, options = {}) {
  const work = async () => {
    try {
      if (!repository) throw Error('Сначала войдите в аккаунт');
      if (record?.conflicts.length) {
        updateSyncWarning();
        toast('Изменения временно недоступны из-за конфликта синхронизации', true);
        return { ok: false };
      }
      let result;
      await navigator.locks.request(`climbpass-${user.id}`, async () => {
        record = await repository.read();
        const next = clone(record.state);
        if (!options.mode) archive(next);
        result = fn(next);
        record = await repository.write(enqueue(record, next, options));
        state = record.state;
      });
      storageError = false;
      sync.status = 'Сохранено на устройстве · ожидает отправки';
      if (rerender) render();
      channel?.postMessage('changed');
      sync.run();
      return { ok: true, result };
    } catch (err) {
      storageError = true;
      toast(`Не сохранено: ${err.message}. Введённый текст оставлен на экране.`, true);
      return { ok: false };
    }
  };
  const pending = tasks.then(work);
  tasks = pending.then(() => {});
  return pending;
}
let channel;
function route() {
  return location.hash.slice(1).split('/');
}
function go(path) {
  location.hash = path;
}
function visitRows(visits) {
  const currentPass = active(state);
  return (
    newestVisits(visits)
      .map(
        (v) =>
          `<div class="visit-row"><a class="visit-link" href="#visit/${v.id}"><time datetime="${v.date}">${fmt(v.date)}</time></a>${v.passId === currentPass?.id ? iconButton(`Удалить посещение ${fmt(v.date)}`, `delete-visit/${v.id}`, 'delete') : ''}</div>`,
      )
      .join('') || '<p class="muted">Посещений пока нет.</p>'
  );
}
function history() {
  const groups = state.passes
    .map((pass, index) => ({ pass, index }))
    .sort((a, b) => b.pass.start.localeCompare(a.pass.start) || b.index - a.index)
    .map(({ pass }) => {
      const visits = visitsFor(state, pass.id);
      return `<section class="card history-pass" data-pass="${pass.id}"><h2>Абонемент: ${fmt(pass.start)} — ${fmt(pass.end)}</h2><p class="muted">Посещений: ${visits.length} из ${pass.total}</p>${visitRows(visits)}</section>`;
    })
    .join('');
  return `<h1>История посещений</h1>${groups || '<section class="card"><p class="muted">Посещений пока нет.</p></section>'}`;
}
function passForm(p) {
  const end = new Date();
  end.setDate(end.getDate() + 30);
  const endDate = `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-${String(end.getDate()).padStart(2, '0')}`;
  return `<section class="card"><h2>${p ? 'Редактировать' : 'Новый'} абонемент</h2><form id="pass-form">${field('Дата начала', 'start', p?.start || today(), 'date')}${field('Дата окончания', 'end', p?.end || endDate, 'date')}<label>Количество посещений<select data-field="total" required>${p && ![1, 4, 8].includes(p.total) ? '<option value="" selected disabled>Выберите количество</option>' : ''}${[1, 4, 8].map((n) => `<option value="${n}" ${(p?.total ?? 8) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label><div class="actions"><button class="primary" type="submit">${p ? 'Сохранить' : 'Добавить абонемент'}</button>${button('Отмена', 'home')}</div></form></section>`;
}
function home() {
  const currentPass = active(state);
  const p = currentPass && !finished(state, currentPass) ? currentPass : null;
  const membership = p
    ? `<section class="pass-card"><div class="section-head"><div><div class="pass-title">Абонемент</div><div class="pass-dates">До ${fmt(p.end)}</div></div>${iconButton('Изменить абонемент', 'edit-pass', 'edit')}</div><div class="pass-visits">${p.total - visitsFor(state, p.id).length}</div><div class="pass-label">осталось посещений из ${p.total}</div>${p.start > today() ? `<p>Абонемент начнётся ${fmt(p.start)}</p>` : ''}${p.start <= today() ? `<div class="pass-actions">${button('Отметить посещение', 'add-visit', 'primary')}</div>` : ''}</section>`
    : `<section class="card"><p>${currentPass ? (currentPass.end < today() ? 'Срок абонемента истёк' : 'Посещения абонемента закончились') : 'Действующего абонемента нет'}</p>${passForm()}</section>`;
  return `${membership}<section class="card"><div class="section-head"><h3>Абонемент</h3>${button('Все', 'history')}</div>${visitRows(currentPass ? visitsFor(state, currentPass.id) : [])}</section>`;
}
function visit(id) {
  const v = state.visits.find((v) => v.id === id);
  if (!v) return '<section class="card">Посещение не найдено</section>';
  const p = state.passes.find((p) => p.id === v.passId);
  return `<section class="card"><div class="visit-toolbar">${iconButton('К посещениям', 'history', 'back')}${iconButton('Удалить посещение', `delete-visit/${id}`, 'delete')}</div><h1>${fmt(v.date)}</h1><p>Абонемент: ${fmt(p.start)} — ${fmt(p.end)}</p></section>`;
}
function settings() {
  return `${accountSettings()}<section class="card"><h3>Хранение данных</h3><p>История хранится в вашем аккаунте. На устройстве есть локальная копия для работы без сети; изменения отправляются на сервер автоматически.</p><p class="muted">Перенос прежней истории и резервное копирование выполняются при обслуживании сервера.</p></section><section class="card"><h3>Установка на телефон</h3><p class="muted">iPhone: Safari → «Поделиться» → «На экран Домой». Android: меню Chrome → «Установить приложение».</p><p class="muted">После первоначальной настройки история доступна без интернета.</p><p class="muted">ClimbPass · ${e(releaseVersion)}</p></section>`;
}
function render() {
  if (!state) return;
  if (record && !record.initialized) {
    root.innerHTML =
      '<main><section class="card"><h1>Первоначальная настройка</h1><p>Для загрузки истории аккаунта требуется сеть. Локальные исходные данные сохранены.</p>' +
      button('Повторить загрузку', 'retry-login') +
      '</section></main>';
    return;
  }
  const [screen, a, b] = route();
  let html;
  try {
    switch (screen) {
      case 'history':
        html = history();
        break;
      case 'settings':
        html = settings();
        break;
      case 'migration':
        html = settings();
        break;
      case 'conflicts':
        html = settings();
        break;
      case 'visit':
        html = visit(a);
        break;
      case 'edit-pass':
        html = passForm(active(state));
        break;
      default:
        html = home();
    }
  } catch (err) {
    html = `<p class="error">${e(err.message)}</p>`;
  }
  const current = screen === 'visit' ? 'history' : names[screen] ? screen : 'home';
  root.innerHTML = `<header class="topbar"><a class="wordmark" href="#home">ClimbPass</a><a class="sync-status" href="#settings" aria-live="polite">${e(sync?.status || 'Сохранено на устройстве')}</a></header><div id="sync-warning" class="error" role="alert" hidden></div><main>${storageError ? '<p class="error" role="alert">Последние изменения не сохранены. Проверьте свободное место и повторите действие.</p>' : ''}${html}</main><nav class="bottom-nav" aria-label="Основная навигация">${Object.entries(
    names,
  )
    .map(
      ([key, label]) =>
        `<button class="nav-item ${current === key ? 'active' : ''}" data-action="${key}" ${current === key ? 'aria-current="page"' : ''}><span class="cp-icon" aria-hidden="true">${symbols[key]}</span>${label}</button>`,
    )
    .join('')}</nav>`;
  root.querySelectorAll('button').forEach((b) => (b.type = 'button'));
  root.querySelector('#pass-form button.primary')?.setAttribute('type', 'submit');
  updateSyncWarning();
}
root.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (ev.target.id !== 'pass-form') return;
  const value = (k) => ev.target.querySelector(`[data-field="${k}"]`).value;
  const startDate = value('start'),
    end = value('end'),
    total = Number(value('total'));
  if (route()[0] === 'edit-pass') {
    const pass = active(state);
    if (
      pass &&
      (end < today() || visitsFor(state, pass.id).length >= total) &&
      !(await confirmSheet('Абонемент будет завершён. Сохранить?'))
    )
      return;
  }
  const r = await mutate((s) => {
    if (route()[0] === 'edit-pass') {
      const p = active(s);
      if (!p) throw Error('Абонемент не найден');
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(startDate) ||
        !end ||
        end < startDate ||
        ![1, 4, 8].includes(total) ||
        total < visitsFor(s, p.id).length
      )
        throw Error('Проверьте даты и лимит посещений');
      Object.assign(p, { start: startDate, end, total });
      archive(s);
    } else addPass(s, startDate, end, total);
  });
  if (r.ok) go('home');
});
root.addEventListener('click', async (ev) => {
  const target = ev.target.closest('[data-action]');
  if (!target) return;
  ev.preventDefault();
  const [action, a, b, c, d] = target.dataset.action.split('/');
  try {
    await tasks;
    if (
      ['home', 'migration', 'conflicts', 'history', 'settings', 'visit', 'edit-pass'].includes(
        action,
      )
    ) {
      await tasks;
      if (storageError) {
        toast('Не сохранено. Повторите сохранение перед переходом', true);
        return;
      }
      go(target.dataset.action);
      return;
    }
    if (await accountAction(action, a)) return;
    if (action === 'add-visit') {
      const p = active(state);
      if (!p) return;
      if (
        visitsFor(state, p.id).some((v) => v.date === today()) &&
        !(await confirmSheet('Сегодня уже есть посещение. Добавить ещё одно?'))
      )
        return;
      await mutate((s) => addVisit(s, p.id));
    }

    if (action === 'delete-visit') {
      if (await confirmSheet('Удалить посещение?')) {
        const r = await mutate((s) => deleteVisit(s, a));
        if (r.ok && route()[0] === 'visit') go('history');
      }
    }
  } catch (err) {
    toast(err.message, true);
  }
});
function accountButton() {
  return sync?.authenticated
    ? button('Выйти из аккаунта', 'logout')
    : button('Войти через Google', 'login');
}
function accountSettings() {
  return `<section class="card"><h2>Аккаунт и синхронизация</h2><p>${e(user?.email)}</p>${sync?.status === 'Нужно войти' ? '' : `<p aria-live="polite">${e(sync?.status || 'Нет сети')}</p>`}${sync?.error && sync?.status !== 'Нужно войти' ? `<p class="error">${e(sync.error)}</p>` : ''}<p>Ожидает отправки: ${record?.outbox.length || 0}. Конфликтов: ${record?.conflicts.length || 0}.</p><div class="actions" id="account-actions">${accountButton()}</div></section>`;
}
function updateSyncWarning() {
  const warning = root.querySelector('#sync-warning');
  if (!warning) return;
  warning.hidden = !record?.conflicts.length;
  warning.textContent = record?.conflicts.length
    ? 'Конфликт синхронизации. Неотправленные изменения сохранены на этом устройстве. Отправка приостановлена; данные сервера не перезаписаны.'
    : '';
}
function loginScreen(reason = '') {
  state = undefined;
  root.innerHTML = `<main><section class="card login"><div class="wordmark">ClimbPass</div><h1>Ваши тренировки на всех устройствах</h1><p>Войдите через Google. Первый вход требует сети и разрешённого доступа. После настройки история и тренировки доступны офлайн.</p>${reason ? `<p class="error" role="alert">${e(reason)}</p>` : ''}${button('Войти через Google', 'login', 'google-login')}${button('Повторить проверку входа', 'retry-login')}</section></main>`;
}
async function boot() {
  sync?.stop();
  repository?.close();
  root.innerHTML = '<main><p role="status">Открываем локальную историю…</p></main>';
  try {
    if (!navigator.locks)
      throw Error(
        'Браузер не поддерживает безопасную работу с несколькими вкладками. Обновите браузер.',
      );
    let session;
    try {
      session = await api('/api/session');
      localStorage.setItem('climbpass-account', JSON.stringify(session.user));
    } catch (err) {
      const cached = localStorage.getItem('climbpass-account');
      // A known expired session retains offline access. A new account is selected
      // only after a successful server session check.
      if (cached && (err.status === 401 || err.status === 403 || !navigator.onLine || !err.status))
        session = { user: JSON.parse(cached), offline: true };
      else throw err;
    }
    user = session.user;
    repository = await openLocal(user.id, () =>
      toast('Закройте другие вкладки ClimbPass для обновления локальной базы', true),
    );
    record = await repository.read();
    state = record.state;
    sync = new Sync(repository, user, async () => {
      const next = await repository.read();
      record = next;
      const changed = JSON.stringify(state) !== JSON.stringify(next.state);
      state = next.state;
      const editing = document.activeElement?.matches('textarea,input,select');
      if (changed && !editing && !storageError) render();
      updateSyncWarning();
      const actions = root.querySelector('#account-actions');
      if (actions) actions.innerHTML = accountButton();
      document.querySelectorAll('.sync-status').forEach((el) => {
        el.textContent = sync.status;
        el.href = '#settings';
      });
    });
    sync.authenticated = !session.offline;
    channel?.close();
    channel = new BroadcastChannel(`climbpass-${user.id}`);
    channel.onmessage = async () => {
      await tasks;
      record = await repository.read();
      state = record.state;
      if (!document.activeElement?.matches('textarea,input,select') && !storageError) render();
    };
    window.addEventListener('online', () => sync.run());
    window.addEventListener('offline', () => {
      sync.status = 'Нет сети';
      document.querySelectorAll('.sync-status').forEach((el) => (el.textContent = sync.status));
    });
    if (session.offline) sync.status = navigator.onLine ? 'Нужно войти' : 'Нет сети';
    render();
    await sync.run();
    record = await repository.read();
    state = record.state;
    render();
    const error = location.hash.startsWith('#login/') ? location.hash.split('/')[1] : null;
    if (error)
      toast(
        error === 'denied'
          ? 'Доступ к этому аккаунту не разрешён'
          : error === 'setup'
            ? 'Google OAuth ещё не настроен'
            : 'Не удалось войти. Повторите вход',
        true,
      );
  } catch (err) {
    loginScreen(err.message);
  }
}
async function accountAction(action) {
  if (action === 'login') {
    await tasks;
    if (storageError) throw Error('Сначала сохраните введённый текст');
    if (repository) {
      record = await repository.read();
      if (!canLogout(record)) {
        if (
          !(await confirmSheet(
            'Открыть вход в аккаунт? Неотправленные изменения останутся на этом устройстве в текущем аккаунте и отправятся после повторного входа в него.',
          ))
        )
          return true;
      }
    }
    localStorage.removeItem('climbpass-account');
    location.href = '/auth/google';
    return true;
  }
  if (action === 'retry-login') {
    await boot();
    return true;
  }
  if (action === 'logout') {
    await tasks;
    await sync.run();
    record = await repository.read();
    if (!canLogout(record)) {
      if (
        !(await confirmSheet(
          'Есть неотправленные изменения. Они останутся на этом устройстве в текущем аккаунте. Выйти без отправки? Не очищайте данные браузера до синхронизации.',
        ))
      )
        return true;
    } else if (
      !(await confirmSheet(
        'Выйти из аккаунта? Локальная копия останется на этом устройстве и откроется только после входа в тот же аккаунт.',
      ))
    )
      return true;
    try {
      const auth = await api('/api/session');
      if (auth.user.id === user.id)
        await api('/api/logout', {
          method: 'POST',
          headers: { 'X-CSRF-Token': auth.csrf },
          body: '{}',
        });
    } catch (err) {
      if (![401, 403].includes(err.status)) throw err;
    }
    sync.stop();
    repository.close();
    channel?.close();
    localStorage.removeItem('climbpass-account');
    state = undefined;
    user = null;
    record = null;
    loginScreen();
    return true;
  }
  return false;
}

let lastRoute = location.hash;
window.addEventListener('hashchange', async () => {
  await tasks;
  if (storageError) {
    history.replaceState(null, '', lastRoute);
    toast('Не сохранено. Повторите сохранение перед переходом', true);
    return;
  }
  if (lastRoute === '#history') historyPosition = window.scrollY;
  lastRoute = location.hash;
  render();
  window.scrollTo(0, location.hash === '#history' ? historyPosition : 0);
});
window.addEventListener('beforeunload', (ev) => {
  if (storageError) {
    ev.preventDefault();
    ev.returnValue = '';
  }
});
if (window.visualViewport) {
  const viewport = window.visualViewport;
  const resize = () => {
    const offset = Math.max(0, innerHeight - viewport.height - viewport.offsetTop);
    document.body.classList.toggle('keyboard-open', offset > 150);
    document.documentElement.style.setProperty(
      '--keyboard-offset',
      `${offset > 150 ? offset : 0}px`,
    );
  };
  viewport.addEventListener('resize', resize);
  viewport.addEventListener('scroll', resize);
}
window.addEventListener('focus', () => sync?.run());
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) sync?.run();
});
try {
  releaseVersion = (
    await (
      await fetch('./release.json', { cache: 'no-store', signal: AbortSignal.timeout(2000) })
    ).json()
  ).version;
} catch {}
await boot();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker
    .register('./sw.js')
    .then((r) => r.update())
    .catch(() => toast('Офлайн-версия пока недоступна', true));
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !storageError) location.reload();
    hadController = true;
  });
}
