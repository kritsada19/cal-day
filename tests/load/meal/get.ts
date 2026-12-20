import http from "k6/http";
import { check, sleep } from "k6";
import exec from "k6/execution";
import type { Options } from "k6/options";
import { BASE_URL, login, smokeLogin } from "../lib/auth.ts";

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
        // แยกตาม tag เพราะเดือนปัจจุบัน (ถูกเรียกบ่อย/cache อุ่น) กับเดือนย้อนหลังเร็วช้าต่างกัน
        "http_req_duration{endpoint:meals_current}": ["p(95)<500"],
        "http_req_duration{endpoint:meals_past}": ["p(95)<1000"],
        "http_req_failed{endpoint:meals_current}": ["rate<0.01"],
        "http_req_failed{endpoint:meals_past}": ["rate<0.01"],
        checks: ["rate>0.99"],
    },
};

// ปี/เดือนปัจจุบันตามเวลา UTC+7 (เดือนแบบคนใช้ 1-12 ตรงกับที่ route รับ)
function monthsAgo(offset: number): { year: number; month: number } {
    const shifted = new Date(Date.now() + 7 * 60 * 60 * 1000);
    const index = shifted.getUTCFullYear() * 12 + shifted.getUTCMonth() - offset;
    return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

// เช็ค login ครั้งเดียวก่อนเริ่มโหลด กันรหัสผิดแล้วโดน lockout
export function setup() {
    smokeLogin();
}

// ตัวแปรระดับ module: แต่ละ VU มีของตัวเอง
let loggedIn = false;

export default function main() {
    // login ครั้งเดียวต่อ VU แล้วใช้ cookie เดิมทุกรอบ
    if (!loggedIn) {
        if (!login().ok) {
            exec.test.abort(`VU ${__VU}: login failed`);
        }
        loggedIn = true;
    }

    // 70%: เดือนนี้ (หน้าปฏิทินที่เปิดบ่อยสุด)
    // 30%: สุ่มย้อนหลัง 1-11 เดือน (มีโอกาส cache miss ต้อง query DB)
    const isCurrent = Math.random() < 0.7;
    const { year, month } = monthsAgo(isCurrent ? 0 : 1 + Math.floor(Math.random() * 11));
    const endpoint = isCurrent ? "meals_current" : "meals_past";

    const res = http.get(`${BASE_URL}/api/meals?year=${year}&month=${month}`, {
        tags: { endpoint },
    });

    check(res, {
        "status 200": (r) => r.status === 200,
        "body has summaries array": (r) => {
            try {
                return Array.isArray(r.json("summaries"));
            } catch {
                return false;
            }
        },
    });

    sleep(1 + Math.random());
}