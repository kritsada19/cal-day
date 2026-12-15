import crypto from "crypto";
import { env } from "@/lib/env";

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
