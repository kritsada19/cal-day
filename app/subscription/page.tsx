"use client";

import { useState } from "react";
import { useSession } from "next-auth/react";
import axios from "axios";
import { Check } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { logger } from "@/lib/logger";
import { useProfile } from "@/components/providers/ProfileProvider";

const features = ["feature1", "feature2",] as const;

export default function SubscriptionPage() {
  const t = useTranslations("subscription");
  const locale = useLocale();
  const [loading, setLoading] = useState(false);
  const { data: session } = useSession();
  const { profileData, hasLoadedProfile } = useProfile();

  const plan = profileData?.subscription?.plan || "FREE"
  const expiresAt = profileData?.subscription?.endAt || null

  const isLoadingProfile = !!session && !hasLoadedProfile;

  const isPro = plan === "PRO";
  const formattedExpiry = expiresAt
    ? new Date(expiresAt).toLocaleDateString(locale, {
      year: "numeric",
      month: "short",
      day: "numeric",
    })
    : null;

  const handleSubscribe = async () => {
    try {
      setLoading(true);
      const res = await axios.post(
        "/api/checkout",
        {},
        { headers: { "Idempotency-Key": crypto.randomUUID() } }
      );
      if (res.data.url) {
        window.location.href = res.data.url;
      }
    } catch (error) {
      logger.error({ err: error }, "Subscription error");
    } finally {
      setLoading(false);
    }
  };

  const handleManageSubscription = async () => {
    try {
      setLoading(true);
      const res = await axios.post("/api/checkout/portal");
      if (res.data.url) {
        window.location.href = res.data.url;
      }
    } catch (error) {
      logger.error({ err: error }, "Portal error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative flex min-h-[85vh] flex-1 flex-col items-center overflow-hidden bg-canvas px-4 py-12 text-ink selection:bg-highlight selection:text-ink md:py-16">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-1/2 h-72 w-xl max-w-full -translate-x-1/2 rounded-full bg-highlight/40 blur-3xl"
      />

      {/* Title Area */}
      <div className="relative mb-10 text-center">
        <h1 className="text-3xl font-semibold tracking-tight text-ink">{t("title")}</h1>
      </div>

      {/* Subscription Card Container */}
      <div className="relative w-full max-w-md rounded-2xl border border-line bg-surface p-6 shadow-soft sm:p-8">
        <div className="mb-8 text-center">
          <div className="flex flex-wrap items-center justify-center gap-3">
            <h2 className="text-2xl font-bold tracking-tight text-ink">{t("proPlan")}</h2>
            {isPro && (
              <span className="rounded-full bg-highlight px-3 py-1 text-sm font-semibold text-ink">
                {t("active")}
              </span>
            )}
          </div>
          <p className="mt-2 text-base text-muted">{t("subtitle")}</p>
          <p className="mt-5 flex items-baseline justify-center gap-1">
            <span className="text-4xl font-bold tracking-tight text-ink">{t("price")}</span>
            <span className="text-sm text-muted">{t("perMonth")}</span>
          </p>
          {isPro && (
            <p className="mt-3 text-sm text-muted">
              {formattedExpiry
                ? t("expiresOn", { date: formattedExpiry })
                : t("noExpiration")}
            </p>
          )}
        </div>

        {/* Feature List */}
        <ul className="mb-8 space-y-4">
          {features.map((feature) => (
            <li key={feature} className="flex items-center gap-3 text-base text-ink">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary-tint text-primary">
                <Check className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              </span>
              {t(feature)}
            </li>
          ))}
        </ul>

        {/* Action Button */}
        <div>
          <button
            onClick={isPro ? handleManageSubscription : handleSubscribe}
            disabled={loading || !session || isLoadingProfile}
            aria-busy={loading || isLoadingProfile}
            className="min-h-12 w-full cursor-pointer rounded-xl bg-primary px-6 py-3 text-base font-semibold text-on-primary transition-colors duration-200 hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading || isLoadingProfile
              ? t("loading")
              : !session
                ? t("loginRequired")
                : isPro
                  ? t("manageSubscription")
                  : t("upgradeToPro")}
          </button>

          {!session && (
            <p className="mt-4 text-center text-sm text-muted">
              {t("loginToAccess")}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}