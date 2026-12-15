import { NextResponse, NextRequest } from "next/server";
import { requireAuth } from "@/lib/auth/access";
import prisma from "@/lib/db/prisma";
import { buildProfileNutritionSummary, calculateDailyNutritionTargets } from "@/lib/nutrition";
import { getUserAiQuota } from "@/lib/services/ai-quota";
import { checkRateLimitPolicy } from "@/lib/rate-limit/rate-limit";
import { rateLimitResponse } from "@/lib/http/http";
import { logger } from "@/lib/logger";
import { getCache, setCache, deleteUserCache } from "@/lib/cache";
import { publishProfileUpdate } from "@/lib/realtime/publisher";
import { profileSchema } from "@/lib/validation/profile";
import {
  getLocalDateString,
  getUtcDayRange,
  parseTimezoneOffset,
} from "@/lib/date";

export async function GET(request: NextRequest) {
  const auth = await requireAuth();


  if (!auth.ok) {
    return auth.response;
  }

  const session = auth.session;
  const userId = Number(session.user.id);


  const rateLimit = await checkRateLimitPolicy(request, "profile", String(userId), "key");

  if (!rateLimit.success) {
    return rateLimitResponse(rateLimit);
  }

  const tzOffset = parseTimezoneOffset(request.nextUrl.searchParams.get("timezone"));
  const todayStr = getLocalDateString(new Date(), tzOffset);

  try {
    // ใส่วันที่ท้องถิ่นไว้ใน cacheKey เพื่อไม่ให้ข้อมูลของเมื่อวานค้างหลังเที่ยงคืน
    const cacheKey = `cache:user:${userId}:profile:${todayStr}`;
    const cachedData = await getCache(cacheKey);

    if (cachedData) {
      return NextResponse.json(cachedData, { status: 200 });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        subscription: {
          select: {
            plan: true,
            endAt: true,
          },
        },
        profile: {
          select: {
            gender: true,
            age: true,
            weight: true,
            height: true,
            exerciseLevel: true,
            goal: true,
            bmr: true,
            tdee: true,
            targetCalories: true,
            targetProtein: true,
          },
        },
      },
    });

    if (!user) {
      return NextResponse.json(
        { message: "User not found" },
        { status: 404 }
      );
    }

    const plan = user.subscription?.plan;
    const isPro = plan === "PRO";

    const aiQuota = await getUserAiQuota(userId, plan);

    const { startOfDay, endOfDay } = getUtcDayRange(todayStr);

    const dailySummary = await prisma.dailySummary.findFirst({
      where: {
        userId,
        date: {
          gte: startOfDay,
          lte: endOfDay,
        },
      },
      select: {
        totalCalories: true,
        totalProtein: true,
      },
    });

    const summary = buildProfileNutritionSummary(
      user?.profile,
      dailySummary?.totalCalories ?? 0,
      dailySummary?.totalProtein ?? 0
    );

    const responseData = {
      ...user,
      ...summary,
      isPro,
      aiUsage: aiQuota.usage,
      aiLimit: aiQuota.limit,
      aiRemaining: aiQuota.remaining,
    };

    await setCache(cacheKey, responseData, 300);

    return NextResponse.json(responseData);
  } catch (error) {
    logger.error({ err: error, userId }, "Profile GET error");
    return NextResponse.json({ message: "Database unavailable" }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const auth = await requireAuth();


  if (!auth.ok) {
    return auth.response;
  }

  const session = auth.session;
  const userId = Number(session.user.id);


  const rateLimit = await checkRateLimitPolicy(request, "profile", String(userId), "key");

  if (!rateLimit.success) {
    return rateLimitResponse(rateLimit);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { message: "Invalid JSON payload" },
      { status: 400 }
    );
  }

  // ตรวจสอบชนิดข้อมูล enum และขอบเขตตัวเลขด้วย Zod ก่อนนำไปคำนวณหรือบันทึกลง DB
  const validation = profileSchema.safeParse(body);
  if (!validation.success) {
    return NextResponse.json(
      { message: validation.error.issues[0]?.message || "Invalid profile input" },
      { status: 400 }
    );
  }

  const { gender, age, weight, height, exerciseLevel, goal, timezone } = validation.data;
  const tzOffset = parseTimezoneOffset(
    timezone ?? new URL(request.url).searchParams.get("timezone"),
  );

  const profileData = {
    gender,
    age,
    weight,
    height,
    exerciseLevel,
    goal,
  };

  const nutritionTargets = calculateDailyNutritionTargets(profileData);

  if (!nutritionTargets) {
    return NextResponse.json(
      { message: "Unable to calculate nutrition targets from the provided profile" },
      { status: 400 }
    );
  }

  const profilePayload = {
    ...profileData,
    bmr: nutritionTargets.bmr,
    tdee: nutritionTargets.tdee,
    targetCalories: nutritionTargets.calories,
    targetProtein: nutritionTargets.protein,
  };

  try {
    const userId = Number(session.user.id);
    const existingProfile = await prisma.profile.findUnique({
      where: { userId },
    });

    const profile = existingProfile
      ? await prisma.profile.update({
        where: { userId },
        data: profilePayload,
      })
      : await prisma.profile.create({
        data: {
          userId,
          ...profilePayload,
        },
      });

    // sync target ใหม่เข้า DailySummary ของวันนี้ทันที (ถ้ามี)
    // ใช้ tzOffset ของผู้ใช้ (ค่าเริ่มต้น UTC+7) เพื่อไม่ให้อัปเดตผิดวันเมื่อ server รันเป็น UTC
    const { startOfDay: todayStart, endOfDay: todayEnd } = getUtcDayRange(undefined, tzOffset);

    await prisma.dailySummary.updateMany({
      where: {
        userId,
        date: {
          gte: todayStart,
          lte: todayEnd,
        },
      },
      data: {
        targetCalories: nutritionTargets.calories,
        targetProtein: nutritionTargets.protein,
      },
    });

    // publish event ไปยังผู้ใช้คนนั้น
    await publishProfileUpdate(session.user.id.toString());

    const summary = buildProfileNutritionSummary(profile, 0, 0);

    await deleteUserCache(userId);

    return NextResponse.json({ profile, ...summary, message: "Profile saved successfully" });
  } catch (error) {
    logger.error({ err: error, userId: session.user.id }, "Profile POST error");
    return NextResponse.json({ message: "Database unavailable" }, { status: 503 });
  }
}
