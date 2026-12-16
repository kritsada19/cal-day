
import { subscribeEvents } from "@/lib/realtime/subscriber";
import {
    acquireSseConnection,
    refreshSseConnection,
    releaseSseConnection,
} from "@/lib/realtime/sse-connections";
import { requireAuth } from "@/lib/auth/access";
import { checkRateLimitPolicy } from "@/lib/rate-limit/rate-limit";
import { rateLimitResponse } from "@/lib/http/http";

// SSE ต้องส่งข้อมูลเป็น Bytes ให้ ReadableStream
// แปลงข้อความเป็น Bytes เพื่อส่งผ่าน Stream
// สร้าง TextEncoder ไว้ระดับ Module เพื่อใช้ร่วมกันทุก SSE Connection
const encoder = new TextEncoder();

export async function GET(request: Request) {
    // ตรวจสอบ Authentication ก่อนเปิด SSE Connection
    const auth = await requireAuth();

    // หาก User ไม่ผ่านการยืนยันตัวตน ให้คืน Response จากระบบ Auth
    if (!auth.ok) {
        return auth.response;
    }

    const session = auth.session;
    const userId = String(session.user.id);

    // เช็ค Rate Limit โดยใช้ userId เป็น Key
    const rateLimit = await checkRateLimitPolicy(
        request,
        "sse",
        userId,
        "key"
    );

    if (!rateLimit.success) {
        return rateLimitResponse(rateLimit);
    }

    // ตรวจสอบและลงทะเบียน Connection ใน Redis แบบ Atomic
    const connectionId = await acquireSseConnection(userId);

    // หากมี Connection ครบตาม Limit แล้ว ให้ปฏิเสธด้วย 429
    if (!connectionId) {
        return new Response("Too Many SSE Connections", {
            status: 429,
            headers: {
                "Content-Type": "text/plain",
            },
        });
    }

    // เก็บฟังก์ชันยกเลิกการ Subscribe
    let unsubscribe: (() => void) | undefined;

    // เก็บ Interval สำหรับส่ง Heartbeat
    let heartbeatInterval:
        | ReturnType<typeof setInterval>
        | undefined;

    // ระบุว่า Stream ปิดแล้วหรือยัง
    let isClosed = false;

    // ป้องกัน Cleanup ทำงานซ้ำ
    let cleanupPromise: Promise<void> | undefined;

    // สร้าง Stream สำหรับส่ง Event ไปยัง Browser
    // ReadableStream คือช่องทางที่ Server ใช้ส่งข้อมูลต่อเนื่องไปยัง Browser
    const stream = new ReadableStream<Uint8Array>({
        // start ทำงานเมื่อ Stream เริ่มต้น
        async start(controller) {

            // Cleanup Resource ทั้งหมดเมื่อ Client Disconnect
            // ฟังก์ชันนี้ทำหน้าที่เก็บกวาดทรัพยากรเมื่อ Connection ปิด
            const cleanup = (): Promise<void> => {
                // ระบุว่า Stream ปิดแล้ว เพื่อห้ามส่ง Event ต่อ
                isClosed = true;

                // หยุด Heartbeat เพื่อป้องกัน Memory Leak
                if (heartbeatInterval !== undefined) {
                    clearInterval(heartbeatInterval);
                    heartbeatInterval = undefined;
                }

                // Cleanup ทำงานเพียงครั้งเดียว
                if (!cleanupPromise) {
                    cleanupPromise = (async () => {
                        // ลบ Callback ของ SSE client นี้ออกจาก Subscriber
                        // ไม่ Disconnect Redis เพราะ Subscriber เป็นตัวกลางที่ใช้ร่วมกัน
                        unsubscribe?.();
                        unsubscribe = undefined;

                        // ลบ Connection นี้ออกจาก Redis
                        await releaseSseConnection(userId, connectionId);
                    })();
                }

                return cleanupPromise;
            };

            // ส่งข้อมูลเข้า Stream เฉพาะเมื่อ Connection ยังเปิดอยู่
            const send = (data: string) => {
                // หาก Stream ปิดหรือ Request ถูก Abort ให้หยุดส่ง
                if (isClosed || request.signal.aborted) return;

                try {
                    // แปลง String เป็น Bytes แล้วส่งเข้า Browser
                    controller.enqueue(encoder.encode(data));
                } catch {
                    // หากส่งข้อมูลไม่ได้ แสดงว่า Stream อาจปิดแล้ว
                    // จึง Cleanup Resource
                    void cleanup();
                }
            };

            // ผูก Cleanup กับ AbortSignal
            // เมื่อ Request ถูกยกเลิก ให้ Cleanup ทันที
            request.signal.addEventListener(
                "abort",
                () => {
                    void cleanup();
                },
                { once: true }
            );

            try {
                // ป้องกันกรณี Client Disconnect ก่อนเริ่ม Subscribe
                if (isClosed || request.signal.aborted) {
                    await cleanup();
                    return;
                }

                // ลงทะเบียน SSE client กับ Redis Subscriber กลาง
                // ส่ง userId เพื่อให้ Subscriber เลือก Event ของ User นี้
                unsubscribe = await subscribeEvents(
                    String(session.user.id),

                    // Callback ที่ส่่งไปให้ { subscribeEvents } from "@/lib/realtime/subscriber";
                    (event) => {
                        // หาก Connection ปิดแล้ว ไม่ต้องส่ง Event
                        if (isClosed || request.signal.aborted) {
                            return;
                        }

                        // แปลง Event เป็น SSE Format
                        const data = `data: ${JSON.stringify(event)}\n\n`;

                        // ส่ง Event ไปยัง Browser
                        send(data);
                    }
                );

                // ป้องกันกรณี Client Disconnect ระหว่าง Subscribe
                if (isClosed || request.signal.aborted) {
                    await cleanup();
                    return;
                }

                // ส่ง Heartbeat ทุก 30 วินาที
                // ช่วยรักษา Connection ไม่ให้ถูกปิดจาก Proxy บางประเภท
                // พร้อมต่ออายุ Connection ใน Redis เพื่อไม่ให้ถูกตัดเป็น Connection ค้าง
                heartbeatInterval = setInterval(() => {
                    // ส่ง SSE Comment เพื่อไม่ให้ Browser ประมวลผลเป็น Event
                    const data = `: heartbeat\n\n`;

                    send(data);

                    // ต่ออายุ TTL ของ Connection นี้ใน Redis
                    void refreshSseConnection(userId, connectionId).catch(() => {
                        // ไม่ให้ Error จาก Redis มาหยุดการทำงานของ Stream
                    });
                }, 30000);

            } catch (error) {
                // หากเกิดข้อผิดพลาด ให้ Cleanup Resource
                await cleanup();

                try {
                    // แจ้งข้อผิดพลาดให้ Stream
                    controller.error(error);
                } catch {
                    // Stream อาจถูกปิดไปแล้ว
                }
            }
        },

        // cancel ทำงานเมื่อ Stream ถูกยกเลิก
        async cancel() {
            // Cleanup Resource ทั้งหมด
            isClosed = true;

            if (heartbeatInterval !== undefined) {
                clearInterval(heartbeatInterval);
                heartbeatInterval = undefined;
            }

            // ป้องกัน Cleanup ซ้ำ
            if (!cleanupPromise) {
                cleanupPromise = (async () => {
                    // ลบ Callback ของ Client นี้เท่านั้น
                    unsubscribe?.();
                    unsubscribe = undefined;

                    // ลบ Connection นี้ออกจาก Redis
                    await releaseSseConnection(userId, connectionId);
                })();
            }

            await cleanupPromise;
        },
    });

    // คืน Stream ไปยัง Browser พร้อม SSE Headers
    return new Response(stream, {
        headers: {
            // ระบุว่า Response เป็น Server-Sent Events
            "Content-Type": "text/event-stream",

            // ป้องกันการ Cache ข้อมูล Event
            "Cache-Control": "no-cache, no-transform",

            // ให้ Connection ทำงานต่อเนื่อง
            "Connection": "keep-alive",

            // ป้องกัน Proxy บางประเภท Buffer ข้อมูล
            "X-Accel-Buffering": "no",
        },
    });
}
