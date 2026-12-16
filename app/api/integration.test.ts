/** @vitest-environment node */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { GET as getMeals, POST as createMeal } from "@/app/api/meals/route";
import { DELETE as deleteMeal } from "@/app/api/meals/[id]/route";
import { GET as getDailyMeals } from "@/app/api/meals/daily/route";
import {
  GET as getProfile,
  POST as saveProfile,
} from "@/app/api/profile/route";
import { GET as getAnalytics } from "@/app/api/analytics/route";
import { POST as handleWebhook } from "@/app/api/webhook/route";
import { POST as forgotPassword } from "@/app/api/auth/forgot-password/route";
import { passwordSchema } from "@/lib/validation/auth";
import prisma from "@/lib/db/prisma";
import { analyzeFood } from "@/lib/services/ai";
import {
  checkAndComsumeAiQuota,
  getUserAiQuota,
} from "@/lib/services/ai-quota";
import { checkRateLimitPolicy } from "@/lib/rate-limit/rate-limit";
import type { RateLimitResult } from "@/lib/rate-limit/rate-limit";
import { requirePro, requireAuth } from "@/lib/auth/access";

interface StripeMockInstance {
  webhooks: {
    constructEvent: typeof mockConstructEvent;
  };
  subscriptions: {
    retrieve: typeof mockRetrieveSubscription;
  };
}

type MockPrisma = {
  subscription: {
    update: ReturnType<typeof vi.fn>;
  };
};

const { mockConstructEvent, mockRetrieveSubscription, mockGetCache } =
  vi.hoisted(() => ({
    mockConstructEvent: vi.fn(),
    mockRetrieveSubscription: vi.fn(),
    mockGetCache: vi.fn().mockResolvedValue(null),
  }));

vi.mock("@/lib/env", () => ({
  env: {
    STRIPE_SECRET_KEY: "sk_test_mock",
    STRIPE_WEBHOOK_SECRET: "whsec_mock",
    EMAIL_HASH_SECRET: "test_email_hash_secret",
  },
}));

