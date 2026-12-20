import http from "k6/http";
import { check, sleep } from "k6";
import exec from "k6/execution";
import type { Options } from "k6/options";
import { BASE_URL, login, smokeLogin } from "../lib/auth.ts"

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
        // แยกตาม tag เพราะ cache hit กับ miss เร็วช้าต่างกันมาก
        "http_req_duration{endpoint:daily_today}": ["p(95)<500"],
        "http_req_duration{endpoint:daily_random}": ["p(95)<1000"],
        "http_req_failed{endpoint:daily_today}": ["rate<0.01"],
        "http_req_failed{endpoint:daily_random}": ["rate<0.01"],
        checks: ["rate>0.99"],
    },
};

// แปลงเป็น YYYY-MM-DD ตามเวลา UTC+7 (ตรงกับ default ของ parseTimezoneOffset)
function formatDate(offsetDaysAgo: number): string {
    const ms = Date.now() + 7 * 60 * 60 * 1000 - offsetDaysAgo * 24 * 60 * 60 * 1000;
    return new Date(ms).toISOString().slice(0, 10);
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

    // 70%: วันนี้ (น่าจะ cache hit เกือบทุกครั้ง)
    // 30%: สุ่มวันย้อนหลัง 60 วัน (มีโอกาส cache miss ต้อง query DB)
    const isToday = Math.random() < 0.7;
    const date = isToday ? formatDate(0) : formatDate(Math.floor(Math.random() * 60));
    const endpoint = isToday ? "daily_today" : "daily_random";

    const res = http.get(`${BASE_URL}/api/meals/daily?date=${date}`, {
        tags: { endpoint },
    });

    check(res, {
        "status 200": (r) => r.status === 200,
        "body has meals array": (r) => {
            try {
                return Array.isArray(r.json("meals"));
            } catch {
                return false;
            }
        },

    });



    // sleep(1 + Math.random()): ให้จังหวะ request ไม่เป๊ะเกินไป
    sleep(1 + Math.random());
}