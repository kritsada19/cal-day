import { redis } from "./db/redis"
import { logger } from "./logger";

export const getCache = async (key: string) => {
    try {
        const data = await redis.get(key)
        return data ? JSON.parse(data) : null;
    } catch (error) {
        logger.error({ err: error, key }, "getCache error");
        return null;
    }
}

export const setCache = async (key: string, value: unknown, ttlSec: number) => {
    // ป้องกันการเกิด cache stampede โดยการเพิ่ม jitter ให้กับ TTL
    // สุ่มเวลาเพิ่มขึ้น 0-60 วินาที เพื่อให้ cache ของแต่ละ instance หมดอายุไม่พร้อมกัน
    const jitter = Math.floor(Math.random() * 60);
    try {
        await redis.set(key, JSON.stringify(value), 'EX', ttlSec + jitter);
    } catch (error) {
        logger.error({ err: error, key }, "setCache error");
        return null;
    }
}

export const deleteUserCache = async (userId: number) => {
    const pattern = `cache:user:${userId}:*`;

    // จุดเริ่มต้นของการ SCAN
    let cursor = "0";

    try {
        // ใช้ SCAN แบบแบ่ง batch แทน KEYS เพื่อไม่ให้ Redis (single-thread) ค้างระหว่างสแกน key ทั้งระบบ
        do {
            const [nextCursor, keys] = await redis.scan(
                // ตำแหน่งที่ใช้สแกนต่อ
                cursor,

                // กรอง Key ที่ตรงตาม pattern
                "MATCH",
                pattern,

                // ตรวจสอบ 100 รายการต่อรอบ
                "COUNT",
                100,
            );
            // nextCursor = ตำแหน่งสำหรับสแกนรแบถัดไป
            // keys = Key ที่พบในรอบนั้นๆ

            // เปลี่ยนตำแหน่งการสแกน เพื่อให้รอบต่อไปค้นหาต่อจากตำแหน่งเดิม ไม่เริ่มต้นใหม่
            cursor = nextCursor;

            // ถ้ามี Key ที่ตรงก็ลบออกจาก Cache
            if (keys.length > 0) {
                await redis.del(...keys);
            }

            // ถ้า cursor ยังไม่เป็น 0 ก็สแกนต่อ
            // ถ้าเป็น 0 แสดงว่า Redis สแกนจนหมดแล้ว
        } while (cursor !== "0");
    } catch (error) {
        logger.error({ err: error, userId }, "deleteUserCache error");
        return null;
    }
}
