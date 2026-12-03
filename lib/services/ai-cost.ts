import prisma from "@/lib/db/prisma";
import { logger } from "@/lib/logger";

// ราคาต่อ 1M tokens (USD) สำหรับ gemini-3.1-flash-lite
const INPUT_PRICE_PER_1M_USD = 0.25;
const OUTPUT_PRICE_PER_1M_USD = 1.50;

/**
 * คำนวณค่าใช้จ่าย AI (USD) จากจำนวน Input/Output tokens
 */
export function calculateAiCostUsd(inputTokens: number, outputTokens: number): number {
  const inputCost = (Math.max(0, inputTokens) / 1_000_000) * INPUT_PRICE_PER_1M_USD;
  const outputCost = (Math.max(0, outputTokens) / 1_000_000) * OUTPUT_PRICE_PER_1M_USD;
  return Number((inputCost + outputCost).toFixed(6));
}

export interface RecordAiUsageInput {
  userId: number;
  endpoint: string;
  model: string;
  inputTokens?: number;
  outputTokens?: number;
  success: boolean;
  errorCode?: string;
}

/**
 * บันทึก AI usage log ลง DB แบบ fire-and-forget
 * หากบันทึกไม่สำเร็จจะแค่ log warning เพื่อไม่ให้กระทบ flow หลักของ user
 */
export function recordAiUsageLog(input: RecordAiUsageInput): void {
  const inputTokens = input.inputTokens ?? 0;
  const outputTokens = input.outputTokens ?? 0;
  const costUsd = input.success ? calculateAiCostUsd(inputTokens, outputTokens) : 0;

  void prisma.aiUsageLog
    .create({
      data: {
        userId: input.userId,
        endpoint: input.endpoint,
        model: input.model,
        inputTokens,
        outputTokens,
        costUsd,
        success: input.success,
        errorCode: input.errorCode,
      },
    })
    .catch((err) => {
      logger.warn({ err, userId: input.userId, endpoint: input.endpoint }, "Failed to record AI usage log");
    });
}

