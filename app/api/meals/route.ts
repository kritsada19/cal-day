import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/access";
import { checkRateLimitPolicy } from "@/lib/rate-limit/rate-limit";
import { errorResponse, rateLimitResponse } from "@/lib/http/http";
import { withIdempotency } from "@/lib/http/idempotency";
import { mealSchema } from "@/lib/validation/meal";
import { mealService } from "@/lib/services/meal.service";
import { publishMealEvent } from "@/lib/realtime/publisher";

/**
 * route handler = "พนักงานต้อนรับ" ของร้านอาหาร
 * หน้าที่มีแค่: รับ request → ตรวจ rate limit / session / ข้อมูล → เรียก service → ตอบกลับ
 * ส่วนกฎธุรกิจทั้งหมดอยู่ใน lib/services/meal.service.ts
 */

/**
 * POST /api/meals — บันทึกมื้ออาหาร 1 มื้อ
 */
export async function POST(request: NextRequest) {
  // 1) ต้อง login ก่อน
  const auth = await requireAuth();


  if (!auth.ok) {
    return auth.response;
  }

  const session = auth.session;
  const userId = Number(session.user.id);

  // 2) เชค rate limit ว่าครบหรือยัง
  const rateLimit = await checkRateLimitPolicy(request, "meals", String(userId), "key");

  if (!rateLimit.success) {
    return rateLimitResponse(rateLimit);
  }

  // 3) ครอบด้วย Idempotency-Key ป้องกันการสร้างมื้อซ้ำและหัก AI quota ซ้ำเมื่อกดเบิ้ลหรือ retry
  return withIdempotency(request, "meals:create", userId, async () => {
    // 4) ตรวจรูปแบบข้อมูลที่ส่งมา (mealText / mealType / date)
    const body = await request.json();
    const validation = mealSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        { message: validation.error.issues[0]?.message || "Invalid input" },
        { status: 400 },
      );
    }

    try {
      // 5) งานทั้งหมดเป็นของ service — บรรทัดเดียวจบ
      const result = await mealService.createMeal(userId, validation.data);

      // 6) ส่ง Event ไปให้ Browser ผ่าน Redis
      await publishMealEvent({
        type: "meal.created",
        userId: String(userId),
      });

      // 7) ตอบกลับผลลัพธ์
      return NextResponse.json({
        message: "Meal created successfully",
        aiAnalysis: result.aiAnalysis,
        mealId: result.mealId,
        totalCalories: result.totalCalories,
        totalProtein: result.totalProtein,
        status: 201,
      });
    } catch (error) {
      return errorResponse(error, {
        status: 503,
        message: "Internal server error",
        log: "Meal POST error",
        context: { userId },
      });
    }
  });
}

/**
 * GET /api/meals?year=2026&month=8 — ดึงสรุปรายวันของเดือนนั้น (ใช้ทำปฏิทิน)
 */
export async function GET(request: NextRequest) {
  // 1) ต้องล็อกอินก่อน
  const auth = await requireAuth();
  if (!auth.ok) {
    return auth.response;
  }

  const userId = Number(auth.session.user.id);

  // 2) จำกัดจำนวนครั้งที่เรียกต่อ userId
  const rateLimit = await checkRateLimitPolicy(request, "meals", String(userId), "key");

  if (!rateLimit.success) {
    return rateLimitResponse(rateLimit);
  }

  // 3) อ่านพารามิเตอร์จาก URL
  const year = Number(request.nextUrl.searchParams.get("year"));
  const month = Number(request.nextUrl.searchParams.get("month"));

  try {
    // 4) service เป็นคนตรวจค่าที่ส่งมา + จัดการ cache ให้
    const summaries = await mealService.getMonthlySummaries(
      userId,
      year,
      month,
    );

    return NextResponse.json({ summaries }, { status: 200 });
  } catch (error) {
    return errorResponse(error, {
      status: 500,
      message: "Internal server error",
      log: "Meals GET error",
      context: { userId, year, month },
    });
  }
}
