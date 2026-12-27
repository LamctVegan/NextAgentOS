import { useEffect, useState } from "react";

import { t } from "@/lib/i18n";
import { api } from "@/state/store";
import type { VideoToolsStatus } from "../../server/video-toolkit";
import { SettingRow } from "./SettingsPrimitives";

const STEPS: Record<NonNullable<VideoToolsStatus["step"]>, Parameters<typeof t>[0]> = {
  uv: "settings.videoTools.step.python",
  ffmpeg: "settings.videoTools.step.ffmpeg",
  python: "settings.videoTools.step.python",
  packages: "settings.videoTools.step.packages",
  model: "settings.videoTools.step.model",
  check: "settings.videoTools.step.check",
};

/** Settings → Data: installs the video tools into a folder the person chooses. Absent where the server cannot. */
export function VideoToolkitSettings() {
  const [status, setStatus] = useState<VideoToolsStatus | null>(null);
  const [dir, setDir] = useState("");
  const [error, setError] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);

  const installing = status?.installing === true;
  useEffect(() => {
    let live = true;
    const read = () => api("/api/video-toolkit").then((body) => { if (live) setStatus(body as VideoToolsStatus); }).catch(() => {});
    void read();
    const timer = installing ? setInterval(read, 2000) : undefined;
    return () => { live = false; clearInterval(timer); };
  }, [installing]);
  if (!status?.supported) return null;

  const install = async () => {
    setError(undefined);
    try {
      setStatus(await api("/api/video-toolkit/install", { method: "POST", body: JSON.stringify({ dir }) }) as VideoToolsStatus);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  const remove = async () => {
    setError(undefined);
    setRemoving(true);
    try {
      setStatus(await api("/api/video-toolkit/remove", { method: "POST", body: "{}" }) as VideoToolsStatus);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setRemoving(false);
      setConfirming(false);
    }
  };
  const busy = installing || removing;
  const pickFolder = window.ogb?.pickFolder;
  const problem = error ?? status.error;

  return (
    <SettingRow
      title={t("settings.videoTools.title")}
      subtitle={<span role="status" className="block">
        {installing && status.step ? t(STEPS[status.step])
          : status.installed ? t("settings.videoTools.ready", { dir: status.dir })
          : t("settings.videoTools.size")}
      </span>}
      message={!installing && problem && <p role="alert" className="text-danger">{problem}</p>}
    >
      <div className="flex flex-wrap gap-2">
        <input
          className="w-64 rounded-lg border border-hairline bg-inset px-3 py-1.5 text-[13px] text-ink placeholder:text-ink-tertiary disabled:opacity-60"
          aria-label={t("settings.videoTools.folder")}
          value={dir}
          placeholder={status.dir}
          disabled={busy}
          onChange={(event) => setDir(event.target.value)}
        />
        {pickFolder && <button type="button" className="ui-button" disabled={busy}
          onClick={() => void pickFolder(dir || undefined).then((chosen) => { if (chosen) setDir(chosen); })}>
          {t("settings.videoTools.choose")}
        </button>}
        <button type="button" className="ui-button" disabled={busy} onClick={() => void install()}>
          {installing ? t("settings.videoTools.installing") : status.installed ? t("settings.videoTools.reinstall") : t("settings.videoTools.install")}
        </button>
        {status.removable && !confirming && <button type="button" className="ui-button" disabled={busy}
          onClick={() => setConfirming(true)}>{t("settings.videoTools.remove")}</button>}
        {confirming && <>
          <button type="button" className="ui-button" disabled={removing} onClick={() => setConfirming(false)}>{t("settings.attachments.cancel")}</button>
          <button type="button" className="ui-button !bg-danger !text-danger-ink" disabled={removing} onClick={() => void remove()}>
            {removing ? t("settings.videoTools.removing") : t("settings.videoTools.confirmRemove")}
          </button>
        </>}
      </div>
    </SettingRow>
  );
}
