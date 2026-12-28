import { ChipRow, SettingsMark } from "../SettingsPrimitives";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ChevronRight, Search } from "lucide-react";
import { useStore, type ConfigStatus } from "@/state/store";
import { cn } from "@/lib/cn";
import { scrollParent, scrollWithin } from "@/lib/scroll-within";
import { t } from "@/lib/i18n";
import { BoatOfferPanel } from "../BoatOffer";
import { LiveProviderSettings } from "../LiveProviderSettings";
import { VoiceEveryReplySetting } from "../VoiceEveryReplySetting";
import { BuiltInReplyWait, LmStudioServer, OtherOpenAiCompatServers } from "../OpenAiCompatServers";
import { OllamaServer } from "../OllamaServer";
import { KEY_CATALOG, KEY_SECTIONS, keyHidden, keyMatches, savedState, type KeyEntry, type KeyId, type KeySectionId } from "./key-catalog";
import { finishKeyFocus, useKeyFocus, type KeyFocusRequest } from "./key-focus";
import { AnthropicEveryClaudeBot, OpenAiCompatUrl, OpenCodeProviderKeys, VpsConnection } from "./KeyPanels";
import { KEY_CONTENT, KEY_ROW, KeyRow, MaskedKey, RowHeading, type KeyStatus, KeyMarkIcon, KeyStatusChip } from "./KeyRow";

const CARD = "rounded-xl bg-card in-data-[settings-look=simple]:rounded-[12px] in-data-[settings-look=simple]:border-[0.5px] in-data-[settings-look=simple]:border-(--settings-edge) in-data-[settings-look=simple]:bg-menu";
const HIGHLIGHT_MS = 1600;

const PANELS: Partial<Record<KeyId, (visible: boolean) => ReactNode>> = {
  opencodeProviders: () => <OpenCodeProviderKeys />,
  ollama: (visible) => <OllamaServer visible={visible} />,
  lmStudio: () => <LmStudioServer heading={false} />,
  vps: () => <VpsConnection />,
};

const EXTRAS: Partial<Record<KeyId, () => ReactNode>> = {
  anthropic: () => <AnthropicEveryClaudeBot />,
  openaiCompat: () => <><OpenAiCompatUrl /><BuiltInReplyWait /><OtherOpenAiCompatServers /></>,
  box: () => <BoatOfferPanel />,
  liveKey: () => <LiveProviderSettings />,
};

function connected(entry: KeyEntry, config: ConfigStatus | null | undefined): boolean {
  if (entry.kind === "uses") return false;
  const saved = savedState(entry, config);
  return saved.configured || saved.included === true;
}

function PanelRow({ entry, visible }: { entry: KeyEntry; visible: boolean }) {
  const { state } = useStore();
  const titleId = useId();
  const saved = savedState(entry, state.config);
  const status: KeyStatus = saved.configured ? { tone: "ok", text: t("keys.connected") } : null;
  return (
    <div data-key-row={entry.id} role="group" aria-labelledby={titleId} className={KEY_ROW}>
      <RowHeading entry={entry} status={status} titleId={titleId} />
      <div className={cn("flex flex-col gap-2", KEY_CONTENT)}>{PANELS[entry.id]?.(visible)}</div>
    </div>
  );
}

