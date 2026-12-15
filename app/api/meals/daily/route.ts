import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/access";
import { checkRateLimitPolicy } from "@/lib/rate-limit/rate-limit";
import { errorResponse, rateLimitResponse } from "@/lib/http/http";
import { mealService } from "@/lib/services/meal.service";
import { parseTimezoneOffset } from "@/lib/date";

/**
 * GET /api/meals/daily?date=2026-08-26 — ดึงมื้ออาหารทั้งหมดของวันนั้น
 * (เดิม route นี้มี query + cache + date logic ซ้ำกับ meals/route.ts ตอนนี้ย้ายไป service หมดแล้ว)
 */
export async function GET(request: NextRequest) {
  // 1) ต้องล็อกอินก่อน
  const auth = await requireAuth();

  if (!auth.ok) {
    return auth.response;
  }

  const session = auth.session;
  const userId = Number(session.user.id);

  // 2) จำกัดจำนวนครั้งที่เรียกต่อ userId
  const rateLimit = await checkRateLimitPolicy(request, "favorite", String(userId), "key");

  if (!rateLimit.success) {
    return rateLimitResponse(rateLimit);
  }

  // 3) อ่านวันที่จาก URL (รูปแบบ YYYY-MM-DD) และ timezone offset (นาที; ถ้าไม่ส่งใช้ค่าเริ่มต้น UTC+7)
  const date = request.nextUrl.searchParams.get("date");
  const tzOffset = parseTimezoneOffset(request.nextUrl.searchParams.get("timezone"));

  try {
    // 4) service ตรวจวันที่ + จัดการ cache + ดึงข้อมูลให้
    const meals = await mealService.getDailyMeals(userId, date, tzOffset);

    return NextResponse.json({ meals }, { status: 200 });
  } catch (error) {
    return errorResponse(error, {
      status: 500,
      message: "Internal server error",
      log: "Daily meals GET error",
      context: { userId, date },
    });
  }
}
