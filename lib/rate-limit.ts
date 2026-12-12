import { redis } from "./db/redis";
import { logger } from "./logger";
import crypto from "crypto";
import { env } from "@/lib/env";

export interface RateLimitResult {
    success: boolean;
    limit: number;
    remaining: number;
}

// กำหนดขีดจำกัดการเข้าถึง API ต่างๆ ไว้ที่เดียว

export const RATE_LIMITS = {
    authGet: {
        limit: Number.parseInt(process.env.AUTH_GET_RATE_LIMIT ?? "60", 10) || 60,
        windowSec: 60,
    },
    authPost: {
        limit: Number.parseInt(process.env.AUTH_POST_RATE_LIMIT ?? "10", 10) || 10,
        windowSec: 60,
    },
    signup: {
        limit: Number.parseInt(process.env.SIGN_UP_RATE_LIMIT ?? "5", 10) || 5,
        windowSec: 60,
    },
    signupIP: {
        limit: Number.parseInt(process.env.SIGN_UP_IP_RATE_LIMIT ?? "10", 10) || 10,
        windowSec: 60,
    },
    forgotPassword: {
        limit: Number.parseInt(process.env.FORGOT_PASSWORD_RATE_LIMIT ?? "3", 10) || 3,
        windowSec: 60 * 15,
    },
    forgotPasswordIP: {
        limit: Number.parseInt(process.env.FORGOT_PASSWORD_IP_RATE_LIMIT ?? "10", 10) || 10,
        windowSec: 60 * 15,
    },
    resetPassword: {
        limit: Number.parseInt(process.env.RESET_PASSWORD_RATE_LIMIT ?? "5", 10) || 5,
        windowSec: 60 * 15,
    },
    resetPasswordIP: {
        limit: Number.parseInt(process.env.RESET_PASSWORD_IP_RATE_LIMIT ?? "10", 10) || 10,
        windowSec: 60 * 15,
    },
    verifyEmail: {
        limit: Number.parseInt(process.env.VERIFY_EMAIL_RATE_LIMIT ?? "5", 10) || 5,
        windowSec: 60,
    },
    verifyEmailIP: {
        limit: Number.parseInt(process.env.VERIFY_EMAIL_IP_RATE_LIMIT ?? "10", 10) || 10,
        windowSec: 60,
    },
    webhookUnsigned: {
        limit: Number.parseInt(process.env.WEBHOOK_UNSIGNED_RATE_LIMIT ?? "20", 10) || 20,
        windowSec: 60,
    },
    webhook: {
        limit: Number.parseInt(process.env.WEBHOOK_RATE_LIMIT ?? "120", 10) || 120,
        windowSec: 60,
    },

    adminUsers: {
        limit: Number.parseInt(process.env.ADMIN_USERS_RATE_LIMIT ?? "60", 10) || 60,
        windowSec: 60,
    },
    adminUsersIP: {
        limit: Number.parseInt(process.env.ADMIN_USERS_IP_RATE_LIMIT ?? "100", 10) || 100,
        windowSec: 60,
    },
    adminUserDetail: {
        limit: Number.parseInt(process.env.ADMIN_USER_DETAIL_RATE_LIMIT ?? "60", 10) || 60,
        windowSec: 60,
    },
    adminUserDetailIP: {
        limit: Number.parseInt(process.env.ADMIN_USER_DETAIL_IP_RATE_LIMIT ?? "100", 10) || 100,
        windowSec: 60,
    },
    adminUserDelete: {
        limit: Number.parseInt(process.env.ADMIN_USER_DELETE_RATE_LIMIT ?? "10", 10) || 10,
        windowSec: 60,
    },
    adminUserDeleteIP: {
        limit: Number.parseInt(process.env.ADMIN_USER_DELETE_IP_RATE_LIMIT ?? "20", 10) || 20,
        windowSec: 60,
    },
    adminFoods: {
        limit: Number.parseInt(process.env.ADMIN_FOODS_RATE_LIMIT ?? "60", 10) || 60,
        windowSec: 60,
    },
    adminFoodsIP: {
        limit: Number.parseInt(process.env.ADMIN_FOODS_IP_RATE_LIMIT ?? "100", 10) || 100,
        windowSec: 60,
    },
    adminDashboard: {
        limit: Number.parseInt(process.env.ADMIN_DASHBOARD_RATE_LIMIT ?? "60", 10) || 60,
        windowSec: 60,
    },
    adminDashboardIP: {
        limit: Number.parseInt(process.env.ADMIN_DASHBOARD_IP_RATE_LIMIT ?? "100", 10) || 100,
        windowSec: 60,
    },

    profile: {
        limit: Number.parseInt(process.env.PROFILE_RATE_LIMIT ?? "100", 10) || 100,
        windowSec: 60,
    },
    meals: {
        limit: Number.parseInt(process.env.MEALS_RATE_LIMIT ?? "100", 10) || 100,
        windowSec: 60,
    },
    mealsImage: {
        limit: Number.parseInt(process.env.MEALS_IMAGE_RATE_LIMIT ?? "20", 10) || 20,
        windowSec: 60,
    },
    favorite: {
        limit: Number.parseInt(process.env.FAVORITE_RATE_LIMIT ?? "100", 10) || 100,
        windowSec: 60,
    },
    analytics: {
        limit: Number.parseInt(process.env.ANALYTICS_RATE_LIMIT ?? "100", 10) || 100,
        windowSec: 60,
    },
    checkout: {
        limit: Number.parseInt(process.env.CHECKOUT_RATE_LIMIT ?? "50", 10) || 50,
        windowSec: 60,
    },
} as const;

