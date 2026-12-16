import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/access";
import prisma from "@/lib/db/prisma";
import { checkRateLimitPolicy } from "@/lib/rate-limit/rate-limit";
import { rateLimitResponse } from "@/lib/http/http";
import { logger } from "@/lib/logger";
import { MealType } from "@/app/generated/prisma/enums";
import { Prisma } from "@/app/generated/prisma/client";

export async function GET(request: NextRequest) {
  // // เช็ค Rate Limit ตาม IP
  const rateLimitIP = await checkRateLimitPolicy(request, "adminFoodsIP");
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
  const rateLimitID = await checkRateLimitPolicy(request, "adminFoods", String(adminId), "key")
  if (!rateLimitID.success) {
    return rateLimitResponse(rateLimitID);
  }

  try {
    const { searchParams } = request.nextUrl;
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get("limit") || "10", 10)));
    const search = searchParams.get("search")?.trim() || "";

    // Support filtering by mealType or meal parameter
    const mealParam = (searchParams.get("mealType") || searchParams.get("meal"))?.toUpperCase();

    const where: Prisma.FoodEntryWhereInput = {};

    if (search) {
      where.OR = [
        { foodName: { contains: search, mode: "insensitive" } },
        {
          meal: {
            user: {
              OR: [
                { name: { contains: search, mode: "insensitive" } },
                { email: { contains: search, mode: "insensitive" } },
              ],
            },
          },
        },
      ];
    }

    if (mealParam && Object.values(MealType).includes(mealParam as MealType)) {
      where.meal = {
        mealType: mealParam as MealType,
      };
    }

    const skip = (page - 1) * limit;

    const [total, foodEntries] = await Promise.all([
      prisma.foodEntry.count({ where }),
      prisma.foodEntry.findMany({
        where,
        skip,
        take: limit,
        orderBy: { id: "desc" },
        include: {
          meal: {
            select: {
              id: true,
              mealType: true,
              createdAt: true,
              userId: true,
              user: {
                select: {
                  id: true,
                  name: true,
                  email: true,
                },
              },
            },
          },
        },
      }),
    ]);

    const totalPages = Math.ceil(total / limit);

    return NextResponse.json({
      foodEntries,
      foods: foodEntries, // provided for compatibility with different frontend conventions
      pagination: {
        total,
        page,
        limit,
        totalPages,
      },
    });
  } catch (error) {
    logger.error({ err: error, userId: session.user.id }, "Admin foods GET error");
    return NextResponse.json({ message: "Internal server error" }, { status: 500 });
  }
}
