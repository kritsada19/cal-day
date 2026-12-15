import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { checkRateLimitPolicy } from "@/lib/rate-limit/rate-limit";
import { rateLimitResponse } from "@/lib/http/http";
import { logger } from "@/lib/logger";
import { Role, Plan } from "@/app/generated/prisma/enums";
import { Prisma } from "@/app/generated/prisma/client";
import { requireAdmin } from "@/lib/auth/access";

export async function GET(request: NextRequest) {
  const rateLimitIP = await checkRateLimitPolicy(request, "adminUsersIP");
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
  const rateLimitID = await checkRateLimitPolicy(request, "adminUsers", String(adminId), "key")
  if (!rateLimitID.success) {
    return rateLimitResponse(rateLimitID);
  }

  try {
    const { searchParams } = request.nextUrl;
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get("limit") || "10", 10)));
    const search = searchParams.get("search")?.trim() || "";
    const roleParam = searchParams.get("role")?.toUpperCase();
    const planParam = searchParams.get("plan")?.toUpperCase();

    const where: Prisma.UserWhereInput = {};

    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
      ];
    }

    if (roleParam && Object.values(Role).includes(roleParam as Role)) {
      where.role = roleParam as Role;
    }

    if (planParam && Object.values(Plan).includes(planParam as Plan)) {
      where.subscription = {
        plan: planParam as Plan,
      };
    }

    const skip = (page - 1) * limit;

    const [total, users] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          name: true,
          email: true,
          emailVerified: true,
          image: true,
          role: true,
          createdAt: true,
          updatedAt: true,
          subscription: {
            select: {
              plan: true,
              status: true,
              startAt: true,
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
            },
          },
        },
      }),
    ]);

    const totalPages = Math.ceil(total / limit);

    return NextResponse.json({
      users,
      pagination: {
        total,
        page,
        limit,
        totalPages,
      },
    });
  } catch (error) {
    logger.error({ err: error, userId: session.user.id }, "Admin users GET error");
    return NextResponse.json({ message: "Internal server error" }, { status: 500 });
  }
}
