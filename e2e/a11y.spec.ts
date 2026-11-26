import { expect, test } from '@playwright/test';
import { loadDemo, openFresh, placeOf, slot } from './helpers';

test('перенос с клавиатуры: из списка докладов, проверка, Enter, фокус на новом месте', async ({ page }) => {
  await openFresh(page);
  await loadDemo(page);
  await page.getByRole('button', { name: 'Перенести «Проверка договоров с ИИ»' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#mv-hall')).toBeFocused();
  await page.keyboard.press('ArrowUp'); // из зала Б в зал А
  await page.keyboard.press('Tab');
  await expect(page.locator('#mv-time')).toBeFocused();
  await page.locator('#mv-time').fill('15:00');
  await expect(page.getByTestId('move-check')).toHaveText('Свободно: Зал А, 15:00–15:30');
  await page.keyboard.press('Enter');
  expect(await placeOf(page, 't-contracts')).toBe('Зал А 15:00–15:30');
  await expect(slot(page, 't-contracts')).toBeFocused();
  // Escape закрывает перенос и возвращает фокус на блок.
  await page.keyboard.press('Enter');
  await expect(page.locator('#mv-hall')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(slot(page, 't-contracts')).toBeFocused();
});

for (const width of [360, 320]) {
  test(`узкий экран ${width} px: страница без горизонтальной прокрутки, сетка листается внутри, итог сверху`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    await openFresh(page);
    await loadDemo(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(page.getByTestId('quick')).toContainText('Размещено 13 из 13. Конфликтов нет.');
    await page.getByTestId('quick').getByRole('link', { name: 'К расписанию' }).click();
    await expect(page.locator('#schedule')).toBeFocused();
    const wrap = page.getByRole('region', { name: 'Сетка расписания' });
    expect(await wrap.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    await slot(page, 't-contracts').click();
    await expect(page.getByTestId('move-panel')).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test('все поля подписаны, кнопки не меньше 40 px', async ({ page }) => {
  await openFresh(page);
  await loadDemo(page);
  await slot(page, 't-contracts').click();
  const unlabeled = await page.evaluate(() =>
    [...document.querySelectorAll('input:not([type=file]), select')]
      .filter((el) => (el as HTMLElement).offsetParent)
      .filter((el) => !(el as HTMLInputElement).labels?.length && !el.getAttribute('aria-label'))
      .map((el) => el.outerHTML.slice(0, 80)),
  );
  expect(unlabeled).toEqual([]);
  const small = await page.evaluate(() =>
    [...document.querySelectorAll('button:not([data-slot])')]
      .filter((b) => (b as HTMLElement).offsetParent)
      .map((b) => ({ t: b.textContent, h: b.getBoundingClientRect().height }))
      .filter((b) => b.h < 40),
  );
  expect(small).toEqual([]);
});
