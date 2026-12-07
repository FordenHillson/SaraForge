import type React from "react";
import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/tauriApi";
import type { Dict, Locale } from "../i18n/useI18n";
import type { CoverageReport, SaraForgeProject } from "../types/project";
import { MIcon } from "../components/MIcon";
import { PreviewPane } from "../components/PreviewPane";

interface Step4GamePreviewProps {
  project: SaraForgeProject;
  dict: Dict;
  locale: Locale;
  coverage: CoverageReport | null;
  onGoStep: (step: number) => void;
}

const TORTURE_PRESETS = [
  {
    label: "สระลอย-ซ้อน-จม",
    text: "ปี้ ฝื๋อ ฟุ้ง ญี่ปุ่น ฎีกา ฐาน กตัญญู น้ำปั่น ต่ำต้อย ป้ำเป๋อ",
  },
  {
    label: "RPG Dialogue + HUD",
    text: "[Quest] กู้คืนศิลาศักดิ์สิทธิ์ (Lv.45)\nHP 1,280 / 1,500 · กด [E] เพื่อสนทนา",
  },
  {
    label: "TH + EN Mixed",
    text: "Press [Space] กระโดด • Critical Hit +999!\nSave slot 01: ป่าต้องห้าม (Forbidden Forest)",
  },
];

