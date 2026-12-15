import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/access";
import prisma from "@/lib/db/prisma";
import { checkRateLimitPolicy } from "@/lib/rate-limit/rate-limit";
import { rateLimitResponse } from "@/lib/http/http";
import { logger } from "@/lib/logger";
import {
  getLocalDateString,
  getLocalDayUtcBounds,
  parseTimezoneOffset,
  shiftDateString,
} from "@/lib/date";

export async function GET(request: NextRequest) {
  // // เช็ค Rate Limit ตาม IP
  const rateLimitIP = await checkRateLimitPolicy(request, "adminDashboardIP");
  if (!rateLimitIP.success) {
    return rateLimitResponse(rateLimitIP);
  }

  const auth = await requireAdmin(request);
  if (!auth.ok) {
    return auth.response;
  }


  const session = auth.session
  const adminId = Number(session.user.id)

  // เช็ค Rate Limit ตาม ID
  const rateLimitID = await checkRateLimitPolicy(request, "adminDashboard", String(adminId), "key")
  if (!rateLimitID.success) {
    return rateLimitResponse(rateLimitID);
  }

  try {
    // คำนวณจุดเริ่มต้นของวันนี้และย้อนหลัง 6 วันตาม timezone ของแอดมิน (ค่าเริ่มต้น UTC+7)
    // เพื่อไม่ให้ขึ้นอยู่กับ timezone ของเครื่อง server
    const tzOffset = parseTimezoneOffset(request.nextUrl.searchParams.get("timezone"));
    const todayStr = getLocalDateString(new Date(), tzOffset);
    const sevenDaysAgoStr = shiftDateString(todayStr, -6);

    const { startUtc: today } = getLocalDayUtcBounds(todayStr, tzOffset);
    const { startUtc: sevenDaysAgo } = getLocalDayUtcBounds(sevenDaysAgoStr, tzOffset);

    const [todayCount, past7DaysCount, totalCount] = await Promise.all([
      prisma.meal.count({
        where: {
          createdAt: {
            gte: today,
          },
        },
      }),
      prisma.meal.count({
        where: {
          createdAt: {
            gte: sevenDaysAgo,
          },
        },
      }),
      prisma.meal.count(),
    ]);

    return NextResponse.json({
      today: todayCount,
      past7Days: past7DaysCount,
      total: totalCount,
    });
  } catch (error) {
    logger.error({ err: error, userId: session.user.id }, "Admin dashboard AI usage GET error");
    return NextResponse.json({ message: "Internal server error" }, { status: 500 });
  }
}
