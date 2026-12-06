import { test, expect } from '@playwright/test';
import { emptyState, flatten, apply, validateTransition } from '../../js/data/graph.js';
import { addPass, addVisit } from '../../js/passes.js';
import { today } from '../../js/domain/model.js';
import { migrate as legacyState } from '../support/legacy.js';
import { start as legacyStart } from '../support/workouts.js';

// Synthetic transport; the browser exercises the real UI, IndexedDB and sync.
// Real MySQL transactions are covered separately in tests/integration.
async function transport(context, initial = emptyState()) {
  const cloud = { state: initial, revisions: {}, cursor: 0 };
  const receipts = new Map();
  let offline = false;
  const connect = async (target) => {
    await target.route('**/api/**', async (route) => {
      if (offline) return route.abort('internetdisconnected');
      const request = route.request();
      if (request.url().includes('/api/session'))
        return route.fulfill({
          json: { user: { id: 'ui-test', email: 'synthetic@example.test' }, csrf: 'test' },
        });
      try {
        if (request.method() === 'POST') {
          const operation = request.postDataJSON();
          if (receipts.has(operation.id))
            return route.fulfill({ json: receipts.get(operation.id) });
          const result = apply(flatten(cloud.state), cloud.revisions, operation);
          validateTransition(cloud.state, result.state, operation);
          Object.assign(cloud, {
            state: result.state,
            revisions: result.revisions,
            cursor: cloud.cursor + 1,
          });
          receipts.set(operation.id, structuredClone(cloud));
        }
        return route.fulfill({ json: cloud });
      } catch (error) {
        return route.fulfill({ status: 409, json: { error: error.message } });
      }
    });
  };
  await connect(context);
  return {
    cloud,
    connect,
    offline: (value) => {
      offline = value;
    },
  };
}
async function confirm(page) {
  await page.getByRole('button', { name: 'Подтвердить', exact: true }).click();
}
async function addAttendance(page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Добавить абонемент', exact: true }).click();
  await page.getByRole('button', { name: 'Отметить посещение', exact: true }).click();
  await expect(page.locator('.pass-visits')).toHaveText('7');
  await expect(page.getByRole('heading', { name: 'Абонемент', exact: true })).toBeVisible();
  await expect(page).not.toHaveURL(/#history$/);
}

test('визит сразу в истории: локальное сохранение, перезапуск, второе устройство', async ({
  page,
  context,
  browser,
}) => {
  const api = await transport(context);
  await page.goto('/');
  await page.getByRole('button', { name: 'Добавить абонемент', exact: true }).click();
  await expect(page.locator('.sync-status')).toHaveText('Синхронизировано');
  api.offline(true);
  await page.getByRole('button', { name: 'Отметить посещение', exact: true }).click();
  await expect(page.locator('.visit-link')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('.visit-link')).toHaveCount(1);
  await expect(page.getByText('Идёт', { exact: true })).toHaveCount(0);
  api.offline(false);
  await page.reload();
  await expect(page.locator('.sync-status')).toHaveText('Синхронизировано');
  const second = await browser.newContext();
  await api.connect(second);
  const other = await second.newPage();
  await other.goto('/#history');
  await expect(other.locator('.visit-link')).toHaveCount(1);
  expect(api.cloud.state.visits[0].workout).toBeUndefined();
  await second.close();
});

test('старое активное занятие отображается как посещение и не блокирует следующий визит', async ({
  page,
  context,
}) => {
  const state = legacyState([]);
  const pass = addPass(state, today(), '2099-12-31', 8);
  const visit = addVisit(state, pass.id);
  legacyStart(state, visit.id, 'program-1');
  const api = await transport(context, state);
  await page.goto('/#history');
  await expect(page.locator('.visit-link')).toHaveCount(1);
  await expect(page.getByText(/Идёт|В процессе|Без тренировки/)).toHaveCount(0);
  await page.locator('.visit-link').click();
  await expect(
    page.getByRole('button', { name: /Начать тренировку|Завершить|Возобновить/ }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Главная', exact: true }).click();
  await page.getByRole('button', { name: 'Отметить посещение', exact: true }).click();
  await confirm(page);
  await expect(page.locator('.visit-link')).toHaveCount(2);
  await expect(page.locator('.sync-status')).toHaveText('Синхронизировано');
  expect(api.cloud.state.visits).toHaveLength(2);
});

test('удаление посещения возвращает проход', async ({ page, context }) => {
  await transport(context);
  await addAttendance(page);
  await page.locator('.visit-link').click();
  await page.getByRole('button', { name: 'Удалить посещение', exact: true }).click();
  await confirm(page);
  await expect(page.locator('.visit-link')).toHaveCount(0);
  await page.getByRole('button', { name: 'Главная', exact: true }).click();
  await expect(page.locator('.pass-visits')).toHaveText('8');
});

test('навигация и ширины 320–1280px, текст 200% и Escape', async ({ page, context }) => {
  await transport(context);
  await page.goto('/');
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const name of ['История', 'Настройки', 'Главная']) {
      await page.getByRole('button', { name, exact: true }).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
  }
  await expect(page.locator('.bottom-nav button')).toHaveCount(3);
  await page.setViewportSize({ width: 320, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '32px';
  });
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Выйти из аккаунта', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('конфликт виден без ручного выбора редакции; очередь и сервер сохранены', async ({
  page,
  context,
}) => {
  const api = await transport(context);
  await page.goto('/');
  await page.getByRole('button', { name: 'Добавить абонемент', exact: true }).click();
  await expect(page.locator('.sync-status')).toHaveText('Синхронизировано');
  await expect.poll(() => api.cloud.state.passes.length).toBe(1);
  const before = structuredClone(api.cloud.state);
  await page.route('**/api/sync', async (route) => {
    if (route.request().method() === 'POST')
      return route.fulfill({
        status: 409,
        json: { error: 'Запись изменилась', snapshot: api.cloud },
      });
    return route.fallback();
  });
  await page.getByRole('button', { name: 'Отметить посещение', exact: true }).click();
  await expect(page.locator('#sync-warning')).toBeVisible();
  await expect(page.locator('#sync-warning')).toContainText('Конфликт синхронизации');
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await expect(
    page.getByRole('button', {
      name: /Разрешить конфликты|Сохранить редакцию устройства|Принять серверную историю/,
    }),
  ).toHaveCount(0);
  await expect(
    page.getByText('Ожидает отправки: 1. Конфликтов: 1.', { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(page.locator('#sync-warning')).toBeVisible();
  await page.getByRole('button', { name: 'История', exact: true }).click();
  await expect(page.locator('.visit-link')).toHaveCount(1);
  expect(api.cloud.state).toEqual(before);
});

test('история по абонементам, главная только текущего, одна кнопка аккаунта', async ({
  page,
  context,
}) => {
  const state = emptyState();
  state.passes.push({
    id: 'old',
    start: '2025-01-01',
    end: '2025-02-01',
    total: 4,
    status: 'archived',
  });
  state.visits.push({ id: 'old-visit', passId: 'old', date: '2025-01-02' });
  const pass = addPass(state, today(), '2099-12-31', 8);
  addVisit(state, pass.id);
  await transport(context, state);
  await page.goto('/');
  await expect(page.locator('.visit-link')).toHaveCount(1);
  await expect(page.locator('a[href="#visit/old-visit"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'История', exact: true }).click();
  await expect(page.locator('.history-pass')).toHaveCount(2);
  await expect(page.locator('.history-pass').first().locator('.visit-link')).toHaveCount(1);
  await expect(page.locator('[data-pass="old"] a[href="#visit/old-visit"]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Выйти из аккаунта', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Войти через Google', exact: true })).toHaveCount(
    0,
  );
  await expect(page.getByRole('button', { name: 'Синхронизировать', exact: true })).toHaveCount(0);
  await page.route('**/api/session', (route) =>
    route.fulfill({ status: 401, json: { error: 'Нужно войти' } }),
  );
  await page.reload();
  await expect(page.getByRole('button', { name: 'Войти через Google', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Выйти из аккаунта', exact: true })).toHaveCount(0);
});

test('компактный список: удаление текущего визита из главной и истории', async ({
  page,
  context,
}) => {
  const api = await transport(context);
  await addAttendance(page);
  await expect(page.locator('.visit-link strong')).toHaveCount(0);
  await expect(page.locator('.visit-link')).toHaveCSS('font-weight', '400');
  await page.getByRole('button', { name: /^Удалить посещение / }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.visit-link')).toHaveCount(1);
  await page.getByRole('button', { name: /^Удалить посещение / }).click();
  await confirm(page);
  await expect(page.locator('.pass-visits')).toHaveText('8');
  await expect(page).not.toHaveURL(/#history$/);
  await page.getByRole('button', { name: 'Отметить посещение', exact: true }).click();
  await page.getByRole('button', { name: 'История', exact: true }).click();
  await page.getByRole('button', { name: /^Удалить посещение / }).click();
  await confirm(page);
  await expect(page.locator('.visit-link')).toHaveCount(0);
  await expect.poll(() => api.cloud.state.visits.length).toBe(0);
});
