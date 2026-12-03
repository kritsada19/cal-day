"use client";

import { useCallback, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import Link from "next/link";
import axios from "axios";
import { useTranslations } from "next-intl";
import {
    Activity,
    AlertTriangle,
    BarChart3,
    Coins,
    Cpu,
    RefreshCw,
    Shield,
    Users,
} from "lucide-react";

interface DailyCostPoint {
    day: string;
    costUsd: number;
    requests: number;
}

interface MonthlyCostPoint {
    month: string;
    costUsd: number;
    requests: number;
}

interface TopUserPoint {
    userId: number;
    name: string | null;
    email: string | null;
    requests: number;
    costUsd: number;
}

interface CostMonitoringData {
    totalRequests: number;
    failedRequests: number;
    failureRate: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    totalCostUsd: number;
    avgCostPerUserUsd: number;
    dailyCosts: DailyCostPoint[];
    monthlyCosts: MonthlyCostPoint[];
    topUsers: TopUserPoint[];
}

interface AiUsageLogItem {
    id: number;
    userId: number;
    endpoint: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
    success: boolean;
    errorCode: string | null;
    createdAt: string;
    user: {
        name: string | null;
        email: string | null;
    };
}

interface LogsResponse {
    logs: AiUsageLogItem[];
    pagination: {
        page: number;
        limit: number;
        total: number;
        totalPages: number;
    };
}

const cardClass = "rounded-2xl border border-line bg-surface p-6 shadow-soft";
const focusRing =
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

function CostBarChart({
    title,
    items,
    emptyLabel,
}: {
    title: string;
    items: Array<{ label: string; costUsd: number; requests: number }>;
    emptyLabel: string;
}) {
    const maxCost = Math.max(...items.map((i) => i.costUsd), 0.000001);

    return (
        <div className={cardClass}>
            <div className="mb-4 flex items-center gap-2">
                <BarChart3 className="h-5 w-5 text-primary" strokeWidth={1.75} aria-hidden="true" />
                <h2 className="text-base font-semibold text-ink">{title}</h2>
            </div>

            {items.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted">{emptyLabel}</p>
            ) : (
                <div className="flex h-48 items-end gap-2 overflow-x-auto pb-2">
                    {items.map((item) => {
                        const heightPct = Math.max(6, Math.round((item.costUsd / maxCost) * 100));
                        return (
                            <div
                                key={item.label}
                                className="group flex min-w-9 flex-1 flex-col items-center justify-end gap-1.5"
                                title={`${item.label}: $${item.costUsd.toFixed(6)} (${item.requests})`}
                            >
                                <span className="text-[10px] font-medium text-muted opacity-0 transition-opacity group-hover:opacity-100 tabular-nums">
                                    ${item.costUsd.toFixed(4)}
                                </span>
                                <div className="flex h-32 w-full items-end justify-center rounded-lg bg-primary-tint/50 p-1">
                                    <div
                                        className="w-full rounded-md bg-primary transition-all duration-300 group-hover:opacity-85"
                                        style={{ height: `${heightPct}%` }}
                                    />
                                </div>
                                <span className="truncate text-[11px] text-muted tabular-nums">
                                    {item.label}
                                </span>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}

export default function AdminAiUsagePage() {
    const { data: session, status } = useSession();
    const t = useTranslations("admin");

    const [monitoring, setMonitoring] = useState<CostMonitoringData | null>(null);
    const [logsData, setLogsData] = useState<LogsResponse | null>(null);
    const [page, setPage] = useState(1);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const fetchData = useCallback(async (targetPage: number) => {
        setLoading(true);
        setError(null);
        try {
            const tzOffset = new Date().getTimezoneOffset();
            const res = await axios.get<LogsResponse & { costMonitoring: CostMonitoringData }>(
                `/api/admin/aiUsage?page=${targetPage}&limit=20&timezone=${tzOffset}`,
            );
            setMonitoring(res.data.costMonitoring);
            setLogsData({ logs: res.data.logs, pagination: res.data.pagination });
        } catch (err: unknown) {
            if (axios.isAxiosError<{ message?: string }>(err)) {
                setError(err.response?.data?.message || "Failed to load AI usage data");
            } else {
                setError("Failed to load AI usage data");
            }
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (status === "authenticated" && session?.user?.role === "ADMIN") {
            const fetch = async () => {
                await fetchData(page);
            }
            fetch();
        }
    }, [status, session, page, fetchData]);

    if (status === "loading") {
        return (
            <div className="flex min-h-screen items-center justify-center bg-canvas text-ink">
                <div className="flex flex-col items-center gap-3">
                    <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
                    <p className="text-sm text-muted">{t("loadingAdminDashboard")}</p>
                </div>
            </div>
        );
    }

    if (status === "unauthenticated" || session?.user?.role !== "ADMIN") {
        return (
            <div className="flex min-h-screen flex-col items-center justify-center bg-canvas p-6 text-center text-ink">
                <Shield className="mb-4 h-12 w-12 text-danger" strokeWidth={1.75} aria-hidden="true" />
                <h1 className="mb-2 text-2xl font-bold tracking-tight">{t("accessDenied")}</h1>
                <p className="mb-6 max-w-md text-muted">{t("accessDeniedMessage")}</p>
                <Link
                    href="/dashboard"
                    className={`rounded-xl bg-primary px-6 py-2.5 font-medium text-white transition-opacity hover:opacity-90 ${focusRing}`}
                >
                    {t("returnToSafety")}
                </Link>
            </div>
        );
    }

    const dailyItems = [...(monitoring?.dailyCosts ?? [])]
        .reverse()
        .map((d) => ({
            label: new Date(d.day).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" }),
            costUsd: d.costUsd,
            requests: d.requests,
        }));

    const monthlyItems = [...(monitoring?.monthlyCosts ?? [])]
        .reverse()
        .map((m) => ({
            label: new Date(m.month).toLocaleDateString(undefined, { year: "2-digit", month: "short", timeZone: "UTC" }),
            costUsd: m.costUsd,
            requests: m.requests,
        }));

    return (
        <div className="min-h-screen bg-canvas p-4 pb-24 text-ink sm:p-6 md:p-10 lg:pb-10">
            <div className="mx-auto max-w-6xl">
                {/* Header */}
                <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
                    <div>
                        <div className="mb-1 flex items-center gap-2">
                            <span className="inline-flex items-center rounded-full bg-primary-tint px-3 py-1 text-xs font-semibold text-primary">
                                {t("systemOverview")}
                            </span>
                        </div>
                        <h1 className="text-3xl font-bold tracking-tight">{t("aiCostAndUsage")}</h1>
                        <p className="mt-1 text-sm text-muted">{t("aiUsagePageSubtitle")}</p>
                    </div>

                    <button
                        onClick={() => fetchData(page)}
                        disabled={loading}
                        className={`inline-flex items-center gap-2 self-start rounded-xl border border-line bg-surface px-4 py-2 text-sm font-medium text-ink shadow-soft transition-colors hover:border-primary disabled:opacity-50 sm:self-auto ${focusRing}`}
                    >
                        <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} strokeWidth={1.75} />
                        <span>{t("refresh")}</span>
                    </button>
                </div>

                {error && (
                    <div role="alert" className="mb-6 rounded-2xl border border-danger/30 bg-danger/10 p-4 text-sm text-danger">
                        {error}
                    </div>
                )}

                {/* Summary Cards */}
                <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div className={cardClass}>
                        <div className="mb-2 flex items-center justify-between text-muted">
                            <span className="text-sm">{t("totalAiMealRequests")}</span>
                            <Activity className="h-4 w-4 text-primary" />
                        </div>
                        <p className="text-2xl font-bold tabular-nums">{monitoring?.totalRequests ?? 0}</p>
                    </div>

                    <div className={cardClass}>
                        <div className="mb-2 flex items-center justify-between text-muted">
                            <span className="text-sm">{t("totalTokens")}</span>
                            <Cpu className="h-4 w-4 text-primary" />
                        </div>
                        <p className="text-2xl font-bold tabular-nums">
                            {(monitoring?.totalInputTokens ?? 0).toLocaleString()} / {(monitoring?.totalOutputTokens ?? 0).toLocaleString()}
                        </p>
                    </div>

                    <div className={cardClass}>
                        <div className="mb-2 flex items-center justify-between text-muted">
                            <span className="text-sm">{t("totalCostUsd")}</span>
                            <Coins className="h-4 w-4 text-primary" />
                        </div>
                        <p className="text-2xl font-bold text-primary tabular-nums">
                            ${(monitoring?.totalCostUsd ?? 0).toFixed(4)}
                        </p>
                        <p className="mt-1 text-xs text-muted tabular-nums">
                            {t("avgCostPerUser")}: ${(monitoring?.avgCostPerUserUsd ?? 0).toFixed(4)}
                        </p>
                    </div>

                    <div className={cardClass}>
                        <div className="mb-2 flex items-center justify-between text-muted">
                            <span className="text-sm">{t("failureRateLabel")}</span>
                            <AlertTriangle className="h-4 w-4 text-danger" />
                        </div>
                        <p className="text-2xl font-bold tabular-nums">
                            {monitoring?.failureRate ?? 0}%
                        </p>
                        <p className="mt-1 text-xs text-muted tabular-nums">
                            {monitoring?.failedRequests ?? 0} / {monitoring?.totalRequests ?? 0}
                        </p>
                    </div>
                </div>

                {/* Charts */}
                <div className="mb-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
                    <CostBarChart
                        title={t("dailyCostChart")}
                        items={dailyItems}
                        emptyLabel={t("noAiUsageData")}
                    />
                    <CostBarChart
                        title={t("monthlyCostChart")}
                        items={monthlyItems}
                        emptyLabel={t("noAiUsageData")}
                    />
                </div>

                {/* Top AI Users */}
                <div className={`${cardClass} mb-8`}>
                    <div className="mb-4 flex items-center gap-2">
                        <Users className="h-5 w-5 text-primary" strokeWidth={1.75} aria-hidden="true" />
                        <h2 className="text-base font-semibold text-ink">{t("topAiUsers")}</h2>
                    </div>
                    {!monitoring?.topUsers.length ? (
                        <p className="py-6 text-center text-sm text-muted">{t("noAiUsageData")}</p>
                    ) : (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                            {monitoring.topUsers.map((u) => (
                                <div key={u.userId} className="rounded-xl border border-line bg-canvas p-3">
                                    <p className="truncate text-sm font-semibold text-ink">
                                        {u.name || u.email || `User #${u.userId}`}
                                    </p>
                                    <p className="mt-1 text-xs text-muted tabular-nums">
                                        {u.requests} {t("requestsCount")}
                                    </p>
                                    <p className="mt-1 text-sm font-bold text-primary tabular-nums">
                                        ${u.costUsd.toFixed(5)}
                                    </p>
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                {/* Logs Table */}
                <div className={cardClass}>
                    <h2 className="mb-4 text-base font-semibold text-ink">{t("aiUsageLogsTitle")}</h2>
                    {!logsData?.logs.length ? (
                        <p className="py-8 text-center text-sm text-muted">{t("noAiUsageData")}</p>
                    ) : (
                        <>
                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-sm">
                                    <thead className="border-b border-line text-xs text-muted">
                                        <tr>
                                            <th className="py-2 pr-4">User</th>
                                            <th className="py-2 pr-4">{t("endpoint")}</th>
                                            <th className="py-2 pr-4">{t("tokensInOut")}</th>
                                            <th className="py-2 pr-4">{t("costUsd")}</th>
                                            <th className="py-2 pr-4">{t("status")}</th>
                                            <th className="py-2">Time</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-line">
                                        {logsData.logs.map((log) => (
                                            <tr key={log.id}>
                                                <td className="py-2.5 pr-4 font-medium">
                                                    {log.user?.name || log.user?.email || `#${log.userId}`}
                                                </td>
                                                <td className="py-2.5 pr-4 text-muted">{log.endpoint}</td>
                                                <td className="py-2.5 pr-4 tabular-nums">
                                                    {log.inputTokens} / {log.outputTokens}
                                                </td>
                                                <td className="py-2.5 pr-4 tabular-nums">${log.costUsd.toFixed(6)}</td>
                                                <td className="py-2.5 pr-4">
                                                    <span
                                                        className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${log.success
                                                            ? "bg-primary-tint text-primary"
                                                            : "bg-danger/10 text-danger"
                                                            }`}
                                                    >
                                                        {log.success ? t("success") : log.errorCode || t("failed")}
                                                    </span>
                                                </td>
                                                <td className="py-2.5 text-xs text-muted tabular-nums">
                                                    {new Date(log.createdAt).toLocaleString()}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            {logsData.pagination.totalPages > 1 && (
                                <div className="mt-4 flex items-center justify-between border-t border-line pt-4 text-sm">
                                    <button
                                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                                        disabled={page <= 1}
                                        className={`rounded-lg border border-line px-3 py-1.5 disabled:opacity-40 ${focusRing}`}
                                    >
                                        {t("previous")}
                                    </button>
                                    <span className="text-muted tabular-nums">
                                        {page} / {logsData.pagination.totalPages}
                                    </span>
                                    <button
                                        onClick={() => setPage((p) => Math.min(logsData.pagination.totalPages, p + 1))}
                                        disabled={page >= logsData.pagination.totalPages}
                                        className={`rounded-lg border border-line px-3 py-1.5 disabled:opacity-40 ${focusRing}`}
                                    >
                                        {t("next")}
                                    </button>
                                </div>
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}

