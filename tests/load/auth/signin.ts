import http from "k6/http";
import { check, sleep } from "k6";
import { Counter } from "k6/metrics";
import type { Options } from "k6/options";
import { BASE_URL, EMAIL, login, smokeLogin, hasSessionCookie } from "../lib/auth.ts";

const successCount = new Counter("signin_success");
const failedCount = new Counter("signin_failed");

export const options: Options = {
    stages: [
        { duration: "30s", target: 5 },
        { duration: "1m", target: 5 },
        { duration: "30s", target: 10 },
        { duration: "1m", target: 10 },
        { duration: "30s", target: 0 },
    ],
    thresholds: {
        "http_req_duration{endpoint:signin}": ["p(95)<3000"],
        "http_req_failed{endpoint:signin}": ["rate<0.05"],
        checks: ["rate>0.95"],
        // login พลาดแม้แต่ครั้งเดียวมีผลกับ lockout จึงจับให้เข้มกว่า
        signin_failed: ["count==0"],
    },
};

// ทำงานครั้งเดียวก่อนเริ่มโหลด: ถ้า login ไม่ผ่านให้หยุดทันที
export function setup() {
    smokeLogin();
}

export default function main() {
    // ล้าง cookie ทุกรอบ ไม่งั้น cookie เก่าจะทำให้ check ผ่านทั้งที่ login รอบนี้พลาด
    const { ok, csrfRes, res, url } = login({ clearJar: true });

    check(csrfRes, {
        "csrf status 200": (r) => r.status === 200,
        "csrf token exists": (r) => {
            try {
                return !!r.json("csrfToken");
            } catch {
                return false;
            }
        },
    });

    check(res, {
        "signin status 200": (r) => r.status === 200,
        "no error in redirect url": () => !url.includes("error="),
        "has session cookie": () => hasSessionCookie(),
        "not 5xx": (r) => r.status < 500,
    });

    (ok ? successCount : failedCount).add(1);

    // ยืนยันว่า session ใช้ได้จริง
    if (ok) {
        const sessionRes = http.get(`${BASE_URL}/api/auth/session`, {
            tags: { endpoint: "session" },
        });
        check(sessionRes, {
            "session has user email": (r) => {
                try {
                    return r.json("user.email") === EMAIL;
                } catch {
                    return false;
                }
            },
        });
    }

    sleep(1);
}