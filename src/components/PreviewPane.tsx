import { useEffect, useState } from "react";
import { api } from "../lib/tauriApi";
import type { PreviewRenderMode, PreviewRenderResult, SaraForgeProject } from "../types/project";
import type { Locale } from "../i18n/useI18n";

interface PreviewPaneProps {
  project: SaraForgeProject;
  text: string;
  fontSize: number;
  mode: PreviewRenderMode;
  backdrop: "dark" | "light" | "checker";
  showGuides: boolean;
  locale: Locale;
  title?: string;
}

export function PreviewPane({
  project,
  text,
  fontSize,
  mode,
  backdrop,
  showGuides,
  locale,
  title,
}: PreviewPaneProps) {
  const [res, setRes] = useState<PreviewRenderResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const textColor: [number, number, number, number] =
    backdrop === "light" ? [23, 23, 23, 255] : [245, 245, 245, 255];

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .renderPreview(project, text || "ปี้ ฝื๋อ ฟุ้ง ญี่ปุ่น ฎีกา น้ำปั่น", fontSize, mode, textColor)
        .then((r) => {
          if (!cancelled) {
            setRes(r);
            setError(null);
          }
        })
        .catch((e) => {
          if (!cancelled) setError(String(e));
        });
    }, 80);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [project, text, fontSize, mode, backdrop]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      {title && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span className="field-label">{title}</span>
          {res && (
            <span className="status-pill" data-tone={res.is_clipped ? "warn" : "ok"}>
              {res.is_clipped
                ? locale === "th"
                  ? "สระเกินกรอบ"
                  : "Clipped"
                : locale === "th"
                ? "อยู่ในกรอบ"
                : "Safe"}
            </span>
          )}
        </div>
      )}

      <div className="preview-stage" data-backdrop={backdrop}>
        {error && (
          <p style={{ color: "var(--accent-red)", fontSize: "12px" }}>{error}</p>
        )}
        {res && (
          <div style={{ position: "relative", display: "inline-block" }}>
            <img
              src={`data:image/png;base64,${res.image_base64}`}
              width={res.width}
              height={res.height}
              alt={title || "Font render preview"}
              style={{ display: "block", imageRendering: project.creation_mode === "pixel" ? "pixelated" : "auto" }}
            />
            {showGuides && (
              <svg
                width={res.width}
                height={res.height}
                viewBox={`0 0 ${res.width} ${res.height}`}
                aria-hidden="true"
                style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
              >
                <line
                  x1={0}
                  y1={res.ascender_y}
                  x2={res.width}
                  y2={res.ascender_y}
                  stroke="#de1d8d"
                  strokeDasharray="4 3"
                  strokeWidth={1}
                />
                <line
                  x1={0}
                  y1={res.baseline_y}
                  x2={res.width}
                  y2={res.baseline_y}
                  stroke="#0a72ef"
                  strokeWidth={1}
                />
                <line
                  x1={0}
                  y1={res.descender_y}
                  x2={res.width}
                  y2={res.descender_y}
                  stroke="#de1d8d"
                  strokeDasharray="4 3"
                  strokeWidth={1}
                />
              </svg>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
