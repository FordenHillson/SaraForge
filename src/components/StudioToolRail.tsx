import { Fragment } from "react";
import type { Dict, Locale } from "../i18n/useI18n";
import { MIcon } from "./MIcon";

export type DrawSubMode = "pixel" | "vector";
export type PixelTool = "move" | "brush" | "eraser" | "line" | "shape" | "fill" | "hand";
export type VectorTool = "select" | "node" | "blob" | "pen" | "shape" | "eraser" | "hand";
export type ShapeKind = "rect" | "ellipse";

interface StudioToolRailProps {
  locale: Locale;
  dict: Dict;
  drawSubMode: DrawSubMode;
  onChangeSubMode: (mode: DrawSubMode) => void;
  pixelTool: PixelTool;
  onSelectPixelTool: (t: PixelTool) => void;
  vectorTool: VectorTool;
  onSelectVectorTool: (t: VectorTool) => void;
  pixelBrushSize: number;
  onChangePixelBrushSize: (n: number) => void;
  vectorBrushRadius: number;
  onChangeVectorBrushRadius: (n: number) => void;
  shapeKind: ShapeKind;
  onChangeShapeKind: (s: ShapeKind) => void;
  shapeFilled: boolean;
  onChangeShapeFilled: (v: boolean) => void;
  snapGrid: boolean;
  onChangeSnapGrid: (v: boolean) => void;
  gridValue: string;
  onChangeGridSize: (v: string) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onMirrorPixel: () => void;
  onClearGlyph: () => void;
}

