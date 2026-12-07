import { drawContoursPath, getContoursBBox } from "../lib/glyphGeometry";
import type { Locale } from "../i18n/useI18n";
import type { EditableGlyph } from "../types/project";
import { MIcon } from "./MIcon";

export type AnchorTestId = "i" | "ii" | "ii_tho" | "tho" | "u" | "uu" | "base_ko" | "base_po" | "base_do";

interface AnchorPreviewPanelProps {
  locale: Locale;
  glyph: EditableGlyph;
  baseChar: string;
  isCombining: boolean;
  activeAnchorName: string;
  onSelectAnchor: (name: string) => void;
  activeTest: AnchorTestId;
  onSelectTest: (id: AnchorTestId) => void;
  onChangeAnchorCoord: (name: string, axis: "x" | "y", val: number) => void;
  onAutoPlaceAnchors: () => void;
}

export function AnchorPreviewPanel({
  locale,
  glyph,
  baseChar,
  isCombining,
  activeAnchorName,
  onSelectAnchor,
  activeTest,
  onSelectTest,
  onChangeAnchorCoord,
  onAutoPlaceAnchors,
}: AnchorPreviewPanelProps) {
  const activeAnchor = glyph.anchors.find((a) => a.name === activeAnchorName) || null;

  const pinButtons: Array<{ name: string; label: string; color: string }> = [
    { name: "top", label: locale === "th" ? "สระบน (@top)" : "Upper (@top)", color: "var(--accent-blue)" },
    { name: "tone", label: locale === "th" ? "วรรณยุกต์ (@tone)" : "Tone (@tone)", color: "var(--accent-pink)" },
    { name: "bottom", label: locale === "th" ? "สระล่าง (@bottom)" : "Lower (@bottom)", color: "var(--accent-emerald)" },
  ];

  const consonantTests: Array<{ id: AnchorTestId; label: string; pin: string }> = [
    { id: "i", label: `${baseChar}ิ`, pin: "top" },
    { id: "ii", label: `${baseChar}ี`, pin: "top" },
    { id: "ii_tho", label: `${baseChar}ี้`, pin: "tone" },
    { id: "tho", label: `${baseChar}้`, pin: "tone" },
    { id: "u", label: `${baseChar}ุ`, pin: "bottom" },
    { id: "uu", label: `${baseChar}ู`, pin: "bottom" },
  ];

  const markTests: Array<{ id: AnchorTestId; label: string; pin?: string }> = [
    { id: "base_ko", label: `ก${baseChar}` },
    { id: "base_po", label: `ป${baseChar} (หางยาว)` },
    { id: "base_do", label: `ฎ${baseChar} (เชิงลึก)` },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      <div
        className="panel-subtle"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "8px",
          flexWrap: "wrap",
          fontSize: "12px",
          padding: "8px 12px",
        }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", color: "var(--ink-secondary)" }}>
          <MIcon name="pin_drop" size={16} style={{ color: "var(--accent-pink)" }} />
          <span>
            {locale === "th"
              ? "ลากหมุดบนแคนวาสให้สระ–วรรณยุกต์เกาะตรงตำแหน่ง ไม่ลอย/ไม่ชนหาง"
              : "Drag pins on canvas so upper/lower vowels & tones align cleanly."}
          </span>
        </span>
        <button type="button" className="btn btn-sm btn-tinted" onClick={onAutoPlaceAnchors}>
          <MIcon name="auto_awesome" size={15} />
          <span>{locale === "th" ? "จัดตำแหน่งอัตโนมัติ" : "Auto-place Pins"}</span>
        </button>
      </div>

      <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
        {pinButtons.map((b) => {
          const active = activeAnchorName === b.name;
          return (
            <button
              key={b.name}
              type="button"
              className="btn btn-sm"
              aria-pressed={active}
              onClick={() => onSelectAnchor(b.name)}
            >
              <MIcon name="location_on" size={14} filled={active} style={{ color: b.color }} />
              <span>{b.label}</span>
            </button>
          );
        })}

        {activeAnchor && (
          <div style={{ display: "flex", gap: "6px", alignItems: "center", marginInlineStart: "6px" }}>
            <div className="input-prefix-wrap" style={{ inlineSize: "88px" }}>
              <span className="input-prefix-tag">X</span>
              <input
                type="number"
                aria-label={`${activeAnchor.name} X`}
                className="input input-sm mono tnum"
                value={activeAnchor.x}
                onChange={(e) =>
                  onChangeAnchorCoord(activeAnchor.name, "x", Number(e.target.value) || 0)
                }
              />
            </div>
            <div className="input-prefix-wrap" style={{ inlineSize: "88px" }}>
              <span className="input-prefix-tag">Y</span>
              <input
                type="number"
                aria-label={`${activeAnchor.name} Y`}
                className="input input-sm mono tnum"
                value={activeAnchor.y}
                onChange={(e) =>
                  onChangeAnchorCoord(activeAnchor.name, "y", Number(e.target.value) || 0)
                }
              />
            </div>
          </div>
        )}

        <div
          style={{
            display: "flex",
            gap: "4px",
            alignItems: "center",
            marginInlineStart: "auto",
            flexWrap: "wrap",
          }}
        >
          <span style={{ fontSize: "11.5px", color: "var(--ink-secondary)" }}>
            {locale === "th" ? "ซ้อนดูผล:" : "Test:"}
          </span>
          {(isCombining ? markTests : consonantTests).map((t) => (
            <button
              key={t.id}
              type="button"
              className="btn btn-sm thai-text"
              aria-pressed={activeTest === t.id}
              onClick={() => {
                onSelectTest(t.id);
                if (!isCombining && t.pin) {
                  onSelectAnchor(t.pin);
                }
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Draws translucent sample Thai marks (or sample base consonant when editing a mark)
 * directly on top of the active glyph's anchor coordinates.
 * Priority: Project's own glyphs -> Active Ghost Font -> IBM Plex Sans Thai fallback.
 */
export function drawAnchorLivePreviewOverlay(
  ctx: CanvasRenderingContext2D,
  glyph: EditableGlyph,
  upem: number,
  fontScale: number,
  mapPt: (fx: number, fy: number) => [number, number],
  activeTest: AnchorTestId,
  baseChar: string,
  isCombining: boolean,
  anchorPreviewGlyphs?: Record<number, EditableGlyph>
) {
  const findPin = (name: string) => glyph.anchors.find((a) => a.name === name);
  const topPin = findPin("top") || { name: "top", x: Math.round(glyph.advance_width * 0.5), y: Math.round(upem * 0.58) };
  const tonePin = findPin("tone") || { name: "tone", x: topPin.x, y: Math.round(topPin.y + upem * 0.19) };
  const botPin = findPin("bottom") || { name: "bottom", x: Math.round(glyph.advance_width * 0.5), y: Math.round(-upem * 0.04) };

  const pxSize = Math.max(24, Math.round(upem * 0.92 * fontScale));
  ctx.save();
  ctx.font = `${pxSize}px "IBM Plex Sans Thai", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";

  const drawSampleGlyphAt = (
    cp: number,
    fallbackText: string,
    anchorX: number,
    anchorY: number,
    alignMode: "upper_mark" | "lower_mark" | "base_under_mark",
    fallbackDropRatio: number,
    color: string
  ) => {
    const sample = anchorPreviewGlyphs?.[cp];
    if (sample && sample.contours.length > 0) {
      const bbox = getContoursBBox(sample.contours, null);
      if (bbox) {
        const dx = anchorX - bbox.cx;
        const dy =
          alignMode === "upper_mark"
            ? anchorY - bbox.minY
            : alignMode === "lower_mark"
            ? anchorY - bbox.maxY
            : anchorY - upem * 0.03 - bbox.maxY;
        ctx.save();
        ctx.fillStyle = color;
        drawContoursPath(ctx, sample.contours, (fx, fy) => mapPt(fx + dx, fy + dy));
        ctx.fill("nonzero");
        ctx.restore();
        return;
      }
    }
    const [sx, sy] = mapPt(anchorX, anchorY - upem * fallbackDropRatio);
    ctx.fillStyle = color;
    ctx.fillText(fallbackText, sx, sy);
  };

  if (isCombining) {
    const sampleCp =
      activeTest === "base_po" ? 0x0e1b : activeTest === "base_do" ? 0x0e0e : 0x0e01;
    const sampleConsonant = String.fromCodePoint(sampleCp);
    const refPin =
      glyph.anchors.find((a) => a.name === "bottom") ||
      glyph.anchors.find((a) => a.name === "tone") ||
      glyph.anchors.find((a) => a.name === "top") ||
      topPin;
    drawSampleGlyphAt(
      sampleCp,
      sampleConsonant,
      refPin.x,
      refPin.y,
      "base_under_mark",
      0.54,
      "rgba(10, 114, 239, 0.34)"
    );
    ctx.restore();
    return;
  }

  if (activeTest === "i") {
    drawSampleGlyphAt(0x0e34, "\u0E34", topPin.x, topPin.y, "upper_mark", 0.55, "rgba(10, 114, 239, 0.58)");
  } else if (activeTest === "ii") {
    drawSampleGlyphAt(0x0e35, "\u0E35", topPin.x, topPin.y, "upper_mark", 0.55, "rgba(10, 114, 239, 0.58)");
  } else if (activeTest === "ii_tho") {
    drawSampleGlyphAt(0x0e35, "\u0E35", topPin.x, topPin.y, "upper_mark", 0.55, "rgba(10, 114, 239, 0.52)");
    drawSampleGlyphAt(0x0e49, "\u0E49", tonePin.x, tonePin.y, "upper_mark", 0.72, "rgba(222, 29, 141, 0.62)");
  } else if (activeTest === "tho") {
    drawSampleGlyphAt(0x0e49, "\u0E49", tonePin.x, tonePin.y, "upper_mark", 0.72, "rgba(222, 29, 141, 0.62)");
  } else if (activeTest === "u") {
    drawSampleGlyphAt(0x0e38, "\u0E38", botPin.x, botPin.y, "lower_mark", -0.05, "rgba(5, 150, 105, 0.58)");
  } else if (activeTest === "uu") {
    drawSampleGlyphAt(0x0e39, "\u0E39", botPin.x, botPin.y, "lower_mark", -0.05, "rgba(5, 150, 105, 0.58)");
  }
  void baseChar;
  ctx.restore();
}
