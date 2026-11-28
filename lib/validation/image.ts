/** ขนาดไฟล์รูปสูงสุดที่อนุญาต (5 MB) */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/**
 * ความยาว Base64 สูงสุดที่สอดคล้องกับ 5 MB (~33% overhead + padding)
 * ใช้ดัก payload ขนาดใหญ่เกินก่อน decode เป็น Buffer เพื่อป้องกัน DoS
 */
export const MAX_BASE64_LENGTH = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 4;

export type AllowedImageMime = "image/jpeg" | "image/png" | "image/webp";

/**
 * ตรวจสอบชนิดไฟล์รูปจาก Magic Bytes จริงของ Buffer
 * ไม่เชื่อ `mimeType` ที่ client ส่งมา เพื่อป้องกันการปลอมแปลงไฟล์ (MIME spoofing)
 */
export function detectImageMime(buffer: Buffer): AllowedImageMime | null {
  if (buffer.length < 12) return null;

  // JPEG: ขึ้นต้นด้วย FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: ขึ้นต้นด้วย 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }

  // WebP: byte 0-3 เป็น "RIFF" และ byte 8-11 เป็น "WEBP"
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }

  return null;
}

/**
 * ตรวจสอบความถูกต้องของ Base64 image ทั้งขนาดไฟล์จริงและ Magic Bytes
 * @returns AllowedImageMime หากผ่าน หรือ null หากไฟล์เกินขนาด / ไม่ใช่รูปที่รองรับ
 */
export function validateImageBase64(
  base64Data: string,
): { ok: true; mimeType: AllowedImageMime } | { ok: false; message: string } {
  if (base64Data.length > MAX_BASE64_LENGTH) {
    return { ok: false, message: "Image too large (max 5MB)" };
  }

  const buffer = Buffer.from(base64Data, "base64");
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_IMAGE_BYTES) {
    return { ok: false, message: "Image too large (max 5MB)" };
  }

  const detectedMime = detectImageMime(buffer);
  if (!detectedMime) {
    return {
      ok: false,
      message: "Invalid or unsupported image file (allowed: JPEG, PNG, WebP)",
    };
  }

  return { ok: true, mimeType: detectedMime };
}