export type RateLimitPolicyName = keyof typeof RATE_LIMITS;

export type RateLimitMode = "ip" | "key" | "both";

export async function checkRateLimit(
    request: Request,
    apiName: string,
    key?: string,
    limit: number = 10,
    windowSec: number = 60,
    mode: RateLimitMode = "ip"
): Promise<RateLimitResult> {
    const forwardedFor = request.headers.get("x-forwarded-for");
    const ip = forwardedFor ? forwardedFor.split(",")[0].trim() : "127.0.0.1";

    // ตรวจสอบว่ามี key สำหรับ mode ที่ต้องใช้ key หรือไม่
    if ((mode === "key" || mode === "both") && !key) {
        throw new Error(`Rate limit mode "${mode}" requires a key`);
    }

    // สร้าง Redis Key ตาม Mode ที่เลือก
    let limitKey: string;

    // encodeURIComponent() คือฟังก์ชัน JavaScript ที่แปลงอักขระพิเศษให้เป็นรูปแบบที่ปลอดภัย
    switch (mode) {
        case "ip":
            limitKey = `rate-limit:${apiName}:ip:${ip}`;
            break;

        case "key":
            limitKey = `rate-limit:${apiName}:key:${encodeURIComponent(key!)}`;
            break;

        case "both":
            limitKey = `rate-limit:${apiName}:ip:${ip}:key:${encodeURIComponent(key!)}`;
            break;
    }

    try {
        const current = await redis.incr(limitKey);

        if (current === 1) {
            await redis.expire(limitKey, windowSec);
        }
        const remaining = Math.max(0, limit - current);
        return {
            success: current <= limit,
            limit,
            remaining,
        };
    } catch (error) {
        logger.error({ err: error, apiName, ip }, "Rate limiting error");

        // Fail closed: เมื่อ Redis ไม่สามารถใช้งานได้ เราไม่ควรปล่อยให้ traffic
        // ผ่านไปโดยไม่ถูกจำกัด เพราะนี่เป็นเรื่องความปลอดภัย ไม่ใช่แค่ความทนทานระบบ
        // หาก limiter ไม่สามารถพิสูจน์ได้ว่าคำขออยู่ในโควต้า เราควรปฏิเสธทันที
        // การคืนค่า success = false จะทำให้ API routes ส่ง 429 อย่างเหมาะสม
        return { success: false, limit, remaining: 0 };
    }
}

export async function checkRateLimitPolicy(
    request: Request,
    policyName: RateLimitPolicyName,
    key?: string,
    mode?: RateLimitMode
): Promise<RateLimitResult> {
    const policy = RATE_LIMITS[policyName];
    return checkRateLimit(request, policyName, key, policy.limit, policy.windowSec, mode);
}

// Hash Email ก่อนเก็บลงใน Key
export function hashEmail(email: string): string {
    const normalizedEmail = email.trim().toLowerCase();

    return crypto
        .createHmac("sha256", env.EMAIL_HASH_SECRET)
        .update(normalizedEmail)
        .digest("hex");
}

// Hash Token ก่อนเก็บลงใน Key
export function hashToken(token: string): string {
    return crypto
        .createHmac("sha256", env.EMAIL_HASH_SECRET)
        .update(token)
        .digest("hex");
}
