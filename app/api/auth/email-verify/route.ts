import { NextRequest, NextResponse } from "next/server";
import { checkRateLimitPolicy } from "@/lib/rate-limit/rate-limit";
import prisma from "@/lib/db/prisma";
import { hashToken } from "@/lib/rate-limit/hashKey";

export async function GET(req: NextRequest) {
    const baseUrl = req.nextUrl.origin;

    try {
        const rateLimit = await checkRateLimitPolicy(req, "verifyEmailIP");

        if (!rateLimit.success) {
            return NextResponse.redirect(
                `${baseUrl}/verify-email?status=error`
            );
        }

        const token = req.nextUrl.searchParams.get("token") || ""

        const hashedToken = await hashToken(token);
        const rateLimitToken = await checkRateLimitPolicy(req, "verifyEmail", hashedToken, "key");

        if (!rateLimitToken.success) {
            return NextResponse.redirect(
                `${baseUrl}/verify-email?status=error`
            );
        }

        const record = await prisma.verificationToken.findFirst({
            where: {
                token: token,
                type: "EMAIL_VERIFY"
            }
        });

        if (!record) {
            return NextResponse.redirect(
                `${baseUrl}/verify-email?status=invalid`
            );
        }

        if (record.expiresAt < new Date()) {
            return NextResponse.redirect(
                `${baseUrl}/verify-email?status=expired`
            );
        }

        const user = await prisma.user.findUnique({
            where: {
                email: record.email
            }
        });

        if (!user) {
            return NextResponse.redirect(
                `${baseUrl}/verify-email?status=invalid`
            );
        }

        if (user.emailVerified) {
            return NextResponse.redirect(
                `${baseUrl}/verify-email?status=already`
            );
        }

        await prisma.$transaction([
            prisma.user.update({
                where: {
                    id: user.id
                },
                data: {
                    emailVerified: new Date()
                }
            }),
            prisma.verificationToken.delete({
                where: {
                    token: token
                }
            })
        ])

        return NextResponse.redirect(
            `${baseUrl}/verify-email?status=success`
        );

    } catch {
        return NextResponse.redirect(
            `${baseUrl}/verify-email?status=error`
        );
    }
}