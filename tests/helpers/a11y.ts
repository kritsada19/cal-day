import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

export interface A11yCheckOptions {
  /** CSS selectors ที่ต้องการข้ามการตรวจ (เช่น third-party widget ที่แก้ไม่ได้) */
  exclude?: string[];
  /** กฎ axe-core ที่ต้องการปิดชั่วคราว (ระบุ rule id เช่น 'color-contrast') */
  disableRules?: string[];
}

/**
 * ตรวจสอบ Accessibility (WCAG 2.0/2.1 Level A & AA) บนหน้าที่เปิดอยู่ด้วย @axe-core/playwright
 * หากพบ violation จะ fail ทันทีพร้อมแสดงรายละเอียด id, impact, description และ target elements
 */
export async function expectNoA11yViolations(
  page: Page,
  options: A11yCheckOptions = {},
): Promise<void> {
  // สร้าง AxeBuilder และกำหนดมาตรฐาน WCAG 2.0 / 2.1 ระดับ A และ AA
  // คือมาตรฐานสากลสำหรับทำเว็บไซต์ให้ทุกคนสามารถเข้าถึงและใช้งานได้ รวมถึงผู้พิการ
  let builder = new AxeBuilder({ page }).withTags([
    'wcag2a',
    'wcag2aa',
    'wcag21a',
    'wcag21aa',
  ]);

  // ข้าม element ที่ระบุใน exclude (ถ้ามี)
  for (const selector of options.exclude ?? []) {
    builder = builder.exclude(selector);
  }

  // ปิดเฉพาะ rule ที่ระบุใน disableRules (ถ้ามี)
  if (options.disableRules && options.disableRules.length > 0) {
    builder = builder.disableRules(options.disableRules);
  }

  // รันการสแกนบน DOM ปัจจุบันของหน้า
  const results = await builder.analyze();

  // จัดรูปแบบข้อความ error ให้อ่านง่ายเมื่อ test fail
  const formattedViolations = results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    description: v.description,
    helpUrl: v.helpUrl,
    nodes: v.nodes.map((n) => n.target.join(' ')),
  }));

  expect(
    formattedViolations,
    `Found ${formattedViolations.length} accessibility violation(s):\n${JSON.stringify(formattedViolations, null, 2)}`,
  ).toEqual([]);
}

