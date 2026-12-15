import prisma from "@/lib/db/prisma";
import crypto from "crypto";
import { NextResponse, NextRequest } from "next/server";
import { sendForgotPasswordEmail } from "@/lib/email/sendEmail";
import { checkRateLimitPolicy } from "@/lib/rate-limit/rate-limit";
import { logger } from "@/lib/logger";
import { forgotPasswordSchema } from "@/lib/validation/auth";
import { rateLimitResponse } from "@/lib/http/http";
import { hashEmail } from "@/lib/rate-limit/hashKey";

export async function POST(req: NextRequest) {
    try {
        const rateLimitIP = await checkRateLimitPolicy(req, "forgotPasswordIP");

        if (!rateLimitIP.success) {
            return rateLimitResponse(rateLimitIP)
        }

        let body = {};
        try {
            body = await req.json();
        } catch {
            // Zod will report missing fields
        }

        const validationResult = forgotPasswordSchema.safeParse(body);

        if (!validationResult.success) {
            return NextResponse.json(
                { message: validationResult.error.issues[0].message },
                { status: 400, headers: { "Cache-Control": "no-store" } }
            );
        }

        const email = validationResult.data.email.trim().toLowerCase();

        const hashedEmail = hashEmail(email);

        const rateLimitToken = await checkRateLimitPolicy(req, "forgotPassword", hashedEmail, "key");

        if (!rateLimitToken.success) {
            return rateLimitResponse(rateLimitToken);
        }

        const locale = typeof body === "object" && body && "locale" in body && typeof body.locale === "string"
            ? body.locale
            : req.headers.get("x-locale") || "en";

        const user = await prisma.user.findUnique({
            where: { email },
        });

        if (!user) {
            return NextResponse.json(
                { message: "If an account exists, we have sent a reset link" },
                { status: 200, headers: { "Cache-Control": "no-store" } }
            );
        }

        await prisma.verificationToken.deleteMany({
            where: {
                email,
                type: "PASSWORD_RESET",
            },
        });

        const resetToken = crypto.randomBytes(32).toString("hex");

        await prisma.verificationToken.create({
            data: {
                email,
                token: resetToken,
                type: "PASSWORD_RESET",
                expiresAt: new Date(Date.now() + 60 * 60 * 1000), // Expire in 1 Hour
            },
        });

        const resetLink = `${process.env.NEXTAUTH_URL}/reset-password?token=${resetToken}`;

        await sendForgotPasswordEmail(email, resetLink, locale === "th" ? "th" : "en");

        return NextResponse.json(
            { message: "If an account exists, we have sent a reset link" },
            { status: 200, headers: { "Cache-Control": "no-store" } }
        );

    } catch (error) {
        logger.error({ err: error }, "Error sending password reset email");
        return NextResponse.json(
            { message: "We could not send a reset email right now" },
            { status: 500, headers: { "Cache-Control": "no-store" } }
        );
    }
}
