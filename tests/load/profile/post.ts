import http from "k6/http";
import { check, sleep } from "k6";
import exec from "k6/execution";
import type { Options } from "k6/options";
import { BASE_URL, login, smokeLogin } from "../lib/auth.ts";

// ค่า enum ตรงกับ profileSchema (lib/validation/profile)
const GENDERS = ["MALE", "FEMALE"];
const EXERCISE_LEVELS = ["SEDENTARY", "LIGHT", "MODERATE", "ACTIVE", "VERY_ACTIVE"];
const GOALS = ["LOSE_WEIGHT", "MAINTAIN_WEIGHT", "GAIN_WEIGHT"];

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
        // POST เขียน DB + updateMany DailySummary + publish realtime + ล้าง cache
        "http_req_duration{endpoint:profile_post}": ["p(95)<1000"],
        "http_req_failed{endpoint:profile_post}": ["rate<0.01"],
        checks: ["rate>0.99"],
    },
};

function pick<T>(arr: T[]): T {
    return arr[Math.floor(Math.random() * arr.length)];
}

function randInt(min: number, max: number): number {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

// สุ่ม payload ที่ผ่าน validation (ปรับช่วงตัวเลขตาม Zod schema ได้)
function buildPayload() {
    return {
        gender: pick(GENDERS),
        age: randInt(18, 60),
        weight: randInt(50, 100),
        height: randInt(150, 190),
        exerciseLevel: pick(EXERCISE_LEVELS),
        goal: pick(GOALS),
        timezone: -420, // นาทีแบบ getTimezoneOffset() (UTC+7 = -420)
    };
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

    const payload = buildPayload();
    const res = http.post(`${BASE_URL}/api/profile`, JSON.stringify(payload), {
        headers: { "Content-Type": "application/json" },
        tags: { endpoint: "profile_post" },
    });

    // log สาเหตุที่ไม่ใช่ 200 (แค่ 3 รอบแรกของแต่ละ VU กัน log ท่วม)
    if (res.status !== 200 && __ITER < 3) {
        console.error(
            `VU ${__VU} status=${res.status} body=${res.body} payload=${JSON.stringify(payload)}`,
        );
    }

    check(res, {
        "status 200": (r) => r.status === 200,
        "message saved": (r) => {
            try {
                return r.json("message") === "Profile saved successfully";
            } catch {
                return false;
            }
        },
        "profile has targets": (r) => {
            try {
                return (
                    typeof r.json("profile.targetCalories") === "number" &&
                    typeof r.json("profile.targetProtein") === "number"
                );
            } catch {
                return false;
            }
        },
    });

    sleep(1 + Math.random());
}