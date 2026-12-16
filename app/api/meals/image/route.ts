import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/access";
import { checkRateLimitPolicy } from "@/lib/rate-limit/rate-limit";
import { errorResponse, rateLimitResponse } from "@/lib/http/http";
import { withIdempotency } from "@/lib/http/idempotency";
import { imageMealSchema } from "@/lib/validation/meal";
import { validateImageBase64 } from "@/lib/validation/image";
import { mealService } from "@/lib/services/meal.service";
import { publishMealEvent } from "@/lib/realtime/publisher";

export async function POST(request: NextRequest) {
  const auth = await requireAuth();

  if (!auth.ok) {
    return auth.response;
  }

  const session = auth.session;
  const userId = Number(session.user.id);


  const rateLimit = await checkRateLimitPolicy(request, "mealsImage", String(userId), "key");

  if (!rateLimit.success) {
    return rateLimitResponse(rateLimit);
  }

  // ครอบด้วย Idempotency-Key ป้องกันการส่งรูปให้ AI วิเคราะห์ซ้ำและหัก quota ซ้ำ
  return withIdempotency(request, "meals:image", userId, async () => {
    const body = await request.json();
    const validation = imageMealSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        { message: validation.error.issues[0]?.message || "Invalid input" },
        { status: 400 },
      );
    }

    // ตรวจขนาดไฟล์จริงและ Magic Bytes ป้องกัน MIME spoofing และไฟล์ปลอมส่งเข้า Gemini
    const imageCheck = validateImageBase64(validation.data.base64Data);
    if (!imageCheck.ok) {
      return NextResponse.json({ message: imageCheck.message }, { status: 400 });
    }

    try {
      // ใช้ mimeType ที่ตรวจได้จาก Magic Bytes จริง แทนค่าที่ client ส่งมา
      const result = await mealService.createMealFromImage(userId, {
        ...validation.data,
        mimeType: imageCheck.mimeType,
      });

      await publishMealEvent({
        type: "meal.created",
        userId: String(userId),
      });

      return NextResponse.json({
        message: "Meal image analyzed and saved successfully",
        aiAnalysis: result.aiAnalysis,
        mealId: result.mealId,
        totalCalories: result.totalCalories,
        totalProtein: result.totalProtein,
        status: 201,
      });
    } catch (error) {
      return errorResponse(error, {
        status: 503,
        message: "Internal server error during image analysis",
        log: "Meal image POST error",
        context: { userId },
      });
    }
  });
}
