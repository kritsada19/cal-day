import { NextResponse } from "next/server";
import { requirePro } from "@/lib/auth/access";
import prisma from "@/lib/db/prisma";
import { checkRateLimitPolicy } from "@/lib/rate-limit";
import { rateLimitResponse } from "@/lib/http/http";
import { logger } from "@/lib/logger";
import { getCache, setCache } from "@/lib/cache";
import {
  formatUtcDateString,
  getLocalDateString,
  getUtcDayRange,
  parseTimezoneOffset,
  shiftDateString,
} from "@/lib/date";

export async function GET(request: Request) {
  const rateLimit = await checkRateLimitPolicy(request, "analytics");

  if (!rateLimit.success) {
    return rateLimitResponse(rateLimit);
  }

  // ตรวจสอบวว่ามี session ที่ใช้งานได้และเป็น pro user หรือไม่
  const auth = await requirePro();

  if (!auth.ok) {
    return auth.response;
  }

  const session = auth.session;

  const { searchParams } = new URL(request.url);
  const days = parseInt(searchParams.get("days") || "7", 10);
  const locale = searchParams.get("locale") === "th" ? "th" : "en-US";
  const tzOffset = parseTimezoneOffset(searchParams.get("timezone"));
  const todayStr = getLocalDateString(new Date(), tzOffset);

  try {
    const userId = Number(session.user.id);
    // แยก cache ตามวันที่ท้องถิ่นเพื่อไม่ให้ค้างข้ามเที่ยงคืนของแต่ละ timezone
    const cacheKey = `cache:user:${userId}:analytics:${days}:${locale}:${todayStr}`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return NextResponse.json(cached);
    }

    // DailySummary.date เก็บเป็น UTC midnight (00:00:00.000Z) จึงต้อง query ด้วยช่วง UTC midnight
    // ของ startDateStr ถึง todayStr (แทน lte: now ที่จะตัดข้อมูลวันนี้ทิ้งช่วงก่อน 07:00 น. UTC+7)
    const startDateStr = shiftDateString(todayStr, -(days - 1));
    const { startOfDay: startRange } = getUtcDayRange(startDateStr);
    const { endOfDay: endRange } = getUtcDayRange(todayStr);

    // ยิง query summaries และ profile พร้อมกันด้วย Promise.all เพื่อลดเวลาการรอ DB แบบเรียงคิว
    const [summaries, profile] = await Promise.all([
      prisma.dailySummary.findMany({
        where: {
          userId,
          date: {
            gte: startRange,
            lte: endRange,
          },
        },
        orderBy: {
          date: "asc",
        },
      }),
      // ดึง profile เผื่อใช้ targetCalories/targetProtein เป็นค่าเริ่มต้นของวันที่ยังไม่มี summary
      prisma.profile.findUnique({
        where: { userId },
      }),
    ]);

    const targetCal = profile?.targetCalories || 2000;
    const targetPro = profile?.targetProtein || 100;

    // Build the weekly data array, filling in missing days
    const weeklyData = [];
    let totalCal = 0;
    let daysOnTarget = 0;
    let currentStreak = 0;

    // Create an array of active days for streak calculation
    const activeDays = [];

    // แปลง summaries เป็น Map เพื่อค้นหาแบบ O(1) แทนการ .find() และสร้าง Date ใหม่ซ้ำทุกรอบใน loop
    const summaryMap = new Map(
      summaries.map((s) => [formatUtcDateString(new Date(s.date)), s]),
    );

    // สร้าง Intl.DateTimeFormat ครั้งเดียวนอก loop เพื่อลดการสร้าง formatter ซ้ำและลดภาระ GC
    const weekdayFormatter = new Intl.DateTimeFormat(locale, {
      weekday: "short",
      timeZone: "UTC",
    });

    for (let i = 0; i < days; i++) {
      const dayStr = shiftDateString(startDateStr, i);
      const [y, m, d] = dayStr.split("-").map(Number);

      // ใช้วันเวลาเที่ยง UTC กับ timeZone: "UTC" เพื่อไม่ให้ชื่อวันเปลี่ยนตาม timezone ของ server
      const displayDate = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
      const dayName = weekdayFormatter.format(displayDate);

      // ดึงข้อมูลวันนั้นจาก Map โดยตรง (DailySummary.date เก็บเป็น UTC midnight)
      const summaryForDate = summaryMap.get(dayStr);

      const calories = summaryForDate?.totalCalories || 0;
      const protein = summaryForDate?.totalProtein || 0;
      const dayTargetCal = summaryForDate?.targetCalories || targetCal;
      const dayTargetPro = summaryForDate?.targetProtein || targetPro;

      weeklyData.push({
        day: dayName,
        date: `${dayStr}T00:00:00.000Z`,
        calories,
        targetCal: dayTargetCal,
        protein,
        targetPro: dayTargetPro,
      });

      totalCal += calories;

      // Logic for On Target (within 10% of target or hit exactly)
      // For simplicity, let's say they hit the target if they are within 100 kcal of it, or under if goal is lose weight
      const isHit = calories > 0 && calories <= dayTargetCal + 100;
      activeDays.push(isHit);

      if (isHit) {
        daysOnTarget++;
        currentStreak++;
      } else if (
        calories > 0 ||
        dayStr !== todayStr
      ) {
        // Reset streak if missed a past day or logged over
        currentStreak = 0;
      }
    }

    const averageCalories = Math.round(totalCal / days);
    const consistencyScore = Math.round((daysOnTarget / days) * 100);

    const stats = {
      averageCalories,
      consistencyScore,
      currentStreak,
      activeDays,
      targetCal,
    };

    await setCache(cacheKey, { weeklyData, stats }, 300); // cache for 5 minutes
    return NextResponse.json({
      weeklyData,
      stats,
    });
  } catch (error) {
    logger.error({ err: error }, "Analytics GET error");
    return NextResponse.json(
      { message: "Database unavailable" },
      { status: 503 },
    );
  }
}
