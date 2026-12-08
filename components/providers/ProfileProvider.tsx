"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import axios from "axios";
import { useSession } from "next-auth/react";
import { useSSE } from "@/components/providers/SSEProvider";
import { deduplicateRequest } from "@/lib/http/request-deduplication";
import { logger } from "@/lib/logger";
import type { NutritionTargets } from "@/lib/nutrition";

/**
 * โครงสร้างข้อมูลที่ได้รับจาก GET /api/profile
 * รวมข้อมูลผู้ใช้, โปรไฟล์, เป้าหมายโภชนาการ, และความคืบหน้ารายวันไว้จุดเดียว
 * เพื่อให้ทั้ง Navbar และ DashboardClient ใช้ type เดียวกัน
 */
export type ProfileApiResponse = {
  id?: number;
  name?: string | null;
  email?: string | null;
  role?: string;
  subscription?: {
    plan?: string | null;
    endAt?: string | null;
  } | null;
  profile: {
    gender?: string | null;
    age?: number | null;
    weight?: number | null;
    height?: number | null;
    exerciseLevel?: string | null;
    goal?: string | null;
  } | null;
  bmi: number | null;
  bmiStatus: { label: string; tone: string } | null;
  nutritionTargets: NutritionTargets | null;
  dailyProgress: {
    calories: { consumed: number; target: number; percent: number };
    protein: { consumed: number; target: number; percent: number };
  };
  isPro?: boolean;
  aiUsage?: number;
  aiLimit?: number;
  aiRemaining?: number;
};

type ProfileContextValue = {
  profileData: ProfileApiResponse | null;
  hasLoadedProfile: boolean;
  refreshProfile: () => Promise<void>;
};

const ProfileContext = createContext<ProfileContextValue | null>(null);

/**
 * ProfileProvider: ศูนย์กลางโหลดและแชร์ข้อมูลโปรไฟล์ + ความคืบหน้ารายวัน
 *
 * เหตุผลที่รวมไว้ที่เดียว (แทนการให้ Navbar และ DashboardClient ต่างคนต่างยิง):
 * 1. เดิม Navbar ยิง /api/profile (ไม่ส่ง timezone) ส่วน DashboardClient ยิง /api/profile?timezone=...
 *    ทำให้ key ของ deduplicateRequest ไม่ตรงกัน และ cache ฝั่ง Redis แยกคนละ key → ยิงซ้ำ 2 รอบ
 * 2. รวม state และ SSE listener (meal.created, meal.deleted, profile.updated) ไว้จุดเดียว
 *    เพื่อให้ยิง API เพียงครั้งเดียวแล้วอัปเดตทุก component ที่ใช้พร้อมกัน
 */
export function ProfileProvider({ children }: { children: ReactNode }) {
  const { data: session, status } = useSession();
  // ผูก userId เข้ากับ state โดยตรง เพื่อไม่ต้องเรียก setState ใน useEffect ตอน sign out หรือสลับบัญชี
  const [profileState, setProfileState] = useState<{
    loadedUserId: string | number | null;
    data: ProfileApiResponse | null;
  }>({
    loadedUserId: null,
    data: null,
  });

  const userId = session?.user?.id;
  const userRole = session?.user?.role;
  const isTrackableUser =
    status === "authenticated" && Boolean(userId) && userRole !== "ADMIN";

  const refreshProfile = useCallback(async () => {
    // ข้ามถ้ายังไม่มี userId หรือเป็น ADMIN (Navbar ของแอดมินไม่ได้แสดงยอดแคลอรีรายวัน)
    if (!userId || userRole === "ADMIN") return;

    try {
      // ส่ง timezone ของ browser ไปด้วยเสมอ เพื่อให้ API คำนวณวันและใช้ Redis cache key เดียวกันทุกที่
      const tzOffset = new Date().getTimezoneOffset();

      // ใช้ key รูปแบบเดียวทั้งแอปเพื่อให้ deduplicateRequest กันการยิงซ้ำได้จริง
      const res = await deduplicateRequest(
        `profile:fetch:${userId}:${tzOffset}`,
        () => axios.get<ProfileApiResponse>(`/api/profile?timezone=${tzOffset}`)
      );

      setProfileState({
        loadedUserId: userId,
        data: res.data,
      });
    } catch (error) {
      // 401 เกิดได้ตอน session หมดอายุ ไม่ต้อง log เป็น error รบกวน
      if (!axios.isAxiosError(error) || error.response?.status !== 401) {
        logger.error({ err: error }, "Error fetching profile data");
      }
      setProfileState({
        loadedUserId: userId,
        data: null,
      });
    }
  }, [userId, userRole]);

  // โหลดข้อมูลครั้งแรกเมื่อยืนยันตัวตนแล้ว (ไม่ต้องตั้ง state ล้างค่าใน effect เพราะคำนวณจาก userId ปัจจุบัน)
  useEffect(() => {
    if (!isTrackableUser) {
      return;
    }

    const loadProfile = async () => {
      await refreshProfile();
    };

    void loadProfile();
  }, [isTrackableUser, refreshProfile]);

  // ฟัง SSE event จากจุดเดียว เพื่อ refetch ครั้งเดียวแล้วอัปเดตทั้ง Navbar และ Dashboard พร้อมกัน
  useSSE("meal.created", refreshProfile);
  useSSE("meal.deleted", refreshProfile);
  useSSE("profile.updated", refreshProfile);

  const hasLoadedProfile =
    isTrackableUser && profileState.loadedUserId === userId;
  const profileData = hasLoadedProfile ? profileState.data : null;

  return (
    <ProfileContext.Provider
      value={{
        profileData,
        hasLoadedProfile,
        refreshProfile,
      }}
    >
      {children}
    </ProfileContext.Provider>
  );
}

/**
 * Hook สำหรับดึงข้อมูลโปรไฟล์และความคืบหน้ารายวันจาก ProfileProvider
 */
export function useProfile(): ProfileContextValue {
  const context = useContext(ProfileContext);
  if (!context) {
    throw new Error("useProfile must be used inside ProfileProvider");
  }
  return context;
}

