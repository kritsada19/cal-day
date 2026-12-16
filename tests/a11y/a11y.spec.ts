// การทำ Accessibility Testing ตรวจสอบว่าเว็บไซต์ CalDay ทุกคนสามารถเข้าถึงและใช้งานได้หรือไม่ โดยใช้ Playwright ร่วมกับ Axe ตรวจหาปัญหาอัตโนมัติตามมาตรฐาน WCAG ระดับ A และ AA เช่น สีตัวอักษรไม่ชัด ปุ่มไม่มีชื่อ และ Input ไม่มี Label

import { test } from '@playwright/test';
import { expectNoA11yViolations } from '../helpers/a11y';

// ============================================================
// ♿ Accessibility (a11y) E2E Tests
// ตรวจสอบมาตรฐาน WCAG 2.0/2.1 (A & AA) ด้วย @axe-core/playwright
// ============================================================

test.describe('Accessibility — Public Pages', () => {
  const publicRoutes = [
    '/signin',
    '/signup',
    '/forgot-password',
    '/reset-password',
    '/verify-email',
  ];

  for (const route of publicRoutes) {
    test(`หน้า ${route} ต้องไม่มี accessibility violations`, async ({ page }) => {
      await page.goto(route);
      // รอให้หน้าโหลดครบก่อนสแกน DOM
      await page.waitForLoadState('networkidle');
      await expectNoA11yViolations(page);
    });
  }
});

test.describe('Accessibility — Authenticated User Pages', () => {
  // ล็อกอินด้วย seed user ก่อนทดสอบหน้าที่ต้องใช้ session
  test.beforeEach(async ({ page }) => {
    await page.goto('/signin');
    await page.getByLabel(/Email address|ที่อยู่อีเมล/i).fill('test@example.com');
    await page.getByLabel(/Password|รหัสผ่าน/i).fill('password123');
    await page.getByRole('button', { name: /Log in|เข้าสู่ระบบ/i }).click();
    await page.waitForURL('/');
  });

  const userRoutes = [
    '/',
    '/dashboard',
    '/meals/new',
    '/meals/favorites',
    '/analytics',
    '/profile',
    '/profile/form',
    '/subscription',
    '/subscription/success',
    '/subscription/cancel',
  ];

  for (const route of userRoutes) {
    test(`หน้า ${route} ต้องไม่มี accessibility violations`, async ({ page }) => {
      await page.goto(route);
      await page.waitForLoadState('networkidle');
      await expectNoA11yViolations(page);
    });
  }
});

test.describe('Accessibility — Admin Pages', () => {
  // ล็อกอินด้วย seed admin ก่อนทดสอบหน้า Admin
  test.beforeEach(async ({ page }) => {
    await page.goto('/signin');
    await page.getByLabel(/Email address|ที่อยู่อีเมล/i).fill('admin@example.com');
    await page.getByLabel(/Password|รหัสผ่าน/i).fill('admin123');
    await page.getByRole('button', { name: /Log in|เข้าสู่ระบบ/i }).click();
    await page.waitForURL('/');
  });

  const adminRoutes = [
    '/admin/dashboard',
    '/admin/users',
    '/admin/foods',
    '/admin/aiUsage',
    '/admin/profile',
  ];

  for (const route of adminRoutes) {
    test(`หน้า ${route} ต้องไม่มี accessibility violations`, async ({ page }) => {
      await page.goto(route);
      await page.waitForLoadState('networkidle');
      await expectNoA11yViolations(page);
    });
  }
});
