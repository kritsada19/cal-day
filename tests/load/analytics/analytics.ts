import http from "k6/http";
import { check, sleep } from "k6";
import exec from "k6/execution";
import type { Options } from "k6/options";
import { BASE_URL, login, smokeLogin } from "../lib/auth.ts";

// ตัวเลือกที่สุ่มต่อ request: cache key = days + locale + วันที่ท้องถิ่น
// ดังนั้น 4 x 2 = 8 combo ต่อ user ที่จะ miss ได้ครั้งแรกของแต่ละ combo
const DAYS_OPTIONS = [7, 7, 7, 14, 30, 90]; // ถ่วงให้ 7 วันถูกเรียกบ่อยสุด (ค่า default ของหน้าเว็บ)
const LOCALES = ["th", "en"];

export const options: Options = {
    noCookiesReset: true, // เก็บ cookie ของ VU ไว้ข้าม iteration
    stages: [
        { duration: "30s", target: 5 },
        { duration: "1m", target: 5 },
        { duration: "30s", target: 10 },
        { duration: "1m", target: 10 },
        { duration: "30s", target: 0 },
    ],
    thresholds: {
        // miss = query DailySummary + Profile แล้ววน loop สร้าง weeklyData, hit = อ่านจาก Redis
        "http_req_duration{endpoint:analytics_first}": ["p(95)<1000"],
        "http_req_duration{endpoint:analytics_cached}": ["p(95)<300"],
        // ช่วง 90 วันหนักสุด แยกดูต่างหาก
        "http_req_duration{days:90}": ["p(95)<1500"],
        "http_req_failed{endpoint:analytics_first}": ["rate<0.01"],
        "http_req_failed{endpoint:analytics_cached}": ["rate<0.01"],
        checks: ["rate>0.99"],
    },
};

function pick<T>(arr: T[]): T {
    return arr[Math.floor(Math.random() * arr.length)];
}

// เช็ค login ครั้งเดียวก่อนเริ่มโหลด กันรหัสผิดแล้วโดน lockout
export function setup() {
    smokeLogin();
}

// ตัวแปรระดับ module: แต่ละ VU มีของตัวเอง
let loggedIn = false;
const seenCombos = new Set<string>();

export default function main() {
    // login ครั้งเดียวต่อ VU แล้วใช้ cookie เดิมทุกรอบ
    if (!loggedIn) {
        if (!login().ok) {
            exec.test.abort(`VU ${__VU}: login failed`);
        }
        loggedIn = true;
    }

    const days = pick(DAYS_OPTIONS);
    const locale = pick(LOCALES);

    // combo ที่ VU นี้ยังไม่เคยยิง = น่าจะ cache miss
    const combo = `${days}:${locale}`;
    const endpoint = seenCombos.has(combo) ? "analytics_cached" : "analytics_first";
    seenCombos.add(combo);

    const res = http.get(
        `${BASE_URL}/api/analytics?days=${days}&locale=${locale}&timezone=-420`,
        { tags: { endpoint, days: String(days) } },
    );

    check(res, {
        "status 200": (r) => r.status === 200,
        "weeklyData length matches days": (r) => {
            try {
                const data = r.json("weeklyData") as unknown[];
                return Array.isArray(data) && data.length === days;
            } catch {
                return false;
            }
        },
        "stats has numbers": (r) => {
            try {
                return (
                    typeof r.json("stats.averageCalories") === "number" &&
                    typeof r.json("stats.consistencyScore") === "number" &&
                    typeof r.json("stats.currentStreak") === "number"
                );
            } catch {
                return false;
            }
        },
        "activeDays length matches days": (r) => {
            try {
                const active = r.json("stats.activeDays") as unknown[];
                return Array.isArray(active) && active.length === days;
            } catch {
                return false;
            }
        },
    });

    sleep(1 + Math.random());
}