import http from "k6/http";
import exec from "k6/execution";

export const BASE_URL = __ENV.NEXTAUTH_URL || "http://localhost:3000";
export const EMAIL = __ENV.TEST_EMAIL || "test@example.com";
export const PASSWORD = __ENV.TEST_PASSWORD || "password123";

const SESSION_COOKIE_NAMES = [
    "next-auth.session-token",
    "__Secure-next-auth.session-token",
];

export function hasSessionCookie(): boolean {
    const cookies = http.cookieJar().cookiesForURL(BASE_URL);
    return SESSION_COOKIE_NAMES.some((name) => cookies[name]?.length > 0);
}

export interface LoginResult {
    ok: boolean;
    status: number;
    csrfRes: ReturnType<typeof http.get>;
    res: ReturnType<typeof http.post>;
    url: string;
}

export interface LoginOptions {
    // ล้าง cookie ก่อน login (ใช้ใน signin test เพื่อไม่ให้ cookie เก่าทำให้ผ่านลวง)
    clearJar?: boolean;
}

// ทำแค่ login แล้วคืนผลลัพธ์ดิบ ไม่ยัด check() ไว้ข้างใน
// ให้แต่ละ test เลือกเองว่าจะ check อะไร
export function login(opts: LoginOptions = {}): LoginResult {
    if (opts.clearJar) {
        http.cookieJar().clear(BASE_URL);
    }

    const csrfRes = http.get(`${BASE_URL}/api/auth/csrf`, {
        tags: { endpoint: "csrf" },
    });
    const csrfToken = csrfRes.json("csrfToken") as string;

    const res = http.post(
        `${BASE_URL}/api/auth/callback/credentials`,
        { csrfToken, email: EMAIL, password: PASSWORD, json: "true" },
        { tags: { endpoint: "signin" }, redirects: 0 }
    );

    let url = "";
    try {
        url = String(res.json("url") ?? "");
    } catch {
        // body ไม่ใช่ JSON
    }

    const ok = res.status === 200 && !url.includes("error=") && hasSessionCookie();
    return { ok, status: res.status, csrfRes, res, url };
}

// smoke login ก่อนเริ่มโหลด ถ้าพลาดให้หยุดทันที (กัน lockout)
export function smokeLogin(): void {
    const { ok, status } = login({ clearJar: true });
    if (!ok) {
        exec.test.abort(
            `Smoke login failed (status ${status}). Check credentials / emailVerified / lockout key in Redis.`
        );
    }
}