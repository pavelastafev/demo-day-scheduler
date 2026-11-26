import { expect, test } from '@playwright/test';
import { downloadText, loadDemo, openFresh, placeOf, slot, waitSaved } from './helpers';

test('приёмка ТЗ: два зала, докладчик с двумя выступлениями, обед, конфликт при ручном переносе', async ({ page }) => {
  await openFresh(page);
  await loadDemo(page);
  await expect(page.getByTestId('check')).toHaveText('Программа собрана без конфликтов: размещено 13 из 13.');
  // Вера Лебедева: доклады разведены по времени.
  expect(await placeOf(page, 't-clinic')).toBe('Зал Б 10:00–10:30');
  expect(await placeOf(page, 't-contracts')).toBe('Зал Б 10:30–11:00');
  // Общий перерыв 12:30–13:30: ни один доклад его не пересекает, «Юрист в кармане» — после обеда.
  expect(await placeOf(page, 't-legal')).toBe('Зал А 13:30–14:00');
  const times = await page.locator('[data-testid="slot"] .slot__time').allTextContents();
  for (const t of times) {
    const [a, b] = t.replace(' · закреплён', '').split('–').map((x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5)));
    expect(b! <= 750 || a! >= 810, t).toBe(true);
  }

  // Ручной перенос второго доклада Веры в зал А на 10:20 — конфликты подсвечены, перенести нельзя.
  await slot(page, 't-contracts').click();
  await expect(page.locator('#mv-hall')).toBeFocused();
  await page.locator('#mv-hall').selectOption({ label: 'Зал А (10:00–17:00)' });
  await page.locator('#mv-time').fill('10:20');
  await expect(page.getByTestId('move-conflicts').locator('li')).toHaveText([
    'В «Зал А» в это время «Склад без бумаги» 10:20–11:00',
    'Вера Лебедева выступает в это время: «Голосовой помощник для клиники», Зал Б, 10:00–10:30',
  ]);
  await expect(slot(page, 't-clinic')).toHaveAttribute('data-conflict', 'true');
  await expect(slot(page, 't-warehouse')).toHaveAttribute('data-conflict', 'true');
  await expect(page.getByTestId('move-ok')).toBeDisabled();
  // Свободное место — перенос с закреплением.
  await page.locator('#mv-hall').selectOption({ label: 'Зал Б (10:00–16:00)' });
  await page.locator('#mv-time').fill('15:00');
  await expect(slot(page, 't-clinic')).not.toHaveAttribute('data-conflict');
  await expect(page.getByTestId('move-check')).toHaveText('Свободно: Зал Б, 15:00–15:30');
  await page.getByTestId('move-ok').click();
  await expect(page.getByTestId('notice')).toContainText('«Проверка договоров с ИИ» закреплён: Зал Б, 15:00.');
  expect(await placeOf(page, 't-contracts')).toBe('Зал Б 15:00–15:30');
  await expect(slot(page, 't-contracts')).toContainText('закреплён');
  await expect(slot(page, 't-contracts')).toBeFocused();
  await expect(page.getByTestId('check')).toHaveText('Программа собрана без конфликтов: размещено 13 из 13.');
  // Отмена переноса.
  await page.getByTestId('undo').click();
  expect(await placeOf(page, 't-contracts')).toBe('Зал Б 10:30–11:00');
});

test('перенос за границу рабочего дня, в перерыв и не в тот зал отклоняется с причиной', async ({ page }) => {
  await openFresh(page);
  await loadDemo(page);
  await slot(page, 't-awards').click();
  await page.locator('#mv-time').fill('16:40');
  await expect(page.getByTestId('move-conflicts')).toHaveText('«Зал А» работает 10:00–17:00, а доклад шёл бы 16:40–17:10');
  await page.locator('#mv-time').fill('12:20');
  await expect(page.getByTestId('move-conflicts')).toContainText('Пересекается с перерывом «Обед» 12:30–13:30');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('move-panel')).toHaveCount(0);
  await slot(page, 't-farm').click();
  await page.locator('#mv-hall').selectOption({ label: 'Зал А (10:00–17:00)' });
  await page.locator('#mv-time').fill('15:00');
  await expect(page.getByTestId('move-conflicts')).toHaveText('Доклад требует зал «Зал Б»');
});

