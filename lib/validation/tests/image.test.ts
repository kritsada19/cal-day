import { describe, it, expect } from "vitest";
import { detectImageMime, validateImageBase64, MAX_IMAGE_BYTES } from "../image";

describe("image validation (magic bytes & size limit)", () => {
  it("detects JPEG magic bytes", () => {
    const buf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(detectImageMime(buf)).toBe("image/jpeg");
  });

  it("detects PNG magic bytes", () => {
    const buf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    expect(detectImageMime(buf)).toBe("image/png");
  });

  it("detects WebP magic bytes", () => {
    const buf = Buffer.from("RIFF\x00\x00\x00\x00WEBP", "ascii");
    expect(detectImageMime(buf)).toBe("image/webp");
  });

  it("rejects spoofed text/HTML/EXE file disguised as image", () => {
    const fakeBase64 = Buffer.from("<script>alert(1)</script>").toString("base64");
    const result = validateImageBase64(fakeBase64);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("Invalid or unsupported image file");
    }
  });

  it("rejects image exceeding 5MB", () => {
    const oversized = Buffer.alloc(MAX_IMAGE_BYTES + 1, 0xff);
    oversized[0] = 0xff;
    oversized[1] = 0xd8;
    oversized[2] = 0xff;

    const result = validateImageBase64(oversized.toString("base64"));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("max 5MB");
    }
  });
});