export function Step4GamePreview({
  project,
  dict,
  locale,
  coverage,
  onGoStep,
}: Step4GamePreviewProps) {
  const [text, setText] = useState(TORTURE_PRESETS[0].text);
  const [userEdited, setUserEdited] = useState(false);
  const [fontSize, setFontSize] = useState(32);
  const [backdrop, setBackdrop] = useState<"dark" | "light" | "checker">("dark");
  const [showGuides, setShowGuides] = useState(true);
  const [puaString, setPuaString] = useState("");
  const [screenshotUrl, setScreenshotUrl] = useState<string | null>(null);
  const [overlayPreviewUrl, setOverlayPreviewUrl] = useState<string | null>(null);

  const projectGlyphSample = useMemo(() => {
    if (!coverage) return "";
    const chars = coverage.slots.filter(
      (s) =>
        s.status !== "empty" &&
        s.status !== "pua_auto" &&
        s.codepoint !== 0x0020 &&
        s.codepoint !== 0x200b &&
        s.codepoint !== 0x200c &&
        s.codepoint !== 0xfeff &&
        !s.is_combining
    );
    if (chars.length === 0) return "";
    if (chars.length === 1) {
      const ch = chars[0].display_char;
      return `${ch}  ${ch}${ch}${ch}`;
    }
    const list = chars.slice(0, 20).map((s) => s.display_char);
    return `${list.join(" ")}  ${list.slice(0, 3).join("")}`;
  }, [coverage]);

  const readyCount = useMemo(() => {
    if (!coverage) return 0;
    return coverage.slots.filter(
      (s) =>
        s.status !== "empty" &&
        s.status !== "pua_auto" &&
        s.codepoint !== 0x0020 &&
        s.codepoint !== 0x200b &&
        s.codepoint !== 0x200c &&
        s.codepoint !== 0xfeff
    ).length;
  }, [coverage]);

  useEffect(() => {
    if (!userEdited && readyCount > 0 && readyCount < 15 && projectGlyphSample) {
      setText(projectGlyphSample);
    }
  }, [userEdited, readyCount, projectGlyphSample]);

  useEffect(() => {
    let cancelled = false;
    api
      .convertThaiPua(project, text)
      .then((res) => {
        if (!cancelled) setPuaString(res);
      })
      .catch(() => {});

    api
      .renderPreview(project, text, fontSize, "open_type_shaped", [255, 255, 255, 255])
      .then((r) => {
        if (!cancelled) setOverlayPreviewUrl(`data:image/png;base64,${r.image_base64}`);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [project, text, fontSize]);

  const handleScreenshotUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (screenshotUrl) URL.revokeObjectURL(screenshotUrl);
    const url = URL.createObjectURL(file);
    setScreenshotUrl(url);
  };

  return (
    <div className="workspace-container">
      {/* Controls & Torture Presets */}
      <div className="panel" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
            {projectGlyphSample && (
              <button
                type="button"
                className="btn btn-sm"
                aria-pressed={text === projectGlyphSample}
                onClick={() => {
                  setUserEdited(true);
                  setText(projectGlyphSample);
                }}
              >
                {locale === "th" ? "ตัวอักษรในโปรเจกต์นี้" : "Project Glyphs"}
              </button>
            )}
            {TORTURE_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className="btn btn-sm"
                aria-pressed={text === p.text}
                onClick={() => {
                  setUserEdited(true);
                  setText(p.text);
                }}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="toolbar-inline">
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <label className="field-label" htmlFor="prev-size">
                Size
              </label>
              <input
                id="prev-size"
                type="number"
                className="input input-sm tnum"
                style={{ inlineSize: "68px" }}
                min={12}
                max={96}
                value={fontSize}
                onChange={(e) => setFontSize(Number(e.target.value) || 32)}
              />
            </div>

            <label className="check-row">
              <input
                type="checkbox"
                checked={showGuides}
                onChange={(e) => setShowGuides(e.target.checked)}
              />
              <span>{locale === "th" ? "เส้น Safe Zone" : "Safe-Zone Guides"}</span>
            </label>

            <select
              aria-label="Preview backdrop"
              className="select select-sm"
              style={{ width: "auto" }}
              value={backdrop}
              onChange={(e) => setBackdrop(e.target.value as "dark" | "light" | "checker")}
            >
              <option value="dark">{dict.labels.backdropDark}</option>
              <option value="light">{dict.labels.backdropLight}</option>
              <option value="checker">{dict.labels.backdropChecker}</option>
            </select>

            <button type="button" className="btn btn-blue btn-sm" onClick={() => onGoStep(4)}>
              <span>{locale === "th" ? "ถัดไป: ส่งออกไฟล์" : "Next: Export"}</span>
              <MIcon name="arrow_forward" size={15} />
            </button>
          </div>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="preview-text-input">
            {locale === "th" ? "ข้อความทดสอบในเกม (รองรับพิมพ์ไทย / วางข้อความ)" : "Game Text Sandbox"}
          </label>
          <textarea
            id="preview-text-input"
            className="textarea thai-text"
            value={text}
            onChange={(e) => {
              setUserEdited(true);
              setText(e.target.value);
            }}
          />
        </div>
      </div>

      {/* 3-Way Shaping Comparison */}
      <div className="panel" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
          <MIcon name="compare" size={18} style={{ color: "var(--accent-blue)" }} />
          <strong style={{ fontSize: "13.5px" }}>{dict.labels.compare3Way}</strong>
        </span>
        <div className="grid-3">
          <PreviewPane
            project={project}
            text={text}
            fontSize={fontSize}
            mode="open_type_shaped"
            backdrop={backdrop}
            showGuides={showGuides}
            locale={locale}
            title={dict.labels.modeShaped}
            accentTone="info"
            iconName="auto_awesome"
          />
          <PreviewPane
            project={project}
            text={text}
            fontSize={fontSize}
            mode="raw_unshaped"
            backdrop={backdrop}
            showGuides={showGuides}
            locale={locale}
            title={dict.labels.modeRaw}
            accentTone="danger"
            iconName="report_problem"
          />
          <PreviewPane
            project={project}
            text={text}
            fontSize={fontSize}
            mode="pua_shifted"
            backdrop={backdrop}
            showGuides={showGuides}
            locale={locale}
            title={dict.labels.modePua}
            accentTone="pink"
            iconName="extension"
          />
        </div>

        <div className="panel-subtle" style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
          <span className="field-label">
            {locale === "th" ? "รหัส PUA ที่แปลงแล้ว (สำหรับเกมไม่รองรับ OpenType)" : "Converted PUA Output"}
          </span>
          <code className="mono" style={{ fontSize: "12px", wordBreak: "break-all" }}>
            {Array.from(puaString)
              .map((c) => {
                const cp = c.codePointAt(0) || 0;
                return cp >= 0xe000 ? `\\u${cp.toString(16).toUpperCase()}` : c;
              })
              .join("")}
          </code>
        </div>
      </div>

      {/* Game Screenshot Backdrop Overlay */}
      <div className="panel" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
            <MIcon name="sports_esports" size={18} style={{ color: "var(--accent-emerald)" }} />
            <strong style={{ fontSize: "13.5px" }}>{dict.labels.backdropGame}</strong>
          </span>
          <label className="btn btn-sm btn-tinted" style={{ cursor: "pointer" }}>
            <MIcon name="add_photo_alternate" size={16} />
            <span>{locale === "th" ? "อัปโหลดสกรีนช็อตเกม…" : "Upload Screenshot…"}</span>
            <input
              type="file"
              accept="image/*"
              style={{ display: "none" }}
              onChange={handleScreenshotUpload}
            />
          </label>
        </div>

        <div
          style={{
            position: "relative",
            minBlockSize: "220px",
            borderRadius: "var(--radius-sm)",
            overflow: "hidden",
            boxShadow: "var(--shadow-border)",
            background: "linear-gradient(180deg, #18181b 0%, #09090b 100%)",
            display: "flex",
            flexDirection: "column",
            justifyContent: screenshotUrl ? "flex-end" : "space-between",
            alignItems: "center",
            padding: "16px",
          }}
        >
          {screenshotUrl ? (
            <img
              src={screenshotUrl}
              alt="Uploaded game screenshot"
              style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }}
            />
          ) : (
            <div style={{ display: "flex", alignItems: "center", gap: "8px", color: "#a1a1aa", fontSize: "12px", paddingTop: "12px" }}>
              <MIcon name="wallpaper" size={18} />
              <span>
                {locale === "th"
                  ? "อัปโหลดภาพฉากเกม (16:9) เพื่อลองเทียบซับไตเติลหรือ HUD จริงด้านล่าง"
                  : "Upload a game screenshot above to preview dialogue / HUD text in context"}
              </span>
            </div>
          )}
          <div
            style={{
              position: "relative",
              padding: "12px 18px",
              borderRadius: "var(--radius-sm)",
              background: "rgba(10, 10, 12, 0.84)",
              boxShadow: "0 0 0 1px rgba(255,255,255,0.16)",
              maxInlineSize: "90%",
              overflowX: "auto",
            }}
          >
            {overlayPreviewUrl && (
              <img
                src={overlayPreviewUrl}
                alt="Simulated game dialogue overlay"
                style={{ display: "block", maxInlineSize: "100%", blockSize: "auto" }}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
