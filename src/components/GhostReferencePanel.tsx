import type { Dict, Locale } from "../i18n/useI18n";
import { MIcon } from "./MIcon";

export interface GhostTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
}

interface GhostReferencePanelProps {
  locale: Locale;
  dict: Dict;
  showGhost: boolean;
  onToggleGhost: (v: boolean) => void;
  ghostOpacity: number;
  onChangeOpacity: (v: number) => void;
  ghostLabel: string | null;
  hasCustomGhost: boolean;
  hasGhostImage: boolean;
  transform: GhostTransform;
  onChangeTransform: (t: GhostTransform) => void;
  onPickFontFile: () => void;
  onPickSystemFont: () => void;
  onPickGhostImage: () => void;
  onResetGhost: () => void;
}

export function GhostReferencePanel({
  locale,
  dict,
  showGhost,
  onToggleGhost,
  ghostOpacity,
  onChangeOpacity,
  ghostLabel,
  hasCustomGhost,
  hasGhostImage,
  transform,
  onChangeTransform,
  onPickFontFile,
  onPickSystemFont,
  onPickGhostImage,
  onResetGhost,
}: GhostReferencePanelProps) {
  return (
    <div className="panel-subtle" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
        <label className="check-row" style={{ fontWeight: 600, fontSize: "12.5px" }}>
          <input
            type="checkbox"
            checked={showGhost}
            onChange={(e) => onToggleGhost(e.target.checked)}
          />
          <MIcon name="visibility" size={15} style={{ color: "var(--accent-blue)" }} />
          <span>{dict.labels.ghostRef}</span>
        </label>
        {(hasCustomGhost || hasGhostImage) && (
          <button
            type="button"
            className="btn btn-sm btn-icon btn-ghost-danger"
            aria-label={locale === "th" ? "รีเซ็ตไกด์กลับค่าเริ่มต้น" : "Reset ghost guide"}
            title={locale === "th" ? "รีเซ็ตไกด์กลับค่าเริ่มต้น" : "Reset ghost guide"}
            onClick={onResetGhost}
          >
            <MIcon name="restart_alt" size={15} />
          </button>
        )}
      </div>

      {ghostLabel && (
        <div
          className="status-pill mono"
          style={{
            justifyContent: "flex-start",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            fontSize: "11px",
          }}
          title={ghostLabel}
        >
          <MIcon name="font_download" size={13} />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{ghostLabel}</span>
        </div>
      )}

      {showGhost && (
        <div className="range-row">
          <div className="range-head">
            <label htmlFor="ghost-op">{locale === "th" ? "ความจางไกด์" : "Opacity"}</label>
            <span className="range-val tnum">{Math.round(ghostOpacity * 100)}%</span>
          </div>
          <input
            id="ghost-op"
            type="range"
            min={0.05}
            max={0.6}
            step={0.05}
            value={ghostOpacity}
            onChange={(e) => onChangeOpacity(Number(e.target.value))}
          />
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "5px" }}>
        <button type="button" className="btn btn-sm" onClick={onPickFontFile} title={locale === "th" ? "เลือกไฟล์ฟอนต์ (.ttf/.otf/.ttc)" : "Browse Font File"}>
          <MIcon name="upload_file" size={14} />
          <span>{locale === "th" ? "ไฟล์ฟอนต์…" : "Font File…"}</span>
        </button>
        <button type="button" className="btn btn-sm" onClick={onPickSystemFont} title={locale === "th" ? "เลือกจากฟอนต์ใน Windows" : "Pick Windows Font"}>
          <MIcon name="font_download" size={14} />
          <span>{locale === "th" ? "ฟอนต์เครื่อง" : "Win Font"}</span>
        </button>
      </div>
      <button type="button" className="btn btn-sm" onClick={onPickGhostImage}>
        <MIcon name="add_photo_alternate" size={15} />
        <span>{locale === "th" ? "วางรูปภาพไกด์ช่องนี้…" : "Overlay Reference Image…"}</span>
      </button>

      {showGhost && (
        <details className="sf-section" style={{ marginTop: "2px" }}>
          <summary style={{ padding: "6px 10px", fontSize: "11.5px" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
              <MIcon name="tune" size={14} />
              <span>{locale === "th" ? "ปรับขนาด / ตำแหน่งไกด์" : "Ghost Scale / Position"}</span>
            </span>
          </summary>
          <div className="sf-section-body" style={{ padding: "8px 10px", gap: "6px" }}>
            <div className="range-row">
              <div className="range-head">
                <label htmlFor="gh-sc">{locale === "th" ? "ขนาดไกด์" : "Scale"}</label>
                <span className="range-val tnum">{Math.round(transform.scale * 100)}%</span>
              </div>
              <input
                id="gh-sc"
                type="range"
                min={0.4}
                max={2.0}
                step={0.05}
                value={transform.scale}
                onChange={(e) =>
                  onChangeTransform({ ...transform, scale: Number(e.target.value) })
                }
              />
            </div>
            <div className="range-row">
              <div className="range-head">
                <label htmlFor="gh-ox">{locale === "th" ? "เลื่อนซ้าย–ขวา" : "Offset X"}</label>
                <span className="range-val tnum">{transform.offsetX}u</span>
              </div>
              <input
                id="gh-ox"
                type="range"
                min={-400}
                max={400}
                step={10}
                value={transform.offsetX}
                onChange={(e) =>
                  onChangeTransform({ ...transform, offsetX: Number(e.target.value) })
                }
              />
            </div>
            <div className="range-row">
              <div className="range-head">
                <label htmlFor="gh-oy">{locale === "th" ? "เลื่อนขึ้น–ลง" : "Offset Y"}</label>
                <span className="range-val tnum">{transform.offsetY}u</span>
              </div>
              <input
                id="gh-oy"
                type="range"
                min={-400}
                max={400}
                step={10}
                value={transform.offsetY}
                onChange={(e) =>
                  onChangeTransform({ ...transform, offsetY: Number(e.target.value) })
                }
              />
            </div>
          </div>
        </details>
      )}
    </div>
  );
}
