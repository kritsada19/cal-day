import { redis } from "@/lib/db/redis";
import crypto from "crypto";

// จำกัดสูงสุด 5 Connections ต่อ User (นับรวมทุก Instance ผ่าน Redis)
const MAX_CONNECTIONS_PER_USER = 5;

// อายุของ Connection ใน Redis (90 วินาที)
// ต้องมากกว่า Heartbeat (30 วินาที) เพื่อต่ออายุได้ทัน และป้องกัน Key ค้างหาก Instance ดับกะทันหัน
const CONNECTION_TTL_MS = 90_000;

// Lua Script สำหรับตรวจสอบและจองสิทธิ์ Connection แบบ Atomic ใน Redis
// ป้องกัน Race Condition เมื่อหลาย Instance รับ Connection พร้อมกัน
const ACQUIRE_CONNECTION_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local expiresAt = tonumber(ARGV[2])
local ttlMs = tonumber(ARGV[3])
local maxConns = tonumber(ARGV[4])
local connId = ARGV[5]

-- ลบ Connection ที่หมดอายุแล้วออกก่อน (เช่น Instance เดิมค้างหรือดับ)
redis.call("ZREMRANGEBYSCORE", key, "-inf", now)

-- ตรวจสอบจำนวน Connection ที่ยัง Active อยู่
if redis.call("ZCARD", key) >= maxConns then
    return 0
end

-- บันทึก Connection ใหม่พร้อมเวลาหมดอายุ และตั้ง TTL ให้ Key
redis.call("ZADD", key, expiresAt, connId)
redis.call("PEXPIRE", key, ttlMs)
return 1
`;

// สร้าง Redis Key สำหรับเก็บรายการ Connection ของ User
function getConnectionsKey(userId: string): string {
    return `sse:connections:${userId}`;
}

/**
 * จองสิทธิ์เปิด SSE Connection ใน Redis แบบ Atomic
 * คืนค่า connectionId หากจองสำเร็จ หรือ null หากเกิน Limit
 */
export async function acquireSseConnection(
    userId: string
): Promise<string | null> {
    const connectionsKey = getConnectionsKey(userId);
    const connectionId = crypto.randomUUID();
    const now = Date.now();

    const acquired = await redis.eval(
        ACQUIRE_CONNECTION_LUA,
        1,
        connectionsKey,
        now,
        now + CONNECTION_TTL_MS,
        CONNECTION_TTL_MS,
        MAX_CONNECTIONS_PER_USER,
        connectionId
    );

    return acquired === 1 ? connectionId : null;
}

/**
 * ต่ออายุ Connection ใน Redis ระหว่างส่ง Heartbeat เพื่อไม่ให้ถูกตัดเป็น Connection ค้าง
 */
export async function refreshSseConnection(
    userId: string,
    connectionId: string
): Promise<void> {
    const connectionsKey = getConnectionsKey(userId);
    const expiresAt = Date.now() + CONNECTION_TTL_MS;

    await redis
        .pipeline()
        .zadd(connectionsKey, expiresAt, connectionId)
        .pexpire(connectionsKey, CONNECTION_TTL_MS)
        .exec();
}

/**
 * ลบ Connection ออกจาก Redis เมื่อ Client ปิดการเชื่อมต่อ
 */
export async function releaseSseConnection(
    userId: string,
    connectionId: string
): Promise<void> {
    const connectionsKey = getConnectionsKey(userId);

    try {
        await redis.zrem(connectionsKey, connectionId);
    } catch {
        // หากลบไม่สำเร็จ Connection จะหมดอายุอัตโนมัติตาม CONNECTION_TTL_MS
    }
}