test('закреплённый конфликт и нехватка места видны организатору с причиной, но не попадают в программу', async ({ page }) => {
  await openFresh(page);
  await loadDemo(page);
  // Закрепить «Юриста» на 15:00, затем перенести обед на 14:30–15:30: закреплённый слот попадает в перерыв.
  await slot(page, 't-legal').click();
  await page.locator('#mv-time').fill('15:00');
  await page.getByTestId('move-ok').click();
  expect(await placeOf(page, 't-legal')).toBe('Зал А 15:00–15:30');
  // Сначала начало: пара 14:30–13:30 неверна, это подсказывается, расписание пока по старому обеду.
  await page.getByLabel('С', { exact: true }).first().fill('14:30');
  await expect(page.getByText('Конец перерыва должен быть позже начала. Расписание считается по 12:30–13:30.')).toBeVisible();
  await page.getByLabel('До', { exact: true }).first().fill('15:30');
  await expect(page.getByTestId('unplaced')).toHaveText(/«Юрист в кармане» — Закреплённый слот недоступен: Пересекается с перерывом «Обед» 14:30–15:30/);
  // Доклад на 4 часа в зал Б: окно 10:00–14:30 есть, но оно уже занято.
  await page.getByLabel('Новый доклад').fill('Марафон стартапов');
  await page.getByLabel('Выступающие через запятую').fill('Олег Фомин');
  await page.getByLabel('Минут', { exact: true }).first().fill('240');
  await page.locator('#nt-hall').selectOption({ label: 'Зал Б' });
  await page.getByTestId('add-talk').click();
  await expect(page.getByTestId('unplaced')).toHaveCount(2);
  await expect(page.getByTestId('unplaced').nth(1)).toHaveText(/«Марафон стартапов» — Не хватает места: в часы работы зала «Зал Б» нет свободных 240 мин/);
  await expect(page.getByTestId('talk').last().getByTestId('talk-where')).toHaveText('не размещён');
  // Экспорт: в программе только размещённые.
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Программа HTML' }).click()]);
  expect(d.suggestedFilename()).toBe('demoden-vesennego-potoka-programma.html');
  const html = await downloadText(d);
  expect(html).toContain('Проверка договоров с ИИ');
  expect(html).not.toContain('Марафон стартапов');
  expect(html).not.toContain('Юрист в кармане');
  expect(html).toContain('14:30–15:30</td><td colspan="2">Обед');
  await expect(page.getByTestId('notice')).toHaveText('Программа скачана. Не вошли неразмещённые доклады: 2');
  const [c] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Программа CSV' }).click()]);
  const csv = await downloadText(c);
  expect(csv).toContain('10:00;10:30;Зал Б;Голосовой помощник для клиники;Вера Лебедева\r\n');
  expect(csv).not.toContain('Марафон');
});

test('проект: F5, файл в чистом профиле, битый файл не трогает текущую программу', async ({ page, browser }) => {
  await openFresh(page);
  await loadDemo(page);
  await page.getByLabel('Название', { exact: true }).fill('Демодень осеннего потока');
  await waitSaved(page);
  await page.reload();
  await expect(page.getByLabel('Название', { exact: true })).toHaveValue('Демодень осеннего потока');
  await expect(page.getByTestId('slot')).toHaveCount(13);
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Сохранить проект' }).click()]);
  expect(d.suggestedFilename()).toBe('demoden-osennego-potoka.demoday.json');
  const json = await downloadText(d);

  const bad = JSON.parse(json);
  bad.program.talks[3].speakerIds = ['s-ghost'];
  await page.getByTestId('import-input').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bad)) });
  await expect(page.getByTestId('import-errors')).toContainText('«bad.json» не открыт, текущая программа не изменена:');
  await expect(page.getByTestId('import-errors')).toContainText('Доклад «Склад без бумаги»: выступающий s-ghost не найден');
  await expect(page.getByTestId('slot')).toHaveCount(13);

  const ctx = await browser.newContext();
  const fresh = await ctx.newPage();
  await openFresh(fresh);
  await fresh.getByTestId('import-input').setInputFiles({ name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(json) });
  await expect(fresh.getByTestId('slot')).toHaveCount(13);
  expect(await placeOf(fresh, 't-contracts')).toBe('Зал Б 10:30–11:00');
  await ctx.close();
});

test('с нуля: зал, перерыв, доклады; порядок списка задаёт порядок размещения', async ({ page }) => {
  await openFresh(page);
  await page.getByLabel('Новый зал').fill('Большой');
  await page.getByLabel('Часы работы', { exact: true }).fill('10:00–12:00');
  await page.getByRole('button', { name: 'Добавить зал' }).click();
  for (const [t, who] of [['Первый', 'Анна'], ['Второй', 'Борис']]) {
    await page.getByLabel('Новый доклад').fill(t);
    await page.getByLabel('Выступающие через запятую').fill(who);
    await page.getByTestId('add-talk').click();
  }
  await expect(page.getByLabel('Новый доклад')).toBeFocused();
  const ids = await page.getByTestId('talk').evaluateAll((els) => els.map((e) => e.getAttribute('data-talk-id')!));
  expect(await placeOf(page, ids[0]!)).toBe('Большой 10:00–10:30');
  await page.getByRole('button', { name: 'Выше: «Второй»' }).click();
  expect(await placeOf(page, ids[1]!)).toBe('Большой 10:00–10:30');
  expect(await placeOf(page, ids[0]!)).toBe('Большой 10:30–11:00');
  // Неверные часы зала: подсказка, расписание по последним верным.
  await page.getByLabel('Часы работы: Большой').fill('12:00–10:00');
  await expect(page.getByText('«12:00–10:00»: конец должен быть позже начала')).toBeVisible();
  await expect(page.getByTestId('slot')).toHaveCount(2);
});
