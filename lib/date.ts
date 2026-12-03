/**
 * รวม "การคำนวณช่วงเวลา" ที่ใช้ร่วมกันทั้งแอป
 *
 * โครงสร้างการจัดเก็บเวลาในระบบนี้มี 2 แบบที่ต้องแยกให้ชัด:
 * 1) DailySummary.date → เก็บเป็น "เที่ยงคืน UTC ของวันตามปฏิทิน" (เช่น 2026-12-03T00:00:00.000Z)
 *    ใช้แทนวันปฏิทินของผู้ใช้โดยไม่มีเวลา เพื่อไม่ให้เกิด record ซ้ำซ้อนภายในวันเดียวกัน
 * 2) Meal.createdAt / AiUsageLog.createdAt → เก็บเป็น "เวลาจริงแบบ UTC" (@default(now()))
 *    เช่น 06:30 น. เวลาไทย (UTC+7) จะถูกเก็บใน DB เป็น 23:30 UTC ของวันก่อนหน้า
 *
 * ทำไมต้องรับ tzOffsetMinutes (และใช้ค่าเริ่มต้น -420 = UTC+7)?
 * - new Date().getTimezoneOffset() บน browser คืนค่าเป็นนาทีแบบกลับเครื่องหมาย
 *   (UTC+7 = -420, UTC-5 = +300)
 * - ถ้าฝั่ง server ไม่ได้รับ timezone แล้วใช้ new Date().getDate() หรือ getUTCDate() ตรง ๆ
 *   ช่วง 00:00 - 06:59 น. ตามเวลาไทยจะตรงกับ 17:00 - 23:59 UTC ของวันก่อนหน้า
 *   ทำให้ข้อมูลมื้อเช้าก่อน 7 โมงไปโผล่หรือไปหักยอดของวันก่อนหน้า
 */

/** ค่าเริ่มต้นสำหรับผู้ใช้ในไทย (UTC+7 = Asia/Bangkok) เมื่อ client ไม่ได้ส่ง timezone มา */
export const DEFAULT_TZ_OFFSET_MINUTES = -420;

const MIN_TZ_OFFSET_MINUTES = -840; // UTC+14
const MAX_TZ_OFFSET_MINUTES = 840;  // UTC-14
const MS_PER_MINUTE = 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * แปลงค่า timezone offset (นาทีจาก Date.getTimezoneOffset()) ให้ปลอดภัย
 * ถ้าค่าไม่ถูกต้องหรือไม่ได้ส่งมา ให้ใช้ fallback (ค่าเริ่มต้น UTC+7)
 */
export function parseTimezoneOffset(
  rawOffset: string | number | null | undefined,
  fallback: number = DEFAULT_TZ_OFFSET_MINUTES,
): number {
  if (rawOffset === null || rawOffset === undefined || rawOffset === "") {
    return fallback;
  }

  const parsed = typeof rawOffset === "number" ? rawOffset : Number(rawOffset);
  if (
    !Number.isInteger(parsed) ||
    parsed < MIN_TZ_OFFSET_MINUTES ||
    parsed > MAX_TZ_OFFSET_MINUTES
  ) {
    return fallback;
  }

  return parsed;
}

/**
 * แปลง Date เป็นสตริง YYYY-MM-DD โดยอ่านค่าจากปฏิทิน UTC โดยตรง
 * ใช้สำหรับฟิลด์ที่เป็น UTC midnight อยู่แล้ว เช่น DailySummary.date
 */
export function formatUtcDateString(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * แปลง "เวลาจริง" (Date instance) ให้เป็นวันที่ปฏิทิน YYYY-MM-DD ตาม timezone ที่กำหนด
 *
 * วิธีคิด: getTimezoneOffset() สำหรับ UTC+7 คือ -420 (ติดลบ)
 * การลบ offsetMs ออก (t - (-7 ชม.) = t + 7 ชม.) จะเลื่อนนาฬิกาจาก UTC มาเป็นเวลาท้องถิ่น
 * จากนั้นอ่านด้วย getUTC* เพื่อไม่ให้ขึ้นกับ timezone ของเครื่อง server
 */
export function getLocalDateString(
  dateInput: Date = new Date(),
  tzOffsetMinutes: number = DEFAULT_TZ_OFFSET_MINUTES,
): string {
  const offsetMs = tzOffsetMinutes * MS_PER_MINUTE;
  const shifted = new Date(dateInput.getTime() - offsetMs);
  return formatUtcDateString(shifted);
}

/**
 * เลื่อนวันที่รูปแบบ YYYY-MM-DD ไปข้างหน้าหรือถอยหลังตามจำนวนวัน (deltaDays)
 * ใช้ Date.UTC เพื่อคำนวณปฏิทินล้วน ๆ โดยไม่อิง local timezone ของ server
 */
export function shiftDateString(dateStr: string, deltaDays: number): string {
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    throw new Error(`Invalid YYYY-MM-DD date string: ${dateStr}`);
  }

  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10) - 1;
  const day = parseInt(match[3], 10);
  const shifted = new Date(Date.UTC(year, month, day) + deltaDays * MS_PER_DAY);
  return formatUtcDateString(shifted);
}

