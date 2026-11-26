import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Download, type Page } from '@playwright/test';

export const HEADING = 'Конструктор расписания демодня';

export async function openFresh(page: Page): Promise<void> {
  await page.goto('./');
  await page.evaluate(async () => {
    localStorage.clear();
    await new Promise<void>((r) => {
      const q = indexedDB.deleteDatabase('demo-day-scheduler');
      q.onsuccess = q.onerror = q.onblocked = () => r();
    });
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: HEADING })).toBeVisible();
  await expect(page.getByTestId('save-state')).toHaveText('Сохранено в этом браузере');
}

export async function loadDemo(page: Page) {
  await page.getByRole('button', { name: 'Загрузить демо' }).click();
  await expect(page.getByTestId('slot')).toHaveCount(13);
}

export const slot = (page: Page, talkId: string) => page.locator(`[data-slot="${talkId}"]`);
/** «Зал Б 10:00–10:30» — по колонке и подписи времени блока. */
export async function placeOf(page: Page, talkId: string): Promise<string> {
  return slot(page, talkId).evaluate((el) => `${el.closest('[data-hall]')!.getAttribute('data-hall')} ${el.querySelector('.slot__time')!.textContent!.replace(' · закреплён', '')}`);
}

export async function waitSaved(page: Page) {
  await page.waitForTimeout(450);
  await expect(page.getByTestId('save-state')).toHaveText('Сохранено в этом браузере');
}

/** Скачанный файл — во временную папку с латинским путём (путь test-results содержит кириллицу). */
export async function downloadText(d: Download): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dds-e2e-'));
  const p = join(dir, 'f');
  await d.saveAs(p);
  return readFile(p, 'utf8');
}
