
import http from "k6/http";
import { check, sleep } from "k6";
import { Counter } from "k6/metrics";
import type { Options } from "k6/options";

const BASE_URL = __ENV.NEXTAUTH_URL || "http://localhost:3000";

// Metrics สำหรับนับจำนวน Signup ที่สำเร็จ
const successCount = new Counter("signup_success");

// Metrics สำหรับนับ Signup ที่ไม่สำเร็จ
const failedCount = new Counter("signup_failed");

export const options: Options = {
  stages: [
    { duration: "30s", target: 5 },  // เพิ่มผู้ใช้เป็น 5 คน
    { duration: "1m", target: 5 },   // คงผู้ใช้ 5 คน
    { duration: "30s", target: 10 }, // เพิ่มผู้ใช้เป็น 10 คน
    { duration: "1m", target: 10 },  // คงผู้ใช้ 10 คน
    { duration: "30s", target: 0 },  // ลดผู้ใช้ลงเป็น 0
  ],

  thresholds: {
    http_req_duration: ["p(95)<3000"], // 95% ของ Request ต้องใช้เวลาต่ำกว่า 3 วินาที
    http_req_failed: ["rate<0.05"],    // Request ที่ล้มเหลวต้องน้อยกว่า 5%
    checks: ["rate>0.95"],             // Check ต้องผ่านมากกว่า 95%
  },
};

export default function main() {
  // สร้างข้อมูลที่ไม่ซ้ำกันในแต่ละ Iteration
  const uniqueId = `${__VU}-${__ITER}-${Date.now()}`;
  const password = "LoadTest123!";

  const payload = JSON.stringify({
    name: `Load Test User ${uniqueId}`,
    email: `loadtest+${uniqueId}@example.com`,
    password,
    confirmPassword: password,
    locale: "en",
  });

  const params = {
    headers: {
      "Content-Type": "application/json",
    },
    tags: {
      endpoint: "signup",
    },
  };

  // ส่ง Request ไปยัง Signup API
  const res = http.post(
    `${BASE_URL}/api/auth/signup`,
    payload,
    params
  );

  // บันทึกผลลัพธ์
  if (res.status === 200 || res.status === 201) {
    successCount.add(1);
  } else {
    failedCount.add(1);
  }

  // ตรวจสอบผลลัพธ์
  check(res, {
    "status is 200 or 201": (r) =>
      r.status === 200 || r.status === 201,

    "not 5xx server error": (r) => r.status < 500,
  });

  // sleep(1) ใน k6 คือการ หยุดรอ 1 วินาที ก่อนที่ VU (ผู้ใช้เสมือน) จะวนทำรอบถัดไป
  sleep(1);
}

