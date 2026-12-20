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
        // request แรกของ VU = cache miss (query user + dailySummary + quota)
        // request หลังจากนั้น = cache hit (TTL 300s) เลยแยก tag กัน
        "http_req_duration{endpoint:profile_first}": ["p(95)<1000"],
        "http_req_duration{endpoint:profile_cached}": ["p(95)<300"],
        "http_req_failed{endpoint:profile_first}": ["rate<0.01"],
        "http_req_failed{endpoint:profile_cached}": ["rate<0.01"],
        checks: ["rate>0.99"],
    },
};

// เช็ค login ครั้งเดียวก่อนเริ่มโหลด กันรหัสผิดแล้วโดน lockout
export function setup() {
    smokeLogin();
}

// ตัวแปรระดับ module: แต่ละ VU มีของตัวเอง
let loggedIn = false;
let firstRequestDone = false;

export default function main() {
    // login ครั้งเดียวต่อ VU แล้วใช้ cookie เดิมทุกรอบ
    if (!loggedIn) {
        if (!login().ok) {
            exec.test.abort(`VU ${__VU}: login failed`);
        }
        loggedIn = true;
    }

    const endpoint = firstRequestDone ? "profile_cached" : "profile_first";
    firstRequestDone = true;

    const res = http.get(`${BASE_URL}/api/profile`, {
        tags: { endpoint },
    });

    check(res, {
        "status 200": (r) => r.status === 200,
        "body has user id": (r) => {
            try {
                return typeof r.json("id") === "number";
            } catch {
                return false;
            }
        },
        "body has isPro boolean": (r) => {
            try {
                return typeof r.json("isPro") === "boolean";
            } catch {
                return false;
            }
        },
        "body has ai quota": (r) => {
            try {
                return (
                    typeof r.json("aiUsage") === "number" &&
                    typeof r.json("aiLimit") === "number"
                );
            } catch {
                return false;
            }
        },
    });

    // sleep(1 + Math.random()): ให้จังหวะ request ไม่เป๊ะเกินไป
    sleep(1 + Math.random());
}
