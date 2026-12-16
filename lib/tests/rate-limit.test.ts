
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
    checkRateLimit,
    checkRateLimitPolicy,
    RATE_LIMITS,
} from "../rate-limit/rate-limit";
import { redis } from "../db/redis";

describe("checkRateLimit", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("uses IP as the rate limit key by default", async () => {
        vi.mocked(redis.incr).mockResolvedValueOnce(1);

        const request = new Request("http://localhost:3000/api/profile", {
            headers: {
                "x-forwarded-for": "203.0.113.195, 70.41.3.18",
            },
        });

        const result = await checkRateLimit(request, "profile", undefined, 100, 60);

        const limitKey = "rate-limit:profile:ip:203.0.113.195";

        expect(redis.incr).toHaveBeenCalledWith(limitKey);
        expect(redis.expire).toHaveBeenCalledWith(limitKey, 60);

        expect(result).toEqual({
            success: true,
            limit: 100,
            remaining: 99,
        });
    });

    it("uses default IP 127.0.0.1 if there is no x-forwarded-for header", async () => {
        vi.mocked(redis.incr).mockResolvedValueOnce(2);

        const request = new Request("http://localhost:3000/api/profile");

        const result = await checkRateLimit(request, "profile", undefined, 10, 60);

        expect(redis.incr).toHaveBeenCalledWith(
            "rate-limit:profile:ip:127.0.0.1",
        );

        expect(redis.expire).not.toHaveBeenCalled();

        expect(result).toEqual({
            success: true,
            limit: 10,
            remaining: 8,
        });
    });

    it("uses key only when mode is key", async () => {
        vi.mocked(redis.incr).mockResolvedValueOnce(1);

        const request = new Request("http://localhost:3000/api/profile", {
            headers: {
                "x-forwarded-for": "203.0.113.195",
            },
        });

        const result = await checkRateLimit(
            request,
            "profile",
            "user123",
            10,
            60,
            "key",
        );

        const limitKey = "rate-limit:profile:key:user123";

        expect(redis.incr).toHaveBeenCalledWith(limitKey);
        expect(redis.expire).toHaveBeenCalledWith(limitKey, 60);

        expect(result).toEqual({
            success: true,
            limit: 10,
            remaining: 9,
        });
    });

    it("encodes special characters in key mode", async () => {
        vi.mocked(redis.incr).mockResolvedValueOnce(1);

        const request = new Request("http://localhost:3000/api/auth/login");

        await checkRateLimit(
            request,
            "login",
            "test@gmail.com",
            5,
            60,
            "key",
        );

        expect(redis.incr).toHaveBeenCalledWith(
            "rate-limit:login:key:test%40gmail.com",
        );
    });

    it("uses both IP and key when mode is both", async () => {
        vi.mocked(redis.incr).mockResolvedValueOnce(1);

        const request = new Request("http://localhost:3000/api/auth/login", {
            headers: {
                "x-forwarded-for": "203.0.113.195, 70.41.3.18",
            },
        });

        const result = await checkRateLimit(
            request,
            "login",
            "test@gmail.com",
            5,
            60,
            "both",
        );

        const limitKey =
            "rate-limit:login:ip:203.0.113.195:key:test%40gmail.com";

        expect(redis.incr).toHaveBeenCalledWith(limitKey);
        expect(redis.expire).toHaveBeenCalledWith(limitKey, 60);

        expect(result).toEqual({
            success: true,
            limit: 5,
            remaining: 4,
        });
    });

    it("throws an error if key is missing in key mode", async () => {
        const request = new Request("http://localhost:3000/api/profile");

        await expect(
            checkRateLimit(request, "profile", undefined, 10, 60, "key"),
        ).rejects.toThrow('Rate limit mode "key" requires a key');

        expect(redis.incr).not.toHaveBeenCalled();
    });

    it("throws an error if key is missing in both mode", async () => {
        const request = new Request("http://localhost:3000/api/profile");

        await expect(
            checkRateLimit(request, "profile", undefined, 10, 60, "both"),
        ).rejects.toThrow('Rate limit mode "both" requires a key');

        expect(redis.incr).not.toHaveBeenCalled();
    });

    it("returns false when the request exceeds the rate limit", async () => {
        vi.mocked(redis.incr).mockResolvedValueOnce(11);

        const request = new Request("http://localhost:3000/api/profile");

        const result = await checkRateLimit(request, "profile", undefined, 10, 60);

        expect(result).toEqual({
            success: false,
            limit: 10,
            remaining: 0,
        });
    });

    it("works in fail-close mode if Redis errors", async () => {
        vi.mocked(redis.incr).mockRejectedValueOnce(
            new Error("Redis connection error"),
        );

        const request = new Request("http://localhost:3000/api/profile");

        const result = await checkRateLimit(request, "profile", undefined, 10, 60);

        expect(result).toEqual({
            success: false,
            limit: 10,
            remaining: 0,
        });
    });
});

describe("checkRateLimitPolicy", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("uses RATE_LIMITS for the named admin policy", async () => {
        vi.mocked(redis.incr).mockResolvedValueOnce(1);

        const request = new Request("http://localhost:3000/api/admin/users");

        const result = await checkRateLimitPolicy(request, "adminUsers");

        const limitKey = "rate-limit:adminUsers:ip:127.0.0.1";

        expect(redis.incr).toHaveBeenCalledWith(limitKey);

        expect(redis.expire).toHaveBeenCalledWith(
            limitKey,
            RATE_LIMITS.adminUsers.windowSec,
        );

        expect(result).toEqual({
            success: true,
            limit: RATE_LIMITS.adminUsers.limit,
            remaining: RATE_LIMITS.adminUsers.limit - 1,
        });
    });

    it("uses the longer window for forgotPassword", async () => {
        vi.mocked(redis.incr).mockResolvedValueOnce(1);

        const request = new Request(
            "http://localhost:3000/api/auth/forgot-password",
        );

        await checkRateLimitPolicy(request, "forgotPassword");

        expect(redis.expire).toHaveBeenCalledWith(
            "rate-limit:forgotPassword:ip:127.0.0.1",
            RATE_LIMITS.forgotPassword.windowSec,
        );
    });

    it("uses key mode when specified in policy", async () => {
        vi.mocked(redis.incr).mockResolvedValueOnce(1);

        const request = new Request("http://localhost:3000/api/profile");

        const result = await checkRateLimitPolicy(
            request,
            "profile",
            "123",
            "key",
        );

        expect(redis.incr).toHaveBeenCalledWith(
            "rate-limit:profile:key:123",
        );

        expect(result).toEqual({
            success: true,
            limit: RATE_LIMITS.profile.limit,
            remaining: RATE_LIMITS.profile.limit - 1,
        });
    });
});
