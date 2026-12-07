import { describe, it, expect, beforeEach, vi } from "vitest";
import { getCache, setCache, deleteUserCache } from "@/lib/cache";
import { redis } from "@/lib/db/redis";

vi.mock("@/lib/db/redis", () => ({
  redis: {
    get: vi.fn(),
    set: vi.fn(),
    scan: vi.fn(),
    del: vi.fn(),
  },
}));

/**
 * Ensure all mocks are cleared before each test to avoid cross‑test interference.
 */
beforeEach(() => {
  vi.clearAllMocks();
});

/**
 * Test that `setCache` correctly stores a value and that `getCache` can retrieve
 * and deserialize it. We manually mock `redis.get` to return the JSON string
 * that `setCache` would have stored.
 */
describe("cache", () => {
  it("stores a value with setCache and retrieves it with getCache (cache hit)", async () => {
    const key = "test:hit";
    const value = { foo: "bar", count: 42 };
    const ttl = 60;

    await setCache(key, value, ttl);

    // ตรวจสอบ arguments โดยไม่ fix ค่า TTL
    expect(redis.set).toHaveBeenCalledWith(
      key,
      JSON.stringify(value),
      "EX",
      expect.any(Number),
    );

    // ดึง TTL ที่ส่งเข้า Redis จริง
    const actualTtl = Number(vi.mocked(redis.set).mock.calls[0][3]);
    
    // TTL ต้องอยู่ระหว่าง 60-119 วินาที
    expect(actualTtl).toBeGreaterThanOrEqual(ttl);
    expect(actualTtl).toBeLessThan(ttl + 60);

    vi.mocked(redis.get).mockResolvedValueOnce(JSON.stringify(value));

    const cached = await getCache(key);
    expect(cached).toEqual(value);
  });

  /**
   * When the cache does not contain the key, `redis.get` resolves to `null`
   * and `getCache` should return `null`.
   */
  it("returns null on cache miss", async () => {
    const key = "test:miss";
    vi.mocked(redis.get).mockResolvedValueOnce(null);
    const cached = await getCache(key);
    expect(cached).toBeNull();
  });

  /**
   * `deleteUserCache` should scan all keys matching the user‑specific pattern
   * without blocking Redis and delete them.
   */
  it("deletes all cache entries for a specific user", async () => {
    const userId = 123;
    const mockKeys = [
      `cache:user:${userId}:analytics:7`,
      `cache:user:${userId}:profile`,
    ];

    vi.mocked(redis.scan).mockResolvedValueOnce(["0", mockKeys]);
    await deleteUserCache(userId);
    expect(redis.scan).toHaveBeenCalledWith(
      "0",
      "MATCH",
      `cache:user:${userId}:*`,
      "COUNT",
      100,
    );
    expect(redis.del).toHaveBeenCalledWith(...mockKeys);
  });
});
