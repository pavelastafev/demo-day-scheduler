import { expect, test, type Page } from '@playwright/test';
import { openFresh } from './helpers';

function bigProject() {
  const halls = Array.from({ length: 10 }, (_, i) => ({ id: `h${i}`, name: `Зал ${i + 1}`, windows: [{ start: 540, end: 1260 }] }));
  const speakers = Array.from({ length: 237 }, (_, i) => ({ id: `s${i}`, name: `Выступающий ${i + 1}` }));
  const talks = Array.from({ length: 300 }, (_, i) => ({
    id: `t${i}`,
    title: `Доклад ${i + 1}`,
    speakerIds: [`s${i % 200}`, `s${200 + (i % 37)}`],
    duration: 15 + (i % 4) * 10,
    hallId: null,
    pin: null,
  }));
  const program = { version: 1, title: 'Большой', date: '2026-12-10', step: 5, speakers, halls, breaks: [{ id: 'b', title: 'Обед', start: 780, end: 840 }], talks, updatedAt: 0 };
  return JSON.stringify({ format: 'demo-day-scheduler', version: 1, program });
}

async function inputDelay(page: Page, selector: string, n: number) {
  return page.evaluate(
    async ([sel, N]) => {
      const el = document.querySelector<HTMLInputElement>(sel)!;
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      const out: number[] = [];
      for (let i = 0; i < N; i++) {
        const t0 = performance.now();
        set.call(el, el.type === 'number' ? String(i % 2 ? 25 : 35) : `Доклад ${i}`);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((res) => requestAnimationFrame(() => setTimeout(res, 0)));
        out.push(performance.now() - t0);
      }
      out.sort((a, b) => a - b);
      return { median: Math.round(out[Math.floor(N / 2)]! * 10) / 10, p90: Math.round(out[Math.floor(N * 0.9)]! * 10) / 10 };
    },
    [selector, n] as const,
  );
}

// Замер раунда 4: 300 докладов, 10 залов, 237 выступающих.
test('импорт и задержка ввода на большой программе', async ({ page }) => {
  await openFresh(page);
  const t0 = Date.now();
  await page.getByTestId('import-input').setInputFiles({ name: 'big.json', mimeType: 'application/json', buffer: Buffer.from(bigProject()) });
  // Мест меньше, чем докладов: часть остаётся в списке «Не размещено» — так проверяется и он.
  await expect(page.getByTestId('check')).toContainText('из 300');
  const importMs = Date.now() - t0;
  const placed = await page.getByTestId('slot').count();
  const unplaced = await page.getByTestId('unplaced').count();
  expect(placed + unplaced).toBe(300);
  const n = Number(process.env.PERF_N ?? 20);
  const talkTitle = await inputDelay(page, '#tt-t5', n);
  const programTitle = await inputDelay(page, '#title', n);
  // Длительность меняет раскладку: расписание пересчитывается целиком.
  const duration = await inputDelay(page, '#td-t5', n);
  console.log('PERF215', JSON.stringify({ importMs, placed, unplaced, talkTitle, programTitle, duration }));
  // До раунда 4: импорт ~750 мс, ввод названия доклада 32–35 мс, названия программы 32–35 мс (медианы).
  expect(importMs).toBeLessThan(10000);
  expect(talkTitle.median).toBeLessThan(30);
  expect(programTitle.median).toBeLessThan(30);
  expect(duration.median).toBeLessThan(100);
});
