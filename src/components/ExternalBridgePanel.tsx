import type { Locale } from "../i18n/useI18n";
import type { BridgeFormat, BridgeWatchStatus } from "../types/project";
import { MIcon } from "./MIcon";

interface ExternalBridgePanelProps {
  locale: Locale;
  format: BridgeFormat;
  onChangeFormat: (f: BridgeFormat) => void;
  watchStatus: BridgeWatchStatus | null;
  onEditCurrentExternal: () => void;
  onSyncFolderExternal: () => void;
  onReloadNow: () => void;
  onStopWatch: () => void;
  onOpenWatchFolder: () => void;
  onOpenSettings: () => void;
}

export function ExternalBridgePanel({
  locale,
  format,
  onChangeFormat,
  watchStatus,
  onEditCurrentExternal,
  onSyncFolderExternal,
  onReloadNow,
  onStopWatch,
  onOpenWatchFolder,
  onOpenSettings,
}: ExternalBridgePanelProps) {
  const isWatching = Boolean(watchStatus?.active);

  return (
    <div className="panel-subtle" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <MIcon name="open_in_new" size={16} style={{ color: "var(--accent-blue)" }} />
          <strong style={{ fontSize: "12.5px" }}>
            {locale === "th" ? "เชื่อมโปรแกรมภายนอก (Bridge)" : "External Editor Bridge"}
          </strong>
        </span>
        <button
          type="button"
          className="btn btn-sm btn-icon"
          aria-label={locale === "th" ? "ตั้งค่าโปรแกรม (.exe)" : "Configure External Apps (.exe)"}
          title={locale === "th" ? "ตั้งค่าโปรแกรม (.exe)" : "Configure External Apps (.exe)"}
          onClick={onOpenSettings}
        >
          <MIcon name="settings" size={15} />
        </button>
      </div>

      <select
        aria-label={locale === "th" ? "รูปแบบไฟล์สะพาน" : "Bridge file format"}
        className="select select-sm"
        value={format}
        onChange={(e) => onChangeFormat(e.target.value as BridgeFormat)}
      >
        <option value="svg">
          {locale === "th" ? "SVG + เส้นไกด์ (Illustrator / Inkscape / Figma)" : "SVG + Guides (Ai / Inkscape / Figma)"}
        </option>
        <option value="png512">
          {locale === "th"
            ? "PNG 1024px + ไกด์และ Ghost (Photoshop / CSP / Krita)"
            : "PNG 1024px + Guides & Ghost (Ps / CSP / Krita)"}
        </option>
        <option value="png_pixel">
          {locale === "th" ? "PNG พิกเซล 1:1 (Aseprite / Ps Pixel)" : "Pixel PNG 1:1 (Aseprite / Ps)"}
        </option>
      </select>

      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <button type="button" className="btn btn-sm btn-tinted" onClick={onEditCurrentExternal}>
          <MIcon name="open_in_new" size={15} />
          <span>
            {locale === "th"
              ? "แก้ช่องนี้ในโปรแกรมภายนอก (Ctrl+S ซิงก์)"
              : "Edit Slot in External App (Live Sync)"}
          </span>
        </button>

        <button type="button" className="btn btn-sm" onClick={onSyncFolderExternal}>
          <MIcon name="folder_managed" size={15} />
          <span>
            {locale === "th" ? "ซิงก์ทั้งโฟลเดอร์ (หลายตัวพร้อมกัน)" : "Sync Entire Folder (Live)"}
          </span>
        </button>
      </div>

      {isWatching && watchStatus && (
        <div className="alert-banner" data-tone="ok" style={{ padding: "8px 10px", gap: "6px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
            <span className="status-pill" data-tone="ok">
              <MIcon name="sync" size={13} />
              <span>
                {watchStatus.kind === "folder"
                  ? locale === "th"
                    ? "กำลังเฝ้าซิงก์โฟลเดอร์"
                    : "Watching Folder"
                  : locale === "th"
                  ? "กำลังเฝ้าซิงก์ (Ctrl+S ดึงกลับ)"
                  : "Live Watching"}
              </span>
            </span>
            <button
              type="button"
              className="btn btn-sm btn-icon btn-ghost-danger"
              aria-label={locale === "th" ? "หยุดซิงก์" : "Stop watching"}
              title={locale === "th" ? "หยุดซิงก์" : "Stop watching"}
              onClick={onStopWatch}
            >
              <MIcon name="stop_circle" size={15} />
            </button>
          </div>
          <div
            className="mono"
            style={{
              fontSize: "10.5px",
              color: "var(--ink-secondary)",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={watchStatus.path}
          >
            {watchStatus.path}
          </div>
          <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
            <button type="button" className="btn btn-sm" style={{ flex: 1 }} onClick={onReloadNow}>
              <MIcon name="sync" size={14} />
              <span>{locale === "th" ? "ดึงกลับทันที" : "Reload Now"}</span>
            </button>
            <button
              type="button"
              className="btn btn-sm btn-icon"
              aria-label={locale === "th" ? "เปิดโฟลเดอร์" : "Open folder"}
              title={locale === "th" ? "เปิดโฟลเดอร์" : "Open folder"}
              onClick={onOpenWatchFolder}
            >
              <MIcon name="folder_open" size={15} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