vi.mock("@/lib/cache", () => ({
  getCache: mockGetCache,
  setCache: vi.fn().mockResolvedValue(undefined),
  deleteUserCache: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("stripe", () => {
  const StripeMock = function (this: StripeMockInstance) {
    this.webhooks = {
      constructEvent: mockConstructEvent,
    };
    this.subscriptions = {
      retrieve: mockRetrieveSubscription,
    };
  };
  return {
    default: StripeMock,
  };
});

vi.mock("@/lib/auth/session", () => ({
  getSession: vi.fn(),
}));

vi.mock("@/lib/rate-limit/rate-limit", () => ({
  checkRateLimitPolicy: vi.fn().mockResolvedValue({
    success: true,
    limit: 100,
    remaining: 99,
  }),
}));

vi.mock("@/lib/rate-limit/hashKey", () => ({
  hashEmail: vi.fn((email: string) => `hashed-${email}`),

  hashToken: vi.fn((token: string) => `hashed-${token}`),
}));

vi.mock("@/lib/services/ai", () => ({
  analyzeFood: vi.fn(),
}));

vi.mock("@/lib/services/ai-quota", () => ({
  getUserAiQuota: vi.fn(),
  checkAndComsumeAiQuota: vi.fn(),
}));

vi.mock("@/lib/realtime/publisher", () => ({
  publishMealEvent: vi.fn().mockResolvedValue(undefined),
  publishProfileUpdate: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/email/sendEmail", () => ({
  sendForgotPasswordEmail: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/auth/access", () => ({
  requireAuth: vi.fn(),
  requirePro: vi.fn(),
}));

describe("API Integration Tests", () => {
  const mockRequireAuth = vi.mocked(requireAuth);
  const mockRequirePro = vi.mocked(requirePro);
  const mockRateLimit = vi.mocked(checkRateLimitPolicy);
  const mockAnalyzeFood = vi.mocked(analyzeFood);
  const mockQuotaCheck = vi.mocked(checkAndComsumeAiQuota);
  const mockGetQuota = vi.mocked(getUserAiQuota);
  const mockPrisma = vi.mocked(prisma, true);

  beforeEach(() => {
    vi.clearAllMocks();
    mockRateLimit.mockResolvedValue({
      success: true,
      limit: 100,
      remaining: 99,
    } as RateLimitResult);
    mockRequireAuth.mockResolvedValue({
      ok: true,
      session: {
        user: {
          id: 7,
          email: "user@example.com",
        },
      },
    } as never);

    mockRequirePro.mockResolvedValue({
      ok: true,
      session: {
        user: {
          id: 7,
          email: "user@example.com",
        },
      },
    } as never);
  });

  it("POST /api/meals should create a meal and update daily summary", async () => {
    mockAnalyzeFood.mockResolvedValue({
      foods: [
        {
          name: "Salmon rice bowl",
          amount: 1,
          unit: "bowl",
          calories: 540,
          protein: 30,
        },
      ],
      estimatedCalories: 540,
      estimatedProtein: 30,
      note: "Healthy lunch option",
    });

    mockQuotaCheck.mockResolvedValue(undefined);

    mockPrisma.user.findUnique.mockResolvedValue({
      id: 7,
      subscription: { plan: "FREE" },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    mockPrisma.foodEntry.findMany.mockResolvedValue([]);

    const tx = {
      meal: {
        create: vi.fn().mockResolvedValue({ id: 12 }),
      },
      foodEntry: {
        createMany: vi.fn().mockResolvedValue([]),
        create: vi.fn(),
      },
      profile: {
        findUnique: vi.fn().mockResolvedValue({
          targetCalories: 2100,
          targetProtein: 130,
        }),
      },
      dailySummary: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 99 }),
        update: vi.fn(),
        upsert: vi.fn().mockResolvedValue({ id: 99 }),
      },
    };

    mockPrisma.$transaction.mockImplementation(async (callback) =>
      callback(tx as never),
    );

    const request = new NextRequest("http://localhost/api/meals", {
      method: "POST",
      body: JSON.stringify({
        mealText: "Salmon rice bowl",
        mealType: "LUNCH",
        date: "2026-08-26",
      }),
    });

    const response = await createMeal(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mockAnalyzeFood).toHaveBeenCalledWith("Salmon rice bowl", { userId: 7, endpoint: "meals:text" });
    expect(mockQuotaCheck).toHaveBeenCalledWith(7, "FREE");
    expect(tx.meal.create).toHaveBeenCalledWith({
      data: { userId: 7, mealType: "LUNCH" },
    });
    expect(tx.dailySummary.upsert).toHaveBeenCalled();
    expect(body.mealId).toBe(12);
    expect(body.totalCalories).toBe(540);
    expect(body.totalProtein).toBe(30);
  });

  it("GET /api/meals should return the monthly daily summary for the current user", async () => {
    // Endpoint นี้คาดหวังว่าต้อง return summaries ตามช่วงเดือนที่ผู้ใช้ส่งมา
    // เราจึง mock `dailySummary.findMany` ให้คืนค่า array อย่างเดียวแล้วเช็กว่า response ถูก produce ตามที่ expect

    mockPrisma.dailySummary.findMany.mockResolvedValue([
      {
        id: 1,
        userId: 7,
        date: new Date("2026-08-05T00:00:00.000Z"),
        totalCalories: 1450,
        totalProtein: 88,
        targetCalories: 2100,
        targetProtein: 130,
      },
    ]);

    const request = new NextRequest(
      "http://localhost/api/meals?year=2026&month=8",
    );
    const response = await getMeals(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.summaries).toHaveLength(1);
    expect(body.summaries[0]).toMatchObject({
      userId: 7,
      totalCalories: 1450,
      totalProtein: 88,
    });
  });

  it("POST /api/auth/forgot-password should not reveal whether the email exists", async () => {
    mockPrisma.user.findUnique.mockResolvedValue(null);
    mockPrisma.verificationToken.deleteMany.mockResolvedValue({ count: 0 });

    const request = new NextRequest(
      "http://localhost/api/auth/forgot-password",
      {
        method: "POST",
        body: JSON.stringify({ email: "missing@example.com" }),
      },
    );

    const response = await forgotPassword(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.message).toBe(
      "If an account exists, we have sent a reset link",
    );
  });

  it("POST /api/auth/forgot-password should also return the same generic message for registered users", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      id: 7,
      email: "alice@example.com",
    } as never);
    mockPrisma.verificationToken.deleteMany.mockResolvedValue({ count: 1 });
    mockPrisma.verificationToken.create.mockResolvedValue({
      id: 1,
      email: "alice@example.com",
      token: "token-123",
      type: "PASSWORD_RESET",
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    } as never);

    const request = new NextRequest(
      "http://localhost/api/auth/forgot-password",
      {
        method: "POST",
        body: JSON.stringify({ email: "alice@example.com" }),
      },
    );

    const response = await forgotPassword(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.message).toBe(
      "If an account exists, we have sent a reset link",
    );
  });

  it("POST /api/auth/reset-password should reject stale tokens when the user no longer exists", async () => {
    const { POST: resetPassword } =
      await import("@/app/api/auth/reset-password/route");

    mockPrisma.verificationToken.findFirst.mockResolvedValue({
      token: "stale-token",
      email: "missing@example.com",
      type: "PASSWORD_RESET",
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    } as never);
    mockPrisma.user.findUnique.mockResolvedValue(null);

    const request = new NextRequest(
      "http://localhost/api/auth/reset-password",
      {
        method: "POST",
        body: JSON.stringify({
          token: "stale-token",
          password: "Password123",
          confirmPassword: "Password123",
        }),
      },
    );

    const response = await resetPassword(request);
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.message).toBe("Invalid reset token");
  });

  it("password schema should enforce the same complexity rules as the server", () => {
    expect(passwordSchema.safeParse("short").success).toBe(false);
    expect(passwordSchema.safeParse("password").success).toBe(false);
    expect(passwordSchema.safeParse("Password123").success).toBe(true);
  });

  it("GET /api/profile should return user profile information and AI usage data", async () => {
    // Profile GET มีหน้าที่รวม user profile + nutrition summary + ai quota เข้าเป็น payload เดียว

    mockPrisma.user.findUnique.mockResolvedValue({
      id: 7,
      name: "Alice",
      email: "alice@example.com",
      subscription: { plan: "FREE" },
      profile: {
        id: 1,
        userId: 7,
        gender: "MALE",
        age: 30,
        weight: 70,
        height: 175,
        exerciseLevel: "MODERATE",
        goal: "LOSE_WEIGHT",
        bmr: 1649,
        tdee: 2556,
        targetCalories: 2056,
        targetProtein: 126,
        updatedAt: new Date(),
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    mockPrisma.dailySummary.findFirst.mockResolvedValue({
      id: 1,
      userId: 7,
      date: new Date(),
      totalCalories: 1100,
      totalProtein: 70,
      targetCalories: 2056,
      targetProtein: 126,
    });

    mockGetQuota.mockResolvedValue({
      usage: 2,
      limit: 5,
      remaining: 3,
    });

    const request = new NextRequest("http://localhost/api/profile");
    const response = await getProfile(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.name).toBe("Alice");
    expect(body.aiUsage).toBe(2);
    expect(body.aiRemaining).toBe(3);
    expect(body.profile.targetCalories).toBe(2056);
    expect(body.nutritionTargets.calories).toBe(2056);
  });

  it("POST /api/profile should create or update profile with calculated nutrition targets", async () => {
    // Endpoint นี้ต้องคำนวณค่า nutrition จากข้อมูลส่วนตัวแล้ว save ลง DB
    // ถ้า profile ยังไม่มีอยู่ ให้ใช้ create ถ้ามีแล้วใช้ update

    mockPrisma.profile.findUnique.mockResolvedValue(null);
    mockPrisma.dailySummary.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.profile.create.mockResolvedValue({
      id: 3,
      userId: 7,
      gender: "MALE",
      age: 30,
      weight: 70,
      height: 175,
      exerciseLevel: "MODERATE",
      goal: "LOSE_WEIGHT",
      bmr: 1649,
      tdee: 2556,
      targetCalories: 2056,
      targetProtein: 126,
      updatedAt: new Date(),
    });

    const request = new NextRequest("http://localhost/api/profile", {
      method: "POST",
      body: JSON.stringify({
        gender: "MALE",
        age: 30,
        weight: 70,
        height: 175,
        exerciseLevel: "MODERATE",
        goal: "LOSE_WEIGHT",
      }),
    });

    const response = await saveProfile(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mockPrisma.profile.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 7,
        gender: "MALE",
        targetCalories: 2056,
        targetProtein: 126,
      }),
    });
    expect(body.message).toBe("Profile saved successfully");
    expect(body.profile.targetCalories).toBe(2056);
  });

  it("POST /api/meals should return 429 and not call the AI when the AI quota is already used up", async () => {
    // โควต้า AI ถูกหักไปแล้ว → ต้องได้ 429 พร้อมข้อความจากตัวเช็คโควต้า และห้ามเรียก AI ซ้ำ

    mockPrisma.user.findUnique.mockResolvedValue({
      id: 7,
      subscription: { plan: "FREE" },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    mockQuotaCheck.mockResolvedValue(
      NextResponse.json(
        { message: "AI limit reached. Please upgrade to premium to continue." },
        { status: 429 },
      ),
    );

    const request = new NextRequest("http://localhost/api/meals", {
      method: "POST",
      body: JSON.stringify({
        mealText: "Shrimp pad thai",
        mealType: "DINNER",
        date: "2026-08-26",
      }),
    });

    const response = await createMeal(request);
    const body = await response.json();

    expect(response.status).toBe(429);
    expect(body.message).toBe(
      "AI limit reached. Please upgrade to premium to continue.",
    );
    expect(mockAnalyzeFood).not.toHaveBeenCalled();
  });

  it("GET /api/meals should reject a month outside 1-12", async () => {
    // พารามิเตอร์เดือนผิด → 400 และไม่ต้องแตะฐานข้อมูลเลย

    const response = await getMeals(
      new NextRequest("http://localhost/api/meals?year=2026&month=13"),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message: "Invalid date parameters",
    });
    expect(mockPrisma.dailySummary.findMany).not.toHaveBeenCalled();
  });

  it("GET /api/meals/daily should return the meals logged on that date", async () => {
    // เทสต์นี้มองพฤติกรรมที่ผู้ใช้เห็น: ส่งวันที่เข้าไป → ได้รายการมื้ออาหารของวันนั้นกลับมา

    mockPrisma.meal.findMany.mockResolvedValue([
      {
        id: 12,
        userId: 7,
        mealType: "LUNCH",
        createdAt: new Date("2026-08-26T03:00:00.000Z"),
        foodEntries: [
          {
            id: 1,
            mealId: 12,
            foodName: "Salmon rice bowl",
            amount: 1,
            unit: "bowl",
            calories: 540,
            protein: 30,
          },
        ],
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ] as any);

    const response = await getDailyMeals(
      new NextRequest("http://localhost/api/meals/daily?date=2026-08-26"),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.meals).toHaveLength(1);
    expect(body.meals[0].foodEntries[0].foodName).toBe("Salmon rice bowl");
  });

  it("GET /api/meals/daily should return 400 when the date is missing", async () => {
    const response = await getDailyMeals(
      new NextRequest("http://localhost/api/meals/daily"),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message: "Date is required",
    });
  });

  it("DELETE /api/meals/:id should delete the meal and roll its calories back from the daily summary", async () => {
    // มื้อนี้มี 2 จาน จานละ 300 kcal / 20 g → ต้องหักออก 600 kcal / 40 g (ไม่ใช่ 300/20)

    mockPrisma.meal.findFirst.mockResolvedValue({
      id: 12,
      userId: 7,
      mealType: "LUNCH",
      createdAt: new Date("2026-08-26T03:00:00.000Z"),
      foodEntries: [
        {
          id: 1,
          mealId: 12,
          foodName: "Salmon rice bowl",
          amount: 2,
          unit: "bowl",
          calories: 300,
          protein: 20,
        },
      ],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    mockPrisma.dailySummary.findFirst.mockResolvedValue({
      id: 99,
      userId: 7,
      date: new Date("2026-08-26T00:00:00.000Z"),
      totalCalories: 1450,
      totalProtein: 100,
      targetCalories: 2100,
      targetProtein: 130,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    const tx = {
      dailySummary: { update: vi.fn().mockResolvedValue({}) },
      meal: { delete: vi.fn().mockResolvedValue({}) },
    };

    mockPrisma.$transaction.mockImplementation(async (callback) =>
      callback(tx as never),
    );

    const response = await deleteMeal(
      new NextRequest("http://localhost/api/meals/12", { method: "DELETE" }),
      { params: Promise.resolve({ id: "12" }) },
    );

    expect(response.status).toBe(200);
    expect(tx.dailySummary.update).toHaveBeenCalledWith({
      where: { id: 99 },
      data: { totalCalories: 850, totalProtein: 60 },
    });
    expect(tx.meal.delete).toHaveBeenCalledWith({ where: { id: 12 } });
  });

  it("DELETE /api/meals/:id should return 404 when the meal belongs to someone else", async () => {
    mockPrisma.meal.findFirst.mockResolvedValue(null);

    const response = await deleteMeal(
      new NextRequest("http://localhost/api/meals/999", { method: "DELETE" }),
      { params: Promise.resolve({ id: "999" }) },
    );

    expect(response.status).toBe(404);
  });

  it("DELETE /api/meals/:id should return 401 when the user is not logged in", async () => {
    mockRequireAuth.mockResolvedValue({ ok: false, response: NextResponse.json({ message: "Unauthorized" }, { status: 401 }) });

    const response = await deleteMeal(
      new NextRequest("http://localhost/api/meals/12", { method: "DELETE" }),
      { params: Promise.resolve({ id: "12" }) },
    );

    expect(response.status).toBe(401);
  });

  /* -------------------------------------------------------------------------- */
  /*                             ANALYTICS ENDPOINTS                            */
  /* -------------------------------------------------------------------------- */
  it("GET /api/analytics should return weekly data and stats for logged in user", async () => {
    mockRequirePro.mockResolvedValue({
      ok: true,
      session: { user: { id: 7 } },
    } as never);

    mockPrisma.dailySummary.findMany.mockResolvedValue([
      {
        id: 1,
        userId: 7,
        date: new Date(),
        totalCalories: 1900,
        totalProtein: 110,
        targetCalories: 2000,
        targetProtein: 100,
      },
    ]);

    mockPrisma.profile.findUnique.mockResolvedValue({
      id: 1,
      userId: 7,
      targetCalories: 2000,
      targetProtein: 100,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    const request = new NextRequest("http://localhost/api/analytics?days=7");
    const response = await getAnalytics(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.weeklyData).toHaveLength(7);
    expect(body.stats).toBeDefined();
    expect(body.stats.targetCal).toBe(2000);
  });

  it("GET /api/analytics should use Thai weekday names when locale=th", async () => {
    mockRequirePro.mockResolvedValue({
      ok: true,
      session: { user: { id: 7 } },
    } as never);

    mockPrisma.dailySummary.findMany.mockResolvedValue([]);
    mockPrisma.profile.findUnique.mockResolvedValue({
      id: 1,
      userId: 7,
      targetCalories: 2000,
      targetProtein: 100,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    const request = new NextRequest(
      "http://localhost/api/analytics?days=7&locale=th",
    );
    const response = await getAnalytics(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.weeklyData[0].day).toMatch(/^[\u0E00-\u0E7F.]+$/);
  });

  it("GET /api/analytics should return cached result if available", async () => {
    mockRequirePro.mockResolvedValue({
      ok: true,
      session: { user: { id: 7 } },
    } as never);
    const cachedData = {
      weeklyData: [{ day: "Mon", calories: 2000 }],
      stats: { averageCalories: 2000 },
    };
    mockGetCache.mockResolvedValueOnce(cachedData);

    const request = new NextRequest("http://localhost/api/analytics?days=7");
    const response = await getAnalytics(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual(cachedData);
  });

  it("GET /api/analytics should return 401 when user is not logged in", async () => {
    mockRequireAuth.mockResolvedValue({ ok: false, response: NextResponse.json({ message: "Unauthorized" }, { status: 401 }) });
    mockRequirePro.mockResolvedValue({ ok: false, response: NextResponse.json({ message: "Unauthorized" }, { status: 401 }) });

    const request = new NextRequest("http://localhost/api/analytics?days=7");
    const response = await getAnalytics(request);

    expect(response.status).toBe(401);
  });

  /* -------------------------------------------------------------------------- */
  /*                              WEBHOOK ENDPOINTS                             */
  /* -------------------------------------------------------------------------- */
  it("POST /api/webhook should process checkout.session.completed event successfully", async () => {
    mockConstructEvent.mockReturnValueOnce({
      id: "evt_123",
      type: "checkout.session.completed",
      data: {
        object: {
          subscription: "sub_123",
          customer: "cus_123",
          created: 1700000000,
          metadata: { userId: "7" },
        },
      },
    });

    mockRetrieveSubscription.mockResolvedValueOnce({
      status: "active",
      current_period_end: 1702592000,
    });

    (mockPrisma as MockPrisma).subscription = {
      update: vi.fn().mockResolvedValueOnce({
        id: 1,
        userId: 7,
        stripeCustomerId: "cus_123",
        plan: "PRO",
        startAt: new Date(1700000000 * 1000),
        endAt: new Date(1702592000 * 1000),
      }),
    };

    const request = new NextRequest("http://localhost/api/webhook", {
      method: "POST",
      headers: { "stripe-signature": "sig_mock" },
      body: JSON.stringify({ event: "dummy" }),
    });

    const response = await handleWebhook(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({ received: true });
    expect((mockPrisma as MockPrisma).subscription.update).toHaveBeenCalledWith(
      {
        where: { userId: 7 },
        data: expect.objectContaining({
          stripeCustomerId: "cus_123",
          plan: "PRO",
        }),
      },
    );
  });

  it("POST /api/webhook should return 400 when stripe signature is invalid", async () => {
    mockConstructEvent.mockImplementationOnce(() => {
      throw new Error("Invalid signature");
    });

    const request = new NextRequest("http://localhost/api/webhook", {
      method: "POST",
      headers: { "stripe-signature": "invalid_sig" },
      body: JSON.stringify({ event: "dummy" }),
    });

    const response = await handleWebhook(request);

    expect(response.status).toBe(400);
  });

  describe("Timezone handling before 07:00 UTC+7", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("POST /api/meals without date logs to Bangkok local date instead of previous UTC date", async () => {
      vi.useFakeTimers();
      // 2026-12-03 06:30:00 +07:00 === 2026-12-02 23:30:00 UTC
      vi.setSystemTime(new Date("2026-12-02T23:30:00.000Z"));

      mockAnalyzeFood.mockResolvedValue({
        foods: [{ name: "Porridge", amount: 1, unit: "bowl", calories: 250, protein: 10 }],
        estimatedCalories: 250,
        estimatedProtein: 10,
        note: "Breakfast",
      });
      mockQuotaCheck.mockResolvedValue(undefined);
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 7,
        subscription: { plan: "FREE" },
      } as never);
      mockPrisma.foodEntry.findMany.mockResolvedValue([]);

      const tx = {
        meal: { create: vi.fn().mockResolvedValue({ id: 44 }) },
        foodEntry: { createMany: vi.fn().mockResolvedValue([]), create: vi.fn() },
        profile: { findUnique: vi.fn().mockResolvedValue({ targetCalories: 2000, targetProtein: 120 }) },
        dailySummary: { upsert: vi.fn().mockResolvedValue({ id: 10 }) },
      };
      mockPrisma.$transaction.mockImplementation(async (callback) => callback(tx as never));

      const response = await createMeal(
        new NextRequest("http://localhost/api/meals", {
          method: "POST",
          body: JSON.stringify({
            mealText: "Porridge",
            mealType: "BREAKFAST",
            timezone: -420,
          }),
        }),
      );

      expect(response.status).toBe(200);
      expect(tx.dailySummary.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId_date: {
              userId: 7,
              date: new Date("2026-12-03T00:00:00.000Z"),
            },
          },
          create: expect.objectContaining({
            date: new Date("2026-12-03T00:00:00.000Z"),
          }),
        }),
      );
    });

    it("GET /api/meals/daily queries exact UTC window for UTC+7 local day", async () => {
      mockPrisma.meal.findMany.mockResolvedValue([]);

      const response = await getDailyMeals(
        new NextRequest("http://localhost/api/meals/daily?date=2026-12-03&timezone=-420"),
      );

      expect(response.status).toBe(200);
      expect(mockPrisma.meal.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: 7,
            createdAt: {
              gte: new Date("2026-12-02T17:00:00.000Z"),
              lte: new Date("2026-12-03T16:59:59.999Z"),
            },
          },
        }),
      );
    });

    it("DELETE /api/meals/:id rolls back the local Bangkok day summary for meals logged before 07:00", async () => {
      mockPrisma.meal.findFirst.mockResolvedValue({
        id: 21,
        userId: 7,
        mealType: "BREAKFAST",
        // 2026-12-03 06:15 +07:00
        createdAt: new Date("2026-12-02T23:15:00.000Z"),
        foodEntries: [
          { id: 1, mealId: 21, foodName: "Eggs", amount: 1, unit: "plate", calories: 200, protein: 14 },
        ],
      } as never);
      mockPrisma.dailySummary.findFirst.mockResolvedValue({
        id: 55,
        userId: 7,
        date: new Date("2026-12-03T00:00:00.000Z"),
        totalCalories: 500,
        totalProtein: 30,
        targetCalories: 2000,
        targetProtein: 120,
      } as never);
      const tx = {
        dailySummary: { update: vi.fn().mockResolvedValue({}) },
        meal: { delete: vi.fn().mockResolvedValue({}) },
      };
      mockPrisma.$transaction.mockImplementation(async (callback) => callback(tx as never));

      const response = await deleteMeal(
        new NextRequest("http://localhost/api/meals/21?timezone=-420", { method: "DELETE" }),
        { params: Promise.resolve({ id: "21" }) },
      );

      expect(response.status).toBe(200);
      expect(mockPrisma.dailySummary.findFirst).toHaveBeenCalledWith({
        where: {
          userId: 7,
          date: {
            gte: new Date("2026-12-03T00:00:00.000Z"),
            lte: new Date("2026-12-03T23:59:59.999Z"),
          },
        },
      });
      expect(tx.dailySummary.update).toHaveBeenCalledWith({
        where: { id: 55 },
        data: { totalCalories: 300, totalProtein: 16 },
      });
    });

    it("GET /api/analytics includes today's summary before 07:00 UTC+7", async () => {
      vi.useFakeTimers();
      // 2026-12-03 06:30:00 +07:00
      vi.setSystemTime(new Date("2026-12-02T23:30:00.000Z"));

      mockRequirePro.mockResolvedValue({
        ok: true,
        session: { user: { id: 7 } },
      } as never);
      mockPrisma.dailySummary.findMany.mockResolvedValue([
        {
          id: 1,
          userId: 7,
          date: new Date("2026-12-03T00:00:00.000Z"),
          totalCalories: 450,
          totalProtein: 25,
          targetCalories: 2000,
          targetProtein: 120,
        },
      ]);
      mockPrisma.profile.findUnique.mockResolvedValue({
        id: 1,
        userId: 7,
        targetCalories: 2000,
        targetProtein: 120,
      } as never);

      const response = await getAnalytics(
        new NextRequest("http://localhost/api/analytics?days=7&timezone=-420"),
      );
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(mockPrisma.dailySummary.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: 7,
            date: {
              gte: new Date("2026-11-27T00:00:00.000Z"),
              lte: new Date("2026-12-03T23:59:59.999Z"),
            },
          },
        }),
      );
      expect(body.weeklyData[6]).toMatchObject({
        date: "2026-12-03T00:00:00.000Z",
        calories: 450,
        protein: 25,
      });
    });
  });
});
