import { expect, test, type Page } from '@playwright/test';
import { HEADING, loadDemo, openFresh, placeOf, waitSaved } from './helpers';

const title = (page: Page) => page.getByLabel('Название', { exact: true });

test('перезагрузка сразу после правки, до записи в IndexedDB, не теряет ввод', async ({ page }) => {
  await openFresh(page);
  await loadDemo(page);
  await waitSaved(page);
  await title(page).fill('Демодень, финал');
  await page.reload();
  await expect(title(page)).toHaveValue('Демодень, финал');
  await waitSaved(page);
  expect(await page.evaluate(() => localStorage.getItem('dds.v1.unsaved'))).toBeNull();
});

test('несохранённые правки закрытой вкладки при изменившейся программе предлагаются, а не теряются', async ({ page }) => {
  await openFresh(page);
  await loadDemo(page);
  await waitSaved(page);
  const rec = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open('demo-day-scheduler', 1);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const v = await new Promise<{ rev: number; draft: { title: string } }>((res) => {
      const g = db.transaction('drafts').objectStore('drafts').get('current');
      g.onsuccess = () => res(g.result);
    });
    db.close();
    return v;
  });
  await page.evaluate(({ d, rev }) => localStorage.setItem('dds.v1.unsaved', JSON.stringify({ baseRev: rev - 1, draft: { ...d, title: 'Правка из закрытой вкладки' } })), {
    d: rec.draft,
    rev: rec.rev,
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: HEADING })).toBeVisible();
  await expect(page.getByTestId('recover')).toBeVisible();
  await expect(title(page)).toHaveValue('Демодень весеннего потока');
  await page.getByRole('button', { name: 'Восстановить мои правки' }).click();
  await expect(title(page)).toHaveValue('Правка из закрытой вкладки');
  await waitSaved(page);
  await page.reload();
  await expect(title(page)).toHaveValue('Правка из закрытой вкладки');
  await expect(page.getByTestId('recover')).toHaveCount(0);
});

test('IndexedDB недоступна: планировщик работает и просит сохранить проект в файл', async ({ page }) => {
  await page.addInitScript(() => {
    indexedDB.open = (() => {
      throw new DOMException('denied', 'SecurityError');
    }) as IDBFactory['open'];
  });
  await page.goto('./');
  await expect(page.getByTestId('save-state')).toHaveText('Хранилище браузера недоступно: сохраните проект в файл');
  await loadDemo(page);
  expect(await placeOf(page, 't-contracts')).toBe('Зал Б 10:30–11:00');
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Сохранить проект' }).click()]);
  expect(d.suggestedFilename()).toBe('demoden-vesennego-potoka.demoday.json');
});

async function writeFromElsewhere(page: Page, t: string) {
  await page.evaluate(async (tt) => {
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open('demo-day-scheduler', 1);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    await new Promise<void>((res, rej) => {
      const tx = db.transaction('drafts', 'readwrite');
      const st = tx.objectStore('drafts');
      const g = st.get('current');
      g.onsuccess = () => st.put({ rev: g.result.rev + 1, draft: { ...g.result.draft, title: tt } }, 'current');
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
    db.close();
  }, t);
}

test('две вкладки: перенос в A виден в B, одновременная правка даёт выбор', async ({ page, context }) => {
  await openFresh(page);
  await loadDemo(page);
  await waitSaved(page);
  const b = await context.newPage();
  await b.goto('./');
  await expect(b.getByTestId('slot')).toHaveCount(13);
  await page.locator('[data-slot="t-contracts"]').click();
  await page.locator('#mv-hall').selectOption({ label: 'Зал Б (10:00–16:00)' });
  await page.locator('#mv-time').fill('15:00');
  await page.getByTestId('move-ok').click();
  await waitSaved(page);
  await expect.poll(() => placeOf(b, 't-contracts')).toBe('Зал Б 15:00–15:30');
  await expect(b.getByTestId('notice')).toHaveText('Программа обновлена из другой вкладки');

  await writeFromElsewhere(page, 'Версия из другой вкладки');
  await title(b).fill('Версия вкладки B');
  await expect(b.getByTestId('conflict')).toBeVisible();
  await b.getByRole('button', { name: 'Оставить мою' }).click();
  await waitSaved(b);
  await page.reload();
  await expect(title(page)).toHaveValue('Версия вкладки B');
});

test('выступающие и длительность, набранные с клавиатуры, применяются сразу и переживают F5', async ({ page }) => {
  await openFresh(page);
  await loadDemo(page);
  const dur = page.locator('#td-t-legal');
  await dur.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('45');
  await expect(dur).toHaveValue('45');
  expect(await placeOf(page, 't-legal')).toBe('Зал А 13:30–14:15');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('4');
  await expect(page.getByText('5–240 мин, в расписании 45')).toBeVisible();
  await page.keyboard.type('0');
  const sp = page.locator('#sp-t-legal');
  await sp.click();
  await page.keyboard.press('End');
  await page.keyboard.type(', Олег Фомин');
  await page.reload(); // без ухода из поля
  await expect(page.locator('#sp-t-legal')).toHaveValue('Кира Мельник, Олег Фомин');
  await expect(page.locator('#td-t-legal')).toHaveValue('40');
});
