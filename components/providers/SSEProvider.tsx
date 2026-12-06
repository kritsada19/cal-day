"use client";

import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useRef,
    type ReactNode,
} from "react";
import { useSession } from "next-auth/react";

type SSEEvent = {
    type: string;
    userId: string;
    [key: string]: unknown;
};

type SSEListener = (event: SSEEvent) => void;

type SSEContextValue = {
    subscribe: (type: string, listener: SSEListener) => () => void;
};

// สร้าง Context เพื่อเป็นช่องทางแชร์ข้อมูลระหว่าง Component
const SSEContext = createContext<SSEContextValue | null>(null);

export function SSEProvider({ children }: { children: ReactNode }) {
    // เก็บ listener แยกตาม event type
    // useRef ใช้เก็บไว้ใน .current ค่าเปลี่ยนไม่ทำให้ Render ใหม่
    // Map {
    //   "meal.created" => Set([fetchDashboard, fetchAnalytics]),
    //   "profile.updated" => Set([fetchProfile])
    // }
    const listenersRef = useRef(new Map<string, Set<SSEListener>>());

    const { status } = useSession();

    useEffect(() => {

        // ถ้าไม่ได้ login ไม่เปิด SSE
        if (status !== "authenticated") return;

        // เปิดรับข้อมูลจาก Server
        const eventSource = new EventSource("/api/events");

        // เมื่อ Server ส่งข้อมูลมา onmessage จะทำงาน
        eventSource.onmessage = (message) => {
            let event: SSEEvent;

            try {
                event = JSON.parse(message.data);
            } catch (error) {
                console.error("Invalid SSE message:", error);
                return;
            }

            // ค้นหาและเรียก Listener ที่ตรงกับ Event
            const listeners = listenersRef.current.get(event.type);

            if (!listeners) return;

            // เรียกใช้ Listener ทุกตัวที่ติดตาม Event นี้
            listeners.forEach((listener) => {
                try {
                    listener(event);
                } catch (error) {
                    console.error("SSE listener error:", error);
                }
            });
        };

        eventSource.onerror = () => {
            console.error("SSE connection error");
        };

        // จะถูกเรียกเมื่อ unmount หรือไม่ได้ login
        return () => {
            eventSource.close();
        };
    }, [status]);

    // ฟังก์ชัน subscribe ใช้สำหรับให้ Component สมัครติดตาม Event
    const subscribe = useCallback(
        (type: string, listener: SSEListener) => {

            // ตรวจสอบว่ามี Set ของ Event นี้หรือยัง
            let listeners = listenersRef.current.get(type);

            // ถ้ายังไม่มี Listener ของ Event นี้ จะสร้าง Set ขึ้นมา
            if (!listeners) {
                listeners = new Set<SSEListener>();
                listenersRef.current.set(type, listeners);
            }

            // เพิ่ม Listener
            listeners.add(listener);

            // ยกเลิก subscription เมื่อ component unmount
            // AnalyticsClient ถูก Unmount
            // fetchAnalytics ถูกลบออกจาก Listener Set
            return () => {
                const currentListeners = listenersRef.current.get(type);

                if (!currentListeners) return;

                currentListeners.delete(listener);

                // ถ้าไม่มี Listener เหลือใน Event นั้น จะลบ Event ออกจาก Map ด้วย
                if (currentListeners.size === 0) {
                    listenersRef.current.delete(type);
                }
            };
        },
        []
    );

    return (
        // ส่งฟังก์ชัน subscribe ให้ Component ลูกที่อยู่ภายใน Provider
        <SSEContext.Provider value={{ subscribe }}>
            {children}
        </SSEContext.Provider>
    );
}

export function useSSE(type: string, callback: SSEListener) {
    // ดึงค่า Context ที่ SSEProvider ส่งให้
    // Context นี้มีฟังก์ชัน subscribe
    const context = useContext(SSEContext);

    if (!context) {
        throw new Error("useSSE must be used inside SSEProvider");
    }

    // เก็บ Callback ด้วย useRef
    const callbackRef = useRef(callback);

    // อัปเดต callback โดยไม่ต้องสร้าง subscription ใหม่
    useEffect(() => {
        callbackRef.current = callback;
    }, [callback]);

    // สมัครติดตาม Event
    useEffect(() => {
        return context.subscribe(type, (event) => {
            // ส่ง Event ที่ได้รับไปยัง Callback เพื่อให้ Callback สามารถนำข้อมูล Event ไปใช้งานได้ หรือไม่ใช้ก็ได้
            callbackRef.current(event);
        });
    }, [context, type]);
}