import { z } from "zod";

/**
 * ตัวเลขที่ต้องไม่ติดลบ และไม่ใช่ NaN / Infinity
 * ใช้ป้องกันค่าเพี้ยนจาก AI ก่อนบันทึกลงฐานข้อมูล
 */
const nonNegativeFinite = z.number().finite().min(0);

/** Schema สำหรับอาหารแต่ละรายการที่ AI แยกออกมา */
export const aiFoodItemSchema = z.object({
  name: z.string().trim().min(1).catch("Unknown food"),
  amount: z.number().finite().positive().catch(1),
  unit: z.string().trim().min(1).catch("serving"),
  calories: nonNegativeFinite.catch(0),
  protein: nonNegativeFinite.catch(0),
});

/** Schema หลักสำหรับผลลัพธ์จาก Gemini AI */
export const aiAnalysisSchema = z.object({
  foods: z.array(aiFoodItemSchema).default([]),
  summary: z.string().optional(),
  estimatedCalories: nonNegativeFinite.catch(0),
  estimatedProtein: nonNegativeFinite.catch(0),
  note: z.string().catch(""),
});

export type ValidatedAiAnalysis = z.infer<typeof aiAnalysisSchema>;