export function StudioOptionsBar(props: StudioToolRailProps) {
  const {
    locale,
    dict,
    drawSubMode,
    onChangeSubMode,
    pixelTool,
    vectorTool,
    pixelBrushSize,
    onChangePixelBrushSize,
    vectorBrushRadius,
    onChangeVectorBrushRadius,
    shapeKind,
    onChangeShapeKind,
    shapeFilled,
    onChangeShapeFilled,
    snapGrid,
    onChangeSnapGrid,
    gridValue,
    onChangeGridSize,
    canUndo,
    canRedo,
    onUndo,
    onRedo,
    onMirrorPixel,
    onClearGlyph,
  } = props;

  const showPixelBrush =
    drawSubMode === "pixel" && (pixelTool === "brush" || pixelTool === "eraser" || pixelTool === "line");
  const showVectorBrush =
    drawSubMode === "vector" && (vectorTool === "blob" || vectorTool === "eraser");
  const showShapeOpts =
    (drawSubMode === "pixel" && pixelTool === "shape") ||
    (drawSubMode === "vector" && vectorTool === "shape");

  return (
    <div className="canvas-options-bar" role="toolbar" aria-label="Drawing options">
      <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn btn-sm"
          aria-pressed={drawSubMode === "pixel"}
          onClick={() => onChangeSubMode("pixel")}
        >
          <MIcon name="grid_on" size={14} filled={drawSubMode === "pixel"} />
          <span>{dict.labels.modePixel}</span>
        </button>
        <button
          type="button"
          className="btn btn-sm"
          aria-pressed={drawSubMode === "vector"}
          onClick={() => onChangeSubMode("vector")}
        >
          <MIcon name="polyline" size={14} filled={drawSubMode === "vector"} />
          <span>{dict.labels.modeVector}</span>
        </button>

        {showPixelBrush && (
          <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
            <span style={{ color: "var(--ink-secondary)" }}>
              {locale === "th" ? "หัวแปรง:" : "Size:"}
            </span>
            {[1, 2, 3, 4].map((sz) => (
              <button
                key={sz}
                type="button"
                className="btn btn-sm tnum"
                aria-pressed={pixelBrushSize === sz}
                style={{ paddingInline: "7px" }}
                onClick={() => onChangePixelBrushSize(sz)}
              >
                {sz}px
              </button>
            ))}
          </div>
        )}

        {showVectorBrush && (
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <label htmlFor="vec-brush-rad" style={{ color: "var(--ink-secondary)" }}>
              {locale === "th" ? "ขนาดแปรง:" : "Brush:"}
            </label>
            <input
              id="vec-brush-rad"
              type="range"
              min={15}
              max={120}
              step={5}
              value={vectorBrushRadius}
              onChange={(e) => onChangeVectorBrushRadius(Number(e.target.value))}
              style={{ inlineSize: "84px" }}
            />
            <span className="mono tnum" style={{ fontSize: "11px" }}>
              {vectorBrushRadius}u
            </span>
          </div>
        )}

        {showShapeOpts && (
          <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
            <button
              type="button"
              className="btn btn-sm"
              aria-pressed={shapeKind === "rect"}
              onClick={() => onChangeShapeKind("rect")}
            >
              <MIcon name="crop_square" size={14} />
              <span>{locale === "th" ? "สี่เหลี่ยม" : "Rect"}</span>
            </button>
            <button
              type="button"
              className="btn btn-sm"
              aria-pressed={shapeKind === "ellipse"}
              onClick={() => onChangeShapeKind("ellipse")}
            >
              <MIcon name="circle" size={14} />
              <span>{locale === "th" ? "วงกลม/รี" : "Ellipse"}</span>
            </button>
            {drawSubMode === "pixel" && (
              <label className="check-row" style={{ fontSize: "11.5px" }}>
                <input
                  type="checkbox"
                  checked={shapeFilled}
                  onChange={(e) => onChangeShapeFilled(e.target.checked)}
                />
                <span>{locale === "th" ? "ทึบ" : "Fill"}</span>
              </label>
            )}
          </div>
        )}

        {drawSubMode === "pixel" && (
          <>
            <select
              aria-label="Pixel grid size"
              className="select select-sm tnum"
              style={{ width: "auto", minBlockSize: "28px" }}
              value={gridValue}
              onChange={(e) => onChangeGridSize(e.target.value)}
            >
              <option value="8x12">8×12</option>
              <option value="12x16">12×16</option>
              <option value="16x24">16×24</option>
              <option value="24x24">24×24</option>
              <option value="32x32">32×32</option>
            </select>
            <button
              type="button"
              className="btn btn-sm btn-icon"
              aria-label={locale === "th" ? "กลับภาพซ้าย-ขวา" : "Mirror horizontally"}
              title={locale === "th" ? "กลับภาพซ้าย-ขวา" : "Mirror horizontally"}
              onClick={onMirrorPixel}
            >
              <MIcon name="flip" size={16} />
            </button>
          </>
        )}

        {drawSubMode === "vector" && (
          <button
            type="button"
            className="btn btn-sm"
            aria-pressed={snapGrid}
            title={locale === "th" ? "ดูดจุดเข้ากริด (Snap)" : "Snap coordinates to grid"}
            onClick={() => onChangeSnapGrid(!snapGrid)}
          >
            <MIcon name="grid_4x4" size={14} filled={snapGrid} />
            <span>Snap</span>
          </button>
        )}
      </div>

      <div style={{ display: "flex", gap: "4px", alignItems: "center" }}>
        <button
          type="button"
          className="btn btn-sm btn-icon"
          disabled={!canUndo}
          aria-label={locale === "th" ? "ย้อนกลับ (Ctrl+Z)" : "Undo (Ctrl+Z)"}
          title={locale === "th" ? "ย้อนกลับ (Ctrl+Z)" : "Undo (Ctrl+Z)"}
          onClick={onUndo}
        >
          <MIcon name="undo" size={16} />
        </button>
        <button
          type="button"
          className="btn btn-sm btn-icon"
          disabled={!canRedo}
          aria-label={locale === "th" ? "ทำซ้ำ (Ctrl+Shift+Z)" : "Redo (Ctrl+Shift+Z)"}
          title={locale === "th" ? "ทำซ้ำ (Ctrl+Shift+Z)" : "Redo (Ctrl+Shift+Z)"}
          onClick={onRedo}
        >
          <MIcon name="redo" size={16} />
        </button>
        <button
          type="button"
          className="btn btn-sm btn-icon btn-ghost-danger"
          aria-label={locale === "th" ? "ล้างช่องนี้" : "Clear slot"}
          title={locale === "th" ? "ล้างช่องนี้" : "Clear slot"}
          onClick={onClearGlyph}
        >
          <MIcon name="delete_sweep" size={16} />
        </button>
      </div>
    </div>
  );
}

interface CanvasZoomHudProps {
  locale: Locale;
  zoomPct: number;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onZoomFit: () => void;
}

export function CanvasZoomHud({
  locale,
  zoomPct,
  onZoomOut,
  onZoomIn,
  onZoomFit,
}: CanvasZoomHudProps) {
  return (
    <div className="canvas-zoom-hud" role="group" aria-label={locale === "th" ? "ปรับระดับการซูม" : "Canvas zoom"}>
      <button
        type="button"
        className="btn btn-sm btn-icon"
        style={{ boxShadow: "none", minBlockSize: "26px", minInlineSize: "26px", paddingInline: "4px" }}
        aria-label={locale === "th" ? "ซูมออก" : "Zoom Out"}
        title={locale === "th" ? "ซูมออก (-)" : "Zoom Out"}
        onClick={onZoomOut}
      >
        <MIcon name="zoom_out" size={16} />
      </button>
      <button
        type="button"
        className="btn btn-sm tnum"
        style={{
          boxShadow: "none",
          minBlockSize: "26px",
          minInlineSize: "48px",
          paddingInline: "6px",
          justifyContent: "center",
        }}
        title={locale === "th" ? "คลิกเพื่อพอดีจอ (Ctrl+0)" : "Reset to Fit (Ctrl+0)"}
        onClick={onZoomFit}
      >
        {zoomPct}%
      </button>
      <button
        type="button"
        className="btn btn-sm btn-icon"
        style={{ boxShadow: "none", minBlockSize: "26px", minInlineSize: "26px", paddingInline: "4px" }}
        aria-label={locale === "th" ? "ซูมเข้า" : "Zoom In"}
        title={locale === "th" ? "ซูมเข้า (+)" : "Zoom In"}
        onClick={onZoomIn}
      >
        <MIcon name="zoom_in" size={16} />
      </button>
      <button
        type="button"
        className="btn btn-sm btn-icon"
        style={{ boxShadow: "none", minBlockSize: "26px", minInlineSize: "26px", paddingInline: "4px" }}
        aria-label={locale === "th" ? "พอดีหน้าจอ (Ctrl+0)" : "Fit to screen (Ctrl+0)"}
        title={locale === "th" ? "พอดีหน้าจอ (Ctrl+0)" : "Fit to screen (Ctrl+0)"}
        onClick={onZoomFit}
      >
        <MIcon name="fit_screen" size={15} />
      </button>
    </div>
  );
}

interface VerticalToolItem<T extends string> {
  id: T;
  keyHint: string;
  label: string;
  icon: string;
  group: number;
}

