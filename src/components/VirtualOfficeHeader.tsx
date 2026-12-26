import type { HTMLAttributes } from "react";
import {
  BarChart3,
  Compass,
  MessagesSquare,
  Moon,
  Play,
  Sun,
  SunMoon,
  Trophy,
  Users,
  UsersRound,
} from "lucide-react";

import type { OfficeLightingMode } from "./VirtualOfficeScene";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { teamMapBotCount } from "@/lib/team-map";
import type { OfficeKpiSummary } from "@/lib/virtual-office-kpi";

export function VirtualOfficeHeader({
  dragProps,
  botCount,
  workingCount,
  talkingCount,
  activeHandoffs,
  kpi,
  roundtableOpen,
  roundtableAttendeeCount,
  kpiOpen,
  demoActive,
  lightingMode,
  lightingLabel,
  onToggleRoundtable,
  onToggleKpi,
  onToggleDemo,
  onCycleLighting,
  onResetCamera,
  onOpenTeamMap,
}: {
  dragProps: HTMLAttributes<HTMLElement>;
  botCount: number;
  workingCount: number;
  talkingCount: number;
  activeHandoffs: number;
  kpi: OfficeKpiSummary;
  roundtableOpen: boolean;
  roundtableAttendeeCount: number;
  kpiOpen: boolean;
  demoActive: boolean;
  lightingMode: OfficeLightingMode;
  lightingLabel: string;
  onToggleRoundtable: () => void;
  onToggleKpi: () => void;
  onToggleDemo: () => void;
  onCycleLighting: () => void;
  onResetCamera: () => void;
  onOpenTeamMap: () => void;
}) {
  return (
    <header
      {...dragProps}
      // LivingTwinOS: thanh trên kiểu bảng điểm truyền hình bóng đá (nền xanh sân cỏ, vạch trắng, huy hiệu LIVE).
      className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b-2 border-white/80 bg-gradient-to-r from-[#0a3a1c] via-[#14642f] to-[#0a3a1c] px-6 py-4 text-white max-md:pl-12"
    >
      <div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Trophy size={18} className="text-amber-300" />
          <h1 className="text-[17px] font-semibold uppercase tracking-wide text-white">{t("office3d.title")}</h1>
          <span className="inline-flex items-center gap-1 rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold tracking-widest text-white">
            <span className="size-1.5 animate-pulse rounded-full bg-white" />
            LIVE
          </span>
          <span className="text-[11px] text-white/80">{teamMapBotCount(botCount)}</span>
          {botCount > 0 && (
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium",
                workingCount > 0 ? "bg-white/20 text-white" : "bg-black/25 text-white/80",
              )}
            >
              <span className={cn("size-1.5 rounded-full", workingCount > 0 ? "animate-pulse bg-lime-300" : "bg-white/45")} />
              {workingCount > 0
                ? t("office3d.workingCount", { count: workingCount })
                : talkingCount > 0
                  ? t("office3d.talkingCount", { count: talkingCount })
                  : t("office3d.allIdle")}
            </span>
          )}
          {workingCount > 0 && talkingCount > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] font-medium text-white">
              <MessagesSquare size={11} />
              {t("office3d.talkingCount", { count: talkingCount })}
            </span>
          )}
          {activeHandoffs > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] font-medium text-white">
              {t("office3d.handoffActive", { count: activeHandoffs })}
            </span>
          )}
        </div>
        <p className="mt-1 text-[12px] text-white/75">{t("office3d.description")}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {botCount >= 2 && (
          <button
            type="button"
            data-office-roundtable-toggle
            onClick={onToggleRoundtable}
            aria-pressed={roundtableOpen}
            title={t("office3d.roundtable.buttonHint")}
            className={cn(
              "flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[12px] font-medium transition-colors",
              roundtableOpen
                ? "border-accent/50 bg-accent/15 text-ink"
                : "border-hairline/60 bg-panel text-ink-secondary hover:bg-control hover:text-ink",
            )}
          >
            <Users size={14} className={cn(roundtableOpen ? "text-accent" : "text-ink-secondary")} />
            <span>
              {roundtableOpen
                ? t("office3d.roundtable.buttonActive", { count: roundtableAttendeeCount })
                : t("office3d.roundtable.button")}
            </span>
          </button>
        )}

        {botCount > 0 && (
          <button
            type="button"
            data-office-kpi-toggle
            onClick={onToggleKpi}
            aria-pressed={kpiOpen}
            title={t("office3d.kpi.buttonHint")}
            className={cn(
              "flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[12px] font-medium transition-colors",
              kpiOpen
                ? "border-accent/50 bg-accent/15 text-ink"
                : "border-hairline/60 bg-panel text-ink-secondary hover:bg-control hover:text-ink",
            )}
          >
            <BarChart3 size={14} className={cn(kpiOpen ? "text-accent" : "text-ink-secondary")} />
            <span>{t("office3d.kpi.button")}</span>
            {kpi.alertCount > 0 && (
              <span
                className={cn(
                  "inline-flex min-w-[18px] items-center justify-center rounded-full px-1.5 py-0.2 text-[10px] font-semibold text-white",
                  kpi.health === "critical" ? "bg-danger" : "bg-warning",
                )}
              >
                {kpi.alertCount}
              </span>
            )}
          </button>
        )}

        {botCount > 0 && (botCount <= 16 || demoActive) && (
          <button
            type="button"
            data-office-demo-toggle
            onClick={onToggleDemo}
            aria-pressed={demoActive}
            title={t("office3d.simulateHint")}
            className={cn(
              "flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[12px] font-medium transition-colors",
              demoActive
                ? "border-success/50 bg-success/15 text-success"
                : "border-hairline/60 bg-panel text-ink-secondary hover:bg-control hover:text-ink",
            )}
          >
            <Play size={13} className={cn(demoActive && "fill-current")} />
            <span>{demoActive ? t("office3d.simulating") : t("office3d.simulate")}</span>
          </button>
        )}

        <button
          type="button"
          onClick={onCycleLighting}
          title={lightingLabel}
          aria-label={lightingLabel}
          className="flex items-center gap-1.5 rounded-lg border border-hairline/60 bg-panel px-3 py-2 text-[12px] font-medium text-ink-secondary transition-colors hover:bg-control hover:text-ink"
        >
          {lightingMode === "day" ? <Sun size={14} /> : lightingMode === "night" ? <Moon size={14} /> : <SunMoon size={14} />}
          <span className="max-sm:hidden">{lightingLabel}</span>
        </button>

        <button
          type="button"
          onClick={onResetCamera}
          title={t("office3d.resetCamera")}
          aria-label={t("office3d.resetCamera")}
          className="flex items-center gap-1.5 rounded-lg border border-hairline/60 bg-panel px-3 py-2 text-[12px] font-medium text-ink-secondary transition-colors hover:bg-control hover:text-ink"
        >
          <Compass size={14} />
          <span className="max-lg:hidden">{t("office3d.resetCamera")}</span>
        </button>

        <button
          type="button"
          onClick={onOpenTeamMap}
          className="flex items-center gap-1.5 rounded-lg border border-hairline/60 bg-panel px-3 py-2 text-[12px] font-medium text-ink-secondary transition-colors hover:bg-control hover:text-ink"
        >
          <UsersRound size={14} />
          <span>{t("office3d.openTeamMap")}</span>
        </button>
      </div>
    </header>
  );
}
