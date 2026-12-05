
import { redis } from "@/lib/db/redis";

// รูปแบบข้อมูล Event ที่ส่งผ่าน Redis และ SSE
type SSEEvent = {
    // ประเภท Event เช่น meal.created หรือ profile.updated
    type: string;

    // รหัสผู้ใช้ที่เป็นเจ้าของ Event นี้
    userId: string;

    // รองรับข้อมูลเพิ่มเติมของ Event
    [key: string]: unknown;
};

// รูปแบบฟังก์ชัน Callback ที่ต้องรับ Event เข้ามา
type EventCallback = (event: SSEEvent) => void;

// เก็บ Callback ของแต่ละ User
// Key   = userId
// Value = Set ของ Callback ที่กำลังรอรับ Event
const listeners = new Map<string, Set<EventCallback>>();

// Redis Subscriber กลางที่ใช้ร่วมกันภายใน Server Process
// แทนการสร้าง Redis connection ใหม่ทุกครั้งที่มี SSE client
let subscriber: ReturnType<typeof redis.duplicate> | null = null;

// เก็บ Promise ของการ Subscribe Redis
// เพื่อป้องกันการ Subscribe ซ้ำเมื่อมี Request เข้ามาพร้อมกัน
let subscriberReady: Promise<void> | null = null;

// Redis Channels ที่ระบบ CalDay ใช้ส่ง Event
const channels = [
    "meal-events",
    "profile-events",
    "favorite-events",
];

// สร้างและเตรียม Redis Subscriber กลาง
function getSubscriber() {
    // ถ้ายังไม่มี Subscriber ให้สร้างขึ้นมาเพียงครั้งเดียว
    if (!subscriber) {
        subscriber = redis.duplicate();

        // Listener กลางสำหรับรับ Message จาก Redis ทุก Channel
        subscriber.on("message", (channel, message) => {
            // ตรวจสอบว่า Message มาจาก Channel ที่ระบบรองรับหรือไม่
            if (!channels.includes(channel)) return;

            let event: SSEEvent;

            // แปลง Message จาก JSON String ให้เป็น Object
            // ทำเพียงครั้งเดียว แทนการ Parse ซ้ำในทุก SSE client
            try {
                event = JSON.parse(message);
            } catch (error) {
                // หากข้อมูล JSON ไม่ถูกต้อง ให้ข้าม Event นี้
                console.error("Invalid SSE event:", error);
                return;
            }

            // ระบุ User เจ้าของ Event
            const userId = String(event.userId);

            // ค้นหา Callback ของ User ที่เป็นเจ้าของ Event
            const userListeners = listeners.get(userId);

            // หากไม่มี SSE client ของ User นี้ใน Process
            // ก็ไม่จำเป็นต้องส่ง Event ต่อ
            if (!userListeners) return;

            // กระจาย Event ให้ SSE client ทุกตัวของ User นี้
            for (const callback of userListeners) {
                try {
                    // เรียก Callback เพื่อส่ง Event ไปยัง SSE client
                    callback(event);
                } catch (error) {
                    // ป้องกัน Callback ที่ผิดพลาดกระทบ Listener ตัวอื่น
                    console.error("SSE callback error:", error);
                }
            }
        });
    }

    // การที่จะมาถึงเงื่อนไขนี้ต้องผ่าน if (!subscriber) ก่อน
    // หากยังไม่ได้ Subscribe Redis Channels
    // ให้ Subscribe ทุก Channel เพียงครั้งเดียว
    if (!subscriberReady) {
        subscriberReady = subscriber

            // subscribe ทุก channels
            .subscribe(...channels)
            .then(() => { })
            .catch((error) => {
                // หาก Subscribe ล้มเหลว ให้ล้าง Promise
                // เพื่อให้ Request ถัดไปสามารถลอง Subscribe ใหม่ได้
                subscriberReady = null;
                throw error;
            });
    }

    // คืน Promise เพื่อให้ผู้เรียกรอจน Subscriber พร้อมทำงาน
    return subscriberReady;
}

// subscribeEvents ใช้ลงทะเบียน Callback ของ SSE client
// โดยรับ userId เพื่อระบุว่า Client นี้เป็นของ User คนใด
export async function subscribeEvents(
    userId: string,
    callback: EventCallback
) {
    // รอให้ Redis Subscriber พร้อมรับ Event ก่อน
    await getSubscriber();

    // แปลง userId ให้เป็น String เพื่อใช้เป็น Key ใน Map
    const id = String(userId);

    // ค้นหา Set ของ Callback ที่เป็นของ User นี้
    let userListeners = listeners.get(id);

    // หาก User นี้ยังไม่มี Callback ใน Map
    // ให้สร้าง Set ใหม่ขึ้นมา
    if (!userListeners) {
        userListeners = new Set<EventCallback>();

        // บันทึก Set ลงใน Map โดยใช้ userId เป็น Key
        listeners.set(id, userListeners);
    }

    // เพิ่ม Callback ของ SSE client นี้เข้าไปใน Set
    // ทำให้ User สามารถมี SSE connections ได้หลายตัว
    userListeners.add(callback);

    // คืน Function สำหรับ Cleanup เมื่อ SSE client ปิด Connection
    return () => {
        // ค้นหา Callback ของ User นี้อีกครั้ง
        const currentListeners = listeners.get(id);

        // หากไม่มี Listener อยู่แล้ว ก็ไม่ต้องทำอะไร
        if (!currentListeners) return;

        // ลบ Callback ของ SSE client ที่ปิด Connection
        // โดยไม่กระทบ Callback ของ Client ตัวอื่น
        currentListeners.delete(callback);

        // หาก User นี้ไม่มี SSE client เหลืออยู่
        // ให้ลบ User ออกจาก Map เพื่อคืน Memory
        if (currentListeners.size === 0) {
            listeners.delete(id);
        }
    };
}
