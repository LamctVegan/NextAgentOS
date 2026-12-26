import { cn } from "@/lib/cn";

export function AppBrand({ markOnly = false, className }: { markOnly?: boolean; className?: string }) {
  return (
    <div data-app-brand className={cn("flex min-w-0 select-none items-center gap-2", className)}>
      <img src="/app-icon.svg" alt={markOnly ? "LivingTwinOS" : ""} width={32} height={32} draggable={false} className="size-8 shrink-0 rounded-lg" />
      {!markOnly && <span className="truncate text-[16px] font-semibold text-ink">LivingTwinOS</span>}
    </div>
  );
}