export function StudioVerticalToolRail({
  locale,
  drawSubMode,
  pixelTool,
  onSelectPixelTool,
  vectorTool,
  onSelectVectorTool,
}: Pick<
  StudioToolRailProps,
  | "locale"
  | "drawSubMode"
  | "pixelTool"
  | "onSelectPixelTool"
  | "vectorTool"
  | "onSelectVectorTool"
>) {
  if (drawSubMode === "pixel") {
    const items: Array<VerticalToolItem<PixelTool>> = [
      {
        id: "move",
        keyHint: "V",
        label: locale === "th" ? "ย้ายตำแหน่ง (V) — หรือกดลูกศร" : "Move (V)",
        icon: "open_with",
        group: 0,
      },
      {
        id: "brush",
        keyHint: "B",
        label: locale === "th" ? "แปรงวาด (B) — กด [/] ปรับขนาด" : "Brush (B)",
        icon: "brush",
        group: 1,
      },
      {
        id: "line",
        keyHint: "L",
        label: locale === "th" ? "เส้นตรง (L) — กด Shift ล็อกมุม" : "Line (L)",
        icon: "horizontal_rule",
        group: 1,
      },
      {
        id: "shape",
        keyHint: "U",
        label: locale === "th" ? "สี่เหลี่ยม/วงกลม (U) — Shift คงสัดส่วน" : "Shape (U)",
        icon: "shapes",
        group: 1,
      },
      {
        id: "fill",
        keyHint: "G",
        label: locale === "th" ? "ถังเทสี (G)" : "Paint Bucket (G)",
        icon: "format_color_fill",
        group: 1,
      },
      {
        id: "eraser",
        keyHint: "E",
        label: locale === "th" ? "ยางลบ (E) หรือคลิกขวา" : "Eraser (E)",
        icon: "ink_eraser",
        group: 2,
      },
      {
        id: "hand",
        keyHint: "H",
        label: locale === "th" ? "เลื่อนแคนวาส (H) หรือกด Space ค้างลาก" : "Hand Pan (H)",
        icon: "pan_tool",
        group: 3,
      },
    ];

    return (
      <div className="tool-rail" role="toolbar" aria-orientation="vertical" aria-label="Pixel drawing tools">
        {items.map((it, idx) => {
          const active = pixelTool === it.id;
          const prevGroup = idx > 0 ? items[idx - 1].group : it.group;
          return (
            <Fragment key={it.id}>
              {idx > 0 && prevGroup !== it.group && (
                <span className="tool-rail-sep" role="separator" aria-orientation="horizontal" />
              )}
              <button
                type="button"
                className="tool-rail-btn"
                aria-pressed={active}
                aria-label={it.label}
                title={it.label}
                onClick={() => onSelectPixelTool(it.id)}
              >
                <MIcon name={it.icon} size={18} filled={active} />
                <span className="tool-rail-key">{it.keyHint}</span>
              </button>
            </Fragment>
          );
        })}
      </div>
    );
  }

  const vecItems: Array<VerticalToolItem<VectorTool>> = [
    {
      id: "select",
      keyHint: "V",
      label: locale === "th" ? "เลือก/ย้าย/ย่อขยาย/หมุน (V) — เหมือน Illustrator" : "Select & Transform (V)",
      icon: "arrow_selector_tool",
      group: 0,
    },
    {
      id: "node",
      keyHint: "A",
      label: locale === "th" ? "แก้จุด (A) — ดับเบิลคลิกสลับจุดมุม/โค้ง, Delete ลบจุด" : "Direct Select Nodes (A)",
      icon: "adjust",
      group: 0,
    },
    {
      id: "blob",
      keyHint: "B",
      label: locale === "th" ? "แปรงวาดอิสระ Blob Brush (B) — กด [/] ปรับขนาด" : "Blob Brush Freehand (B)",
      icon: "brush",
      group: 1,
    },
    {
      id: "pen",
      keyHint: "P",
      label: locale === "th" ? "ปากกา (P) — คลิกวางจุดมุม, คลิกลากดึงโค้ง, คลิกจุดแรกเพื่อปิด" : "Pen Tool (P)",
      icon: "draw",
      group: 1,
    },
    {
      id: "shape",
      keyHint: "U",
      label: locale === "th" ? "สี่เหลี่ยม/วงกลม (U) — Shift คงสัดส่วน" : "Shapes (U)",
      icon: "shapes",
      group: 1,
    },
    {
      id: "eraser",
      keyHint: "E",
      label: locale === "th" ? "ยางลบลบรูปทรง/จุด (E)" : "Vector Eraser (E)",
      icon: "ink_eraser",
      group: 2,
    },
    {
      id: "hand",
      keyHint: "H",
      label: locale === "th" ? "เลื่อนแคนวาส (H) หรือกด Space ค้างลาก" : "Hand Pan (H)",
      icon: "pan_tool",
      group: 3,
    },
  ];

  return (
    <div className="tool-rail" role="toolbar" aria-orientation="vertical" aria-label="Vector drawing tools">
      {vecItems.map((it, idx) => {
        const active = vectorTool === it.id;
        const prevGroup = idx > 0 ? vecItems[idx - 1].group : it.group;
        return (
          <Fragment key={it.id}>
            {idx > 0 && prevGroup !== it.group && (
              <span className="tool-rail-sep" role="separator" aria-orientation="horizontal" />
            )}
            <button
              type="button"
              className="tool-rail-btn"
              aria-pressed={active}
              aria-label={it.label}
              title={it.label}
              onClick={() => onSelectVectorTool(it.id)}
            >
              <MIcon name={it.icon} size={18} filled={active} />
              <span className="tool-rail-key">{it.keyHint}</span>
            </button>
          </Fragment>
        );
      })}
    </div>
  );
}
