import { z } from "zod";

/**
 * Schema สำหรับตรวจสอบข้อมูลโปรไฟล์จาก POST /api/profile
 * ป้องกันค่า enum ผิดประเภท, ตัวเลขติดลบ, หรือค่าที่อยู่นอกช่วงที่สมเหตุสมผล
 */
export const profileSchema = z.object({
  gender: z.enum(["MALE", "FEMALE"]),
  age: z.coerce.number().int().min(10, "Age must be between 10 and 120").max(120, "Age must be between 10 and 120"),
  weight: z.coerce.number().min(20, "Weight must be between 20 and 400 kg").max(400, "Weight must be between 20 and 400 kg"),
  height: z.coerce.number().min(80, "Height must be between 80 and 260 cm").max(260, "Height must be between 80 and 260 cm"),
  exerciseLevel: z.enum(["SEDENTARY", "LIGHT", "MODERATE", "ACTIVE", "VERY_ACTIVE"]),
  goal: z.enum(["LOSE_WEIGHT", "MAINTAIN_WEIGHT", "GAIN_WEIGHT"]),
  timezone: z.coerce.number().int().min(-720).max(840).optional(),
});

export type ProfileInput = z.infer<typeof profileSchema>;

