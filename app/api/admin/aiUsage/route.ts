import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/access";
import prisma from "@/lib/db/prisma";
import { checkRateLimitPolicy } from "@/lib/rate-limit/rate-limit";
import { rateLimitResponse } from "@/lib/http/http";
import { logger } from "@/lib/logger";
import {
  formatUtcDateString,
  getLocalDateString,
  getLocalDayUtcBounds,
  parseTimezoneOffset,
  shiftDateString,
} from "@/lib/date";

const MAX_LIMIT = 100;

/**
 * GET /api/admin/aiUsage?page=1&limit=20
 * ดึงรายการ AiUsageLog พร้อมข้อมูลสรุปต้นทุนและกราฟ (เฉพาะ ADMIN เท่านั้น)
 */
export async function GET(request: NextRequest) {
  // 1) จำกัดอัตราการเรียกใช้งาน (Rate Limit)
  const rateLimitIP = await checkRateLimitPolicy(request, "adminDashboardIP");
  if (!rateLimitIP.success) {
    return rateLimitResponse(rateLimitIP);
  }

  // 2) ตรวจสอบสิทธิ์ ADMIN
  const auth = await requireAdmin(request);
  if (!auth.ok) {
    return auth.response;
  }

  // เช็ค Rate Limit ตาม ID
  const adminId = Number(auth.session.user.id);
  const rateLimitID = await checkRateLimitPolicy(request, "adminDashboard", String(adminId), "key")
  if (!rateLimitID.success) {
    return rateLimitResponse(rateLimitID);
  }

  // 3) ตรวจสอบและจำกัดขอบเขต Pagination ป้องกัน query ใหญ่เกินไป (DoS)
  const rawPage = Number(request.nextUrl.searchParams.get("page") ?? "1");
  const rawLimit = Number(request.nextUrl.searchParams.get("limit") ?? "20");
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const limit =
    Number.isInteger(rawLimit) && rawLimit > 0
      ? Math.min(rawLimit, MAX_LIMIT)
      : 20;
  const skip = (page - 1) * limit;

  try {
    // ใช้ timezone ของแอดมิน (ค่าเริ่มต้น UTC+7) ทั้งช่วงเวลาค้นหาและการจัดกลุ่มรายวัน/รายเดือน
    // เพื่อไม่ให้การใช้งาน AI ช่วง 00:00 - 06:59 น. ถูกนับรวมไปอยู่กับวันก่อนหน้าแบบ UTC
    const tzOffset = parseTimezoneOffset(request.nextUrl.searchParams.get("timezone"));
    const todayStr = getLocalDateString(new Date(), tzOffset);
    const thirtyDaysAgoStr = shiftDateString(todayStr, -30);
    const [ty, tm, td] = todayStr.split("-").map(Number);
    const twelveMonthsAgoStr = formatUtcDateString(new Date(Date.UTC(ty - 1, tm - 1, td)));

    const { startUtc: thirtyDaysAgo } = getLocalDayUtcBounds(thirtyDaysAgoStr, tzOffset);
    const { startUtc: twelveMonthsAgo } = getLocalDayUtcBounds(twelveMonthsAgoStr, tzOffset);

    const [
      logs,
      total,
      totalRequests,
      failedRequests,
      usageAggregate,
      distinctUsers,
      topUserGroups,
      recentCostLogs,
    ] = await Promise.all([
      prisma.aiUsageLog.findMany({
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          userId: true,
          endpoint: true,
          model: true,
          inputTokens: true,
          outputTokens: true,
          costUsd: true,
          success: true,
          errorCode: true,
          createdAt: true,
          user: {
            select: {
              name: true,
              email: true,
            },
          },
        },
      }),
      prisma.aiUsageLog.count(),
      prisma.aiUsageLog.count(),
      prisma.aiUsageLog.count({ where: { success: false } }),
      prisma.aiUsageLog.aggregate({
        _sum: {
          inputTokens: true,
          outputTokens: true,
          costUsd: true,
        },
      }),
      prisma.aiUsageLog.groupBy({ by: ["userId"] }),
      prisma.aiUsageLog.groupBy({
        by: ["userId"],
        _sum: { costUsd: true },
        _count: { id: true },
        orderBy: { _sum: { costUsd: "desc" } },
        take: 5,
      }),
      prisma.aiUsageLog.findMany({
        where: { createdAt: { gte: twelveMonthsAgo } },
        select: { createdAt: true, costUsd: true },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    const dailyMap = new Map<string, { day: string; costUsd: number; requests: number }>();
    const monthlyMap = new Map<string, { month: string; costUsd: number; requests: number }>();

    for (const item of recentCostLogs) {
      const localDay = getLocalDateString(item.createdAt, tzOffset);
      const monthKey = `${localDay.slice(0, 7)}-01T00:00:00.000Z`;
      const mEntry = monthlyMap.get(monthKey) ?? { month: monthKey, costUsd: 0, requests: 0 };
      mEntry.costUsd = Number((mEntry.costUsd + item.costUsd).toFixed(6));
      mEntry.requests += 1;
      monthlyMap.set(monthKey, mEntry);

      if (item.createdAt >= thirtyDaysAgo) {
        const dayKey = `${localDay}T00:00:00.000Z`;
        const dEntry = dailyMap.get(dayKey) ?? { day: dayKey, costUsd: 0, requests: 0 };
        dEntry.costUsd = Number((dEntry.costUsd + item.costUsd).toFixed(6));
        dEntry.requests += 1;
        dailyMap.set(dayKey, dEntry);
      }
    }

    const dailyCosts = Array.from(dailyMap.values());
    const monthlyCosts = Array.from(monthlyMap.values());

    const totalCostUsd = Number((usageAggregate._sum.costUsd ?? 0).toFixed(6));
    const activeAiUsers = distinctUsers.length;
    const avgCostPerUserUsd =
      activeAiUsers > 0 ? Number((totalCostUsd / activeAiUsers).toFixed(6)) : 0;
    const failureRate =
      totalRequests > 0 ? Number(((failedRequests / totalRequests) * 100).toFixed(2)) : 0;

    const topUserIds = topUserGroups.map((g) => g.userId);
    const topUsersInfo =
      topUserIds.length > 0
        ? await prisma.user.findMany({
          where: { id: { in: topUserIds } },
          select: { id: true, name: true, email: true },
        })
        : [];
    const userMap = new Map(topUsersInfo.map((u) => [u.id, u]));

    return NextResponse.json(
      {
        logs,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
        costMonitoring: {
          totalRequests,
          failedRequests,
          failureRate,
          totalInputTokens: usageAggregate._sum.inputTokens ?? 0,
          totalOutputTokens: usageAggregate._sum.outputTokens ?? 0,
          totalCostUsd,
          avgCostPerUserUsd,
          dailyCosts,
          monthlyCosts,
          topUsers: topUserGroups.map((g) => ({
            userId: g.userId,
            name: userMap.get(g.userId)?.name ?? null,
            email: userMap.get(g.userId)?.email ?? null,
            requests: g._count.id,
            costUsd: Number((g._sum.costUsd ?? 0).toFixed(6)),
          })),
        },
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (error) {
    logger.error(
      { err: error, adminId: auth.session.user.id },
      "Admin AI usage logs GET error",
    );
    return NextResponse.json(
      { message: "Internal server error" },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
