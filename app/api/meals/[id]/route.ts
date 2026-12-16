import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/access";
import { errorResponse, rateLimitResponse } from "@/lib/http/http";
import { mealService } from "@/lib/services/meal.service";
import { publishMealEvent } from "@/lib/realtime/publisher";
import { parseTimezoneOffset } from "@/lib/date";
import { checkRateLimitPolicy } from "@/lib/rate-limit/rate-limit";
/**
 * DELETE /api/meals/:id — ลบมื้ออาหาร 1 มื้อ
 * (การหักแคลอรีคืนจากสรุปรายวันอยู่ใน meal.service → meal.repository ที่เดียว
 *  ทำให้ไม่ต้องเขียนสูตรคำนวณซ้ำแบบเดิมอีก)
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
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

  const { id } = await params;
  const mealId = Number(id);

  if (!Number.isInteger(mealId) || mealId <= 0) {
    return NextResponse.json(
      {
        success: false,
        message: "Invalid meal ID",
      },
      { status: 400 }
    );
  }

  const tzOffset = parseTimezoneOffset(request.nextUrl.searchParams.get("timezone"));

  try {
    // 3) service ตรวจว่าเป็นมื้อของผู้ใช้คนนี้จริง แล้วลบ + หักยอดออกจากสรุปรายวัน
    await mealService.deleteMeal(mealId, userId, tzOffset);

    // 4) ส่ง Event ไปให้ Browser ผ่าน Redis
    await publishMealEvent({
      type: "meal.deleted",
      userId: String(userId),
    });

    return NextResponse.json({ message: "Meal deleted successfully" });
  } catch (error) {
    return errorResponse(error, {
      status: 503,
      message: "Internal server error",
      log: "Meal delete error",
      context: { mealId, userId },
    });
  }
}