function ElsewhereRow({ entry }: { entry: KeyEntry }) {
  const { state, dispatch } = useStore();
  const titleId = useId();
  const opens = entry.opens;
  const saved = savedState(entry, state.config);
  const status: KeyStatus = saved.configured ? { tone: "ok", text: t("keys.connected") } : null;
  return (
    <div data-key-row={entry.id} role="group" aria-labelledby={titleId} className={KEY_ROW}>
      <RowHeading entry={entry} status={status} titleId={titleId} />
      <div className={cn("flex flex-col gap-2", KEY_CONTENT)}>
        {saved.configured && <div className="flex"><MaskedKey saved={saved} label={t(entry.labelKey)} /></div>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {entry.whereKey && <span className="min-w-0 flex-1 text-[12px] leading-4 text-ink-secondary">{t(entry.whereKey)}</span>}
          {opens && (
            <button type="button" data-key-open className="ui-button shrink-0" onClick={() => dispatch({ type: "toggleAppSettings", open: true, section: opens })}>
              {t("keys.row.open")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function KeyCatalogRow({ entry, visible }: { entry: KeyEntry; visible: boolean }) {
  if (entry.kind === "uses" && entry.uses) return <KeyRow id={entry.uses} row={entry.id} />;
  if (entry.kind === "panel") return <PanelRow entry={entry} visible={visible} />;
  if (entry.kind === "elsewhere") return <ElsewhereRow entry={entry} />;
  return <KeyRow id={entry.id}>{EXTRAS[entry.id]?.()}</KeyRow>;
}

function KeySection({ id, rows, open, onToggle }: { id: KeySectionId; rows: KeyEntry[]; open: boolean; onToggle: () => void }) {
  const { state } = useStore();
  const section = KEY_SECTIONS.find((candidate) => candidate.id === id)!;
  const headId = useId();
  const bodyId = useId();
  const count = rows.filter((entry) => connected(entry, state.config)).length;
  return (
    <section data-keys-section={id} aria-labelledby={headId} className={CARD}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
        className="flex w-full cursor-pointer items-center gap-3 rounded-[inherit] px-4 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/60"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span id={headId} className="text-[14px] font-medium leading-5 text-ink">{t(section.titleKey)}</span>
          <span className="text-[13px] leading-[18px] text-ink-secondary">{t(section.purposeKey)}</span>
        </span>
        {count > 0 && <span className="shrink-0 text-[12px] leading-4 text-ink-secondary">{t("keys.section.connected", { count })}</span>}
        <ChevronRight size={14} aria-hidden="true" className={cn("shrink-0 text-ink-secondary transition-transform motion-reduce:transition-none", open && "rotate-90")} />
      </button>
      <div id={bodyId} hidden={!open} className="flex flex-col gap-0.5 border-t border-hairline/40 px-1 py-1.5 in-data-[settings-look=simple]:border-t-[0.5px] in-data-[settings-look=simple]:border-(--settings-edge)">
        {rows.map((entry) => <KeyCatalogRow key={entry.id} entry={entry} visible={open} />)}
        {id === "voice" && <VoiceEveryReplySetting />}
      </div>
    </section>
  );
}

function SearchField({ query, onQuery }: { query: string; onQuery: (query: string) => void }) {
  return (
    <div className="flex h-8 items-center gap-2 rounded-lg bg-ink/[0.05] px-[9px] focus-within:ring-2 focus-within:ring-focus/60">
      <Search size={15} aria-hidden="true" className="shrink-0 text-ink-secondary" />
      <input
        data-keys-search
        type="text"
        value={query}
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !query) return;
          event.preventDefault();
          event.stopPropagation();
          onQuery("");
        }}
        placeholder={t("keys.search.placeholder")}
        aria-label={t("keys.search.aria")}
        autoComplete="off"
        spellCheck={false}
        className="w-full min-w-0 bg-transparent text-[13px] text-ink placeholder:text-ink-secondary focus:outline-none"
      />
    </div>
  );
}

/** One service on one line; its field or panel shows only while it is the open one. */
function FlatKeyItem({ entry, open, onToggle }: { entry: KeyEntry; open: boolean; onToggle: () => void }) {
  const { state } = useStore();
  const saved = savedState(entry, state.config);
  const isConnected = connected(entry, state.config);
  const status: KeyStatus = isConnected ? { tone: "ok", text: saved.last4 ? `••••${saved.last4}` : t("keys.connected") } : null;
  const toggle = (
    <button type="button" data-key-toggle={entry.id} aria-expanded={open} onClick={onToggle} className="ui-button shrink-0">
      {open ? t("common.close") : isConnected ? t("keys.row.edit") : entry.kind === "panel" || entry.kind === "elsewhere" ? t("keys.row.setUp") : t("keys.row.add")}
    </button>
  );
  if (open) {
    return (
      <div data-key-item={entry.id} className="flex items-start">
        <div className="min-w-0 flex-1"><KeyCatalogRow entry={entry} visible /></div>
        <div className="py-3 pr-4">{toggle}</div>
      </div>
    );
  }
  return (
    <div data-key-item={entry.id} className="flex items-center gap-3 px-4 py-2">
      <span data-settings-slot="" className="flex size-8 shrink-0 items-center justify-center"><SettingsMark><KeyMarkIcon entry={entry} /></SettingsMark></span>
      <span className="shrink-0 text-[14px] leading-5 text-ink">{t(entry.labelKey)}</span>
      <span title={t(entry.purposeKey)} className="min-w-0 flex-1 truncate text-[13px] leading-[18px] text-ink-secondary">{t(entry.purposeKey)}</span>
      <KeyStatusChip status={status} />
      {toggle}
    </div>
  );
}

function FlatKeys({ entries, open, onToggle }: { entries: KeyEntry[]; open: KeyId | null; onToggle: (id: KeyId) => void }) {
  return (
    <div className={cn(CARD, "flex flex-col divide-y divide-hairline/40")}>
      {entries.map((entry) => <FlatKeyItem key={entry.id} entry={entry} open={open === entry.id} onToggle={() => onToggle(entry.id)} />)}
    </div>
  );
}

function landOn(page: HTMLElement | null, request: KeyFocusRequest, section: KeySectionId): boolean {
  const row = request.row ? page?.querySelector<HTMLElement>(`[data-key-row="${request.row}"]`) : page?.querySelector<HTMLElement>(`[data-keys-section="${section}"]`);
  if (!row || row.closest("[hidden]")) return false;
  const scroller = scrollParent(row);
  if (scroller) scrollWithin(scroller, row, request.row ? "center" : "start", 16);
  if (!request.row) return true;
  row.querySelector<HTMLElement>("[data-key-input], [data-key-replace], [data-key-own], [data-key-open], input, button")?.focus({ preventScroll: true });
  row.setAttribute("data-key-highlight", "");
  window.setTimeout(() => row.removeAttribute("data-key-highlight"), HIGHLIGHT_MS);
  return true;
}

/** `bare`: AI's connections tab, one flat list with the connected services first; `exclude`: sections listed elsewhere
 * (AI providers are AI's own Providers list), unless a search or a link asks for a key in one. */
export function KeysPage({ bare = false, exclude = [] }: { bare?: boolean; exclude?: KeySectionId[] } = {}) {
  const { state } = useStore();
  const catalog = KEY_CATALOG.filter((entry) => entry.id !== "box");
  const [query, setQuery] = useState("");
  const focus = useKeyFocus();
  const [openRow, setOpenRow] = useState<KeyId | null>(() => focus?.row ?? null);
  const [filter, setFilter] = useState<KeySectionId | null>(null);
  // Which services lead the list is settled on arrival, so a row does not jump away as its key is saved.
  const [first] = useState<ReadonlySet<KeyId>>(() => new Set(catalog.filter((entry) => connected(entry, state.config)).map((entry) => entry.id)));
  const [open, setOpen] = useState<ReadonlySet<KeySectionId>>(() => new Set(
    KEY_SECTIONS.filter((section) => section.id === "ai" || (!bare && catalog.some((entry) => entry.section === section.id && connected(entry, state.config))))
      .map((section) => section.id),
  ));
  const pageRef = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();

  useEffect(() => {
    if (!focus) return;
    const section = catalog.find((entry) => entry.id === focus.row)?.section ?? "ai";
    setQuery("");
    setFilter(null);
    if (focus.row) setOpenRow(focus.row);
    setOpen((current) => current.has(section) ? current : new Set([...current, section]));
    let frame = 0;
    let tries = 0;
    const attempt = () => {
      if (landOn(pageRef.current, focus, section) || ++tries > 60) finishKeyFocus(focus);
      else frame = window.requestAnimationFrame(attempt);
    };
    frame = window.requestAnimationFrame(attempt);
    return () => window.cancelAnimationFrame(frame);
  }, [catalog, focus]);

  const rows = catalog.filter((entry) => keyMatches(entry, q, state.config) && !keyHidden(entry.id, state.config));
  const asked = focus ? catalog.find((entry) => entry.id === focus.row)?.section : undefined;
  const sections = KEY_SECTIONS.filter((section) => !exclude.includes(section.id) || section.id === asked).flatMap((section) => {
    const own = rows.filter((entry) => entry.section === section.id);
    return own.length > 0 ? [{ id: section.id, rows: own }] : [];
  });

  if (bare) {
    const shown = q ? catalog.filter((entry) => keyMatches(entry, q, state.config) && !keyHidden(entry.id, state.config)) : sections.flatMap((section) => section.rows);
    const listed = shown.filter((entry) => q !== "" || filter === null || entry.section === filter);
    const lead = listed.filter((entry) => first.has(entry.id));
    const rest = listed.filter((entry) => !first.has(entry.id));
    const toggleRow = (id: KeyId) => setOpenRow((current) => current === id ? null : id);
    return (
      <div ref={pageRef} data-keys-page="" className="flex flex-col gap-3">
        <SearchField query={query} onQuery={setQuery} />
        {!q && (
          <ChipRow data="data-keys-filter" value={filter ?? "all"} onPick={(id) => setFilter(id === "all" ? null : id)}
            options={[{ id: "all" as const, label: t("keys.filter.all") }, ...sections.map((section) => ({ id: section.id, label: t(KEY_SECTIONS.find((known) => known.id === section.id)!.titleKey) }))]} />
        )}
        {listed.length === 0 && <p data-keys-empty className="px-1 text-[13px] leading-[18px] text-ink-secondary">{t("keys.search.none", { query: query.trim() })}</p>}
        {lead.length > 0 && (
          <section data-keys-group="connected" className="flex flex-col gap-1">
            <h3 className="px-1 text-[12px] leading-4 text-ink-secondary">{t("keys.connected")}</h3>
            <FlatKeys entries={lead} open={openRow} onToggle={toggleRow} />
          </section>
        )}
        {rest.length > 0 && (
          <section data-keys-group="other" className="flex flex-col gap-1">
            <h3 className="px-1 text-[12px] leading-4 text-ink-secondary">{t("keys.group.other")}</h3>
            <FlatKeys entries={rest} open={openRow} onToggle={toggleRow} />
          </section>
        )}
        {(filter === "voice" && !q) && <div className={CARD}><VoiceEveryReplySetting /></div>}
      </div>
    );
  }
  return (
    <div ref={pageRef} data-keys-page className="flex flex-col gap-4">
      <p className="text-[13px] leading-[18px] text-ink-secondary">{t("settings.connections.subtitle")}</p>
      <SearchField query={query} onQuery={setQuery} />
      {sections.length === 0 ? (
        <p data-keys-empty className="px-1 text-[13px] leading-[18px] text-ink-secondary">{t("keys.search.none", { query: query.trim() })}</p>
      ) : sections.map(({ id, rows: sectionRows }) => (
        <KeySection
          key={id}
          id={id}
          rows={sectionRows}
          open={q !== "" || open.has(id)}
          onToggle={() => setOpen((current) => {
            const next = new Set(current);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
          })}
        />
      ))}
    </div>
  );
}