/**
 * แยก year, month (0-11), day (1-31) ของวันที่ปฏิทินใน timezone ที่กำหนด
 * ถ้าส่งสตริง YYYY-MM-DD มาจะถือว่าผู้ใช้อยู่ในวันนั้นแล้ว ไม่ต้องเลื่อนซ้ำ
 */
function resolveCalendarParts(
  dateInput?: string | Date,
  tzOffsetMinutes: number = DEFAULT_TZ_OFFSET_MINUTES,
): { year: number; month: number; date: number } {
  if (typeof dateInput === "string") {
    const exactMatch = dateInput.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (exactMatch) {
      return {
        year: parseInt(exactMatch[1], 10),
        month: parseInt(exactMatch[2], 10) - 1,
        date: parseInt(exactMatch[3], 10),
      };
    }

    const parsed = new Date(dateInput);
    const localStr = getLocalDateString(parsed, tzOffsetMinutes);
    const [y, m, d] = localStr.split("-").map(Number);
    return { year: y, month: m - 1, date: d };
  }

  const target = dateInput instanceof Date ? dateInput : new Date();
  const localStr = getLocalDateString(target, tzOffsetMinutes);
  const [y, m, d] = localStr.split("-").map(Number);
  return { year: y, month: m - 1, date: d };
}

/**
 * ช่วงเวลาของ "หนึ่งวัน" แบบ UTC midnight สำหรับ query/บันทึก DailySummary.date
 * เช่น "2026-08-26" → 2026-08-26T00:00:00.000Z ถึง 2026-08-26T23:59:59.999Z
 *
 * ถ้าส่งเป็น Date หรือไม่ส่ง dateInput จะแปลงเป็นวันที่ตาม tzOffsetMinutes ก่อน
 * เพื่อไม่ให้ช่วงเวลา 00:00 - 06:59 น. (UTC+7) ตกไปเป็นวันก่อนหน้า
 */
export function getUtcDayRange(
  dateInput?: string | Date,
  tzOffsetMinutes: number = DEFAULT_TZ_OFFSET_MINUTES,
) {
  const { year, month, date } = resolveCalendarParts(dateInput, tzOffsetMinutes);

  return {
    // ต้นวัน: 00:00:00.000 UTC
    startOfDay: new Date(Date.UTC(year, month, date, 0, 0, 0, 0)),
    // สิ้นวัน: 23:59:59.999 UTC
    endOfDay: new Date(Date.UTC(year, month, date, 23, 59, 59, 999)),
  };
}

/**
 * ช่วงเวลาจริงใน UTC ที่ครอบคลุม "ทั้งวันของเวลาท้องถิ่นผู้ใช้"
 * ใช้สำหรับ query ฟิลด์ที่เป็น timestamp จริง เช่น Meal.createdAt หรือ AiUsageLog.createdAt
 *
 * ตัวอย่างสำหรับวันที่ 2026-12-03 ใน UTC+7 (tzOffsetMinutes = -420):
 * - 00:00:00.000 +07:00 = 2026-12-02T17:00:00.000Z (บวก offsetMs ที่ติดลบเข้าไป)
 * - 23:59:59.999 +07:00 = 2026-12-03T16:59:59.999Z
 * ทำให้มื้อที่บันทึกตอน 06:30 น. (23:30Z ของวันที่ 2) ยังถูกนับรวมอยู่ในวันที่ 3 อย่างถูกต้อง
 */
export function getLocalDayUtcBounds(
  dateInput: string | Date,
  tzOffsetMinutes: number = DEFAULT_TZ_OFFSET_MINUTES,
) {
  const { year, month, date } = resolveCalendarParts(dateInput, tzOffsetMinutes);
  const offsetMs = tzOffsetMinutes * MS_PER_MINUTE;

  const startUtc = new Date(Date.UTC(year, month, date, 0, 0, 0, 0) + offsetMs);
  const endUtc = new Date(Date.UTC(year, month, date, 23, 59, 59, 999) + offsetMs);

  return { startUtc, endUtc };
}

/**
 * ช่วงเวลาของ "หนึ่งเดือน" แบบ UTC
 * หมายเหตุ: เดือนที่รับเข้ามาเป็นแบบคนใช้ (1 = มกราคม ... 12 = ธันวาคม)
 * แต่ Date.UTC ใช้ month แบบ 0-11 จึงต้องลบ 1
 */
export function getUtcMonthRange(year: number, month: number) {
  return {
    start: new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0)),
    // วันที่ 0 ของเดือนถัดไป = วันสุดท้ายของเดือนนี้ (เช่น Date.UTC(2026, 8, 0) = 31 ส.ค. 2026)
    end: new Date(Date.UTC(year, month, 0, 23, 59, 59, 999)),
  };
}
