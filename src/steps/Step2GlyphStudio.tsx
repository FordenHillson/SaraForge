import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Eraser,
  FileCode2,
  FlipHorizontal2,
  Grid3X3,
  ImagePlus,
  PaintBucket,
  PenTool,
  Pin,
  Plus,
  Save,
  Scissors,
  Sparkles,
  Trash2,
} from "lucide-react";
import { isImeComposing } from "../lib/modernDom";
import { api, pickImageFile, pickSvgFile } from "../lib/tauriApi";
import { readTextFile } from "@tauri-apps/plugin-fs";
import type { Dict, Locale } from "../i18n/useI18n";
import type {
  CharacterSlotInfo,
  CoverageReport,
  EditableGlyph,
  GlyphAnchor,
  GlyphContour,
  PixelBitmap,
  PreviewRenderResult,
  SaraForgeProject,
  SlotCategory,
  SystemFontItem,
} from "../types/project";
import { SystemFontDialog } from "../components/SystemFontDialog";
import { TemplateSheetDialog } from "../components/TemplateSheetDialog";

interface Step2GlyphStudioProps {
  project: SaraForgeProject;
  dict: Dict;
  locale: Locale;
  coverage: CoverageReport | null;
  onChange: (p: SaraForgeProject) => void;
  onNotify: (msg: string, tone?: "info" | "error") => void;
}

type EditorToolMode = "pixel" | "vector" | "anchor";
type PixelTool = "brush" | "eraser" | "fill";
type VectorTool = "move" | "pen";

const CANVAS_PX = 440;

export function Step2GlyphStudio({
  project,
  dict,
  locale,
  coverage,
  onChange,
  onNotify,
}: Step2GlyphStudioProps) {
  const [categoryFilter, setCategoryFilter] = useState<SlotCategory | "all">("thai_consonants");
  const [search, setSearch] = useState("");
  const [selectedCp, setSelectedCp] = useState<number>(0x0e01); // ก
  const [customHexInput, setCustomHexInput] = useState("");

  const [glyph, setGlyph] = useState<EditableGlyph | null>(null);
  const [ghostGlyph, setGhostGlyph] = useState<EditableGlyph | null>(null);
  const [ghostFontPath, setGhostFontPath] = useState<string | null>(null);
  const [showGhost, setShowGhost] = useState(true);
  const [ghostSysOpen, setGhostSysOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);

  const [toolMode, setToolMode] = useState<EditorToolMode>(
    project.creation_mode === "pixel" ? "pixel" : "vector"
  );
  const [pixelTool, setPixelTool] = useState<PixelTool>("brush");
  const [vectorTool, setVectorTool] = useState<VectorTool>("move");
  const [activeContourIdx, setActiveContourIdx] = useState<number>(0);
  const [activeAnchorName, setActiveAnchorName] = useState<string>("top");
  const [comboPreview, setComboPreview] = useState<PreviewRenderResult | null>(null);
  const [dirty, setDirty] = useState(false);
  const [undoStack, setUndoStack] = useState<EditableGlyph[]>([]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragState = useRef<
    | { kind: "pixel"; paint: boolean }
    | { kind: "point"; cIdx: number; pIdx: number }
    | { kind: "anchor"; name: string }
    | null
  >(null);

  // Load selected glyph + optional ghost reference
  useEffect(() => {
    let cancelled = false;
    api
      .getGlyphForEdit(project, selectedCp, ghostFontPath)
      .then((payload) => {
        if (cancelled) return;
        const g = payload.glyph;
        if (!g.pixel_bitmap && project.creation_mode === "pixel") {
          g.pixel_bitmap = {
            width: project.pixel_grid.width,
            height: project.pixel_grid.height,
            cells: new Array(project.pixel_grid.width * project.pixel_grid.height).fill(false),
          };
        }
        setGlyph(g);
        setGhostGlyph(payload.ghost_glyph);
        setDirty(false);
        setUndoStack([]);
        setActiveContourIdx(0);
      })
      .catch((e) => onNotify(String(e), "error"));

    return () => {
      cancelled = true;
    };
  }, [selectedCp, ghostFontPath, project.sources.base_font, project.sources.thai_font]);

  // Refresh live Thai combination strip whenever project or selectedCp updates
  useEffect(() => {
    let cancelled = false;
    api
      .renderComboStrip(project, selectedCp)
      .then((r) => {
        if (!cancelled) setComboPreview(r);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [project, selectedCp]);

  const slots: CharacterSlotInfo[] = coverage?.slots || [];
  const filteredSlots = useMemo(() => {
    const q = search.trim().toLowerCase();
    return slots.filter((s) => {
      if (categoryFilter === "thai_vowels_tones") {
        if (s.category !== "thai_vowels_tones" && s.category !== "thai_digits") return false;
      } else if (categoryFilter === "symbols") {
        if (s.category !== "symbols" && s.category !== "digits" && s.category !== "zero_width") {
          return false;
        }
      } else if (categoryFilter !== "all" && s.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        s.display_char.toLowerCase().includes(q) ||
        s.codepoint_hex.toLowerCase().includes(q) ||
        s.label_th.toLowerCase().includes(q) ||
        s.label_en.toLowerCase().includes(q)
      );
    });
  }, [slots, categoryFilter, search]);

  const selectedSlotInfo = useMemo(
    () => slots.find((s) => s.codepoint === selectedCp) || null,
    [slots, selectedCp]
  );

  // Coordinate transforms between Font Units and Canvas Pixels
  const upem = project.units_per_em || 1000;
  const padPx = 44;
  const drawSpan = CANVAS_PX - padPx * 2;
  const fontScale = drawSpan / upem;
  const baselineCanvasY = CANVAS_PX - padPx - upem * 0.22 * fontScale;

  const fontToCanvas = (fx: number, fy: number): [number, number] => [
    padPx + fx * fontScale,
    baselineCanvasY - fy * fontScale,
  ];
  const canvasToFont = (cx: number, cy: number): [number, number] => [
    (cx - padPx) / fontScale,
    (baselineCanvasY - cy) / fontScale,
  ];

  // Draw Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !glyph) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const isDark =
      document.documentElement.dataset.theme === "dark" ||
      (!document.documentElement.dataset.theme &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);

    ctx.clearRect(0, 0, CANVAS_PX, CANVAS_PX);
    ctx.fillStyle = isDark ? "#111113" : "#ffffff";
    ctx.fillRect(0, 0, CANVAS_PX, CANVAS_PX);

    // 5 Thai guide lines (Tone / Upper Vowel / Consonant Top / Baseline / Descender)
    const gh = Math.max(1, project.pixel_grid.height);
    const gridToFontY = (row: number) =>
      ((project.pixel_grid.baseline_row - row) / gh) * upem;

    const guides: Array<{ label: string; fy: number; color: string; dash: number[] }> = [
      { label: "Tone", fy: gridToFontY(project.pixel_grid.tone_row), color: "#de1d8d", dash: [4, 4] },
      { label: "Vowel+", fy: gridToFontY(project.pixel_grid.upper_vowel_row), color: "#de1d8d", dash: [2, 4] },
      { label: "ก Cap", fy: gridToFontY(project.pixel_grid.consonant_top_row), color: isDark ? "#3f3f46" : "#d4d4d8", dash: [] },
      { label: "Base", fy: 0, color: "#0a72ef", dash: [] },
      { label: "Vowel-", fy: gridToFontY(project.pixel_grid.descender_row), color: "#de1d8d", dash: [4, 4] },
    ];

    ctx.font = "10px Geist Mono, monospace";
    for (const g of guides) {
      const [, cy] = fontToCanvas(0, g.fy);
      ctx.save();
      ctx.strokeStyle = g.color;
      ctx.lineWidth = 1;
      ctx.setLineDash(g.dash);
      ctx.beginPath();
      ctx.moveTo(0, Math.round(cy) + 0.5);
      ctx.lineTo(CANVAS_PX, Math.round(cy) + 0.5);
      ctx.stroke();
      ctx.fillStyle = g.color;
      ctx.fillText(g.label, 6, cy - 3);
      ctx.restore();
    }

    // Origin X=0 & Advance Width vertical guide
    const [x0] = fontToCanvas(0, 0);
    const [advX] = fontToCanvas(glyph.advance_width, 0);
    ctx.save();
    ctx.strokeStyle = isDark ? "rgba(255,255,255,0.16)" : "rgba(0,0,0,0.14)";
    ctx.beginPath();
    ctx.moveTo(x0, 0);
    ctx.lineTo(x0, CANVAS_PX);
    ctx.moveTo(advX, 0);
    ctx.lineTo(advX, CANVAS_PX);
    ctx.stroke();
    ctx.restore();

    // Ghost Overlay (either selected ghost font contours OR translucent Unicode reference char)
    if (showGhost) {
      if (ghostGlyph && ghostGlyph.contours.length > 0) {
        ctx.save();
        ctx.fillStyle = isDark ? "rgba(10, 114, 239, 0.16)" : "rgba(10, 114, 239, 0.13)";
        drawContoursPath(ctx, ghostGlyph.contours, fontToCanvas);
        ctx.fill();
        ctx.restore();
      } else if (selectedSlotInfo) {
        ctx.save();
        ctx.fillStyle = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.07)";
        const pxSize = Math.round(upem * 0.68 * fontScale);
        ctx.font = `${pxSize}px "IBM Plex Sans Thai", sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "alphabetic";
        const [gx, gy] = fontToCanvas(glyph.advance_width * 0.5 || upem * 0.28, 0);
        ctx.fillText(selectedSlotInfo.display_char, gx, gy);
        ctx.restore();
      }
    }

    // Pixel Grid Rendering
    if (toolMode === "pixel") {
      const bm: PixelBitmap = glyph.pixel_bitmap || {
        width: project.pixel_grid.width,
        height: project.pixel_grid.height,
        cells: new Array(project.pixel_grid.width * project.pixel_grid.height).fill(false),
      };
      const cellFontSize = upem / gh;
      const cellPx = cellFontSize * fontScale;
      const gridLeft = padPx;
      const gridTop = baselineCanvasY - project.pixel_grid.baseline_row * cellPx;

      for (let r = 0; r < bm.height; r++) {
        for (let c = 0; c < bm.width; c++) {
          const rx = gridLeft + c * cellPx;
          const ry = gridTop + r * cellPx;
          if (bm.cells[r * bm.width + c]) {
            ctx.fillStyle = isDark ? "#ededed" : "#171717";
            ctx.fillRect(rx, ry, cellPx, cellPx);
          }
          ctx.strokeStyle = isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)";
          ctx.lineWidth = 1;
          ctx.strokeRect(rx + 0.5, ry + 0.5, cellPx, cellPx);
        }
      }
    } else {
      // Vector Contours Fill + Stroke + Control Points
      if (glyph.contours.length > 0) {
        ctx.save();
        ctx.fillStyle = isDark ? "rgba(237, 237, 237, 0.84)" : "rgba(23, 23, 23, 0.84)";
        drawContoursPath(ctx, glyph.contours, fontToCanvas);
        ctx.fill("nonzero");
        ctx.strokeStyle = "#0a72ef";
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.restore();
      }

      if (toolMode === "vector") {
        glyph.contours.forEach((contour, cIdx) => {
          contour.points.forEach((pt, pIdx) => {
            const [cx, cy] = fontToCanvas(pt.x, pt.y);
            ctx.save();
            ctx.fillStyle = pt.on_curve
              ? cIdx === activeContourIdx
                ? "#0a72ef"
                : "#171717"
              : "#de1d8d";
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = 1.5;
            if (pt.on_curve) {
              ctx.fillRect(cx - 4, cy - 4, 8, 8);
              ctx.strokeRect(cx - 4, cy - 4, 8, 8);
            } else {
              ctx.beginPath();
              ctx.arc(cx, cy, 4, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
            ctx.restore();
            void pIdx;
          });
        });
      }
    }

    // Draw Anchor Pins (always visible in Anchor mode, subtle otherwise)
    glyph.anchors.forEach((a) => {
      const [ax, ay] = fontToCanvas(a.x, a.y);
      ctx.save();
      ctx.fillStyle = a.name === activeAnchorName ? "#0a72ef" : "#ff5b4f";
      ctx.beginPath();
      ctx.arc(ax, ay, toolMode === "anchor" ? 7 : 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = isDark ? "#ededed" : "#171717";
      ctx.font = "11px Geist Mono, monospace";
      ctx.fillText(`@${a.name}`, ax + 9, ay + 4);
      ctx.restore();
    });
  }, [glyph, ghostGlyph, showGhost, toolMode, activeContourIdx, activeAnchorName, project.pixel_grid, upem]);

  const commitGlyph = async (nextGlyph: EditableGlyph) => {
    setGlyph(nextGlyph);
    try {
      const updated = await api.saveGlyphEdit(project, nextGlyph);
      onChange(updated);
      setDirty(false);
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  // Pointer handlers on Glyph Canvas
  const getCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const rect = e.currentTarget.getBoundingClientRect();
    const scaleX = CANVAS_PX / rect.width;
    const scaleY = CANVAS_PX / rect.height;
    return [(e.clientX - rect.left) * scaleX, (e.clientY - rect.top) * scaleY];
  };

  const paintPixelAt = (cx: number, cy: number, paintVal: boolean) => {
    if (!glyph) return;
    const gw = project.pixel_grid.width;
    const gh = project.pixel_grid.height;
    const cellPx = (upem / Math.max(1, gh)) * fontScale;
    const gridLeft = padPx;
    const gridTop = baselineCanvasY - project.pixel_grid.baseline_row * cellPx;
    const col = Math.floor((cx - gridLeft) / cellPx);
    const row = Math.floor((cy - gridTop) / cellPx);
    if (col < 0 || row < 0 || col >= gw || row >= gh) return;

    const bm: PixelBitmap = glyph.pixel_bitmap
      ? { ...glyph.pixel_bitmap, cells: [...glyph.pixel_bitmap.cells] }
      : { width: gw, height: gh, cells: new Array(gw * gh).fill(false) };

    const idx = row * gw + col;
    if (bm.cells[idx] === paintVal) return;
    bm.cells[idx] = paintVal;
    setGlyph({ ...glyph, pixel_bitmap: bm, origin: "pixel_drawn" });
    setDirty(true);
  };

  const floodFillAt = (cx: number, cy: number) => {
    if (!glyph) return;
    const gw = project.pixel_grid.width;
    const gh = project.pixel_grid.height;
    const cellPx = (upem / Math.max(1, gh)) * fontScale;
    const gridLeft = padPx;
    const gridTop = baselineCanvasY - project.pixel_grid.baseline_row * cellPx;
    const col = Math.floor((cx - gridLeft) / cellPx);
    const row = Math.floor((cy - gridTop) / cellPx);
    if (col < 0 || row < 0 || col >= gw || row >= gh) return;

    const bm: PixelBitmap = glyph.pixel_bitmap
      ? { ...glyph.pixel_bitmap, cells: [...glyph.pixel_bitmap.cells] }
      : { width: gw, height: gh, cells: new Array(gw * gh).fill(false) };

    const target = bm.cells[row * gw + col];
    const fillVal = !target;
    const queue: Array<[number, number]> = [[col, row]];
    while (queue.length > 0) {
      const [x, y] = queue.pop()!;
      if (x < 0 || y < 0 || x >= gw || y >= gh) continue;
      const idx = y * gw + x;
      if (bm.cells[idx] !== target) continue;
      bm.cells[idx] = fillVal;
      queue.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
    setGlyph({ ...glyph, pixel_bitmap: bm, origin: "pixel_drawn" });
    setDirty(true);
  };

  const pushUndo = (snapshot: EditableGlyph) => {
    setUndoStack((prev) => [...prev.slice(-24), snapshot]);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setGlyph(prev);
    setDirty(true);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (glyph) void commitGlyph(glyph);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        handleUndo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [glyph, undoStack, project]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!glyph) return;
    pushUndo(structuredClone(glyph));
    e.currentTarget.setPointerCapture(e.pointerId);
    const [cx, cy] = getCanvasCoords(e);

    if (toolMode === "pixel") {
      if (pixelTool === "fill") {
        floodFillAt(cx, cy);
        return;
      }
      const paint = pixelTool === "brush" && e.button !== 2;
      dragState.current = { kind: "pixel", paint };
      paintPixelAt(cx, cy, paint);
      return;
    }

    if (toolMode === "anchor") {
      const [fx, fy] = canvasToFont(cx, cy);
      const existingIdx = glyph.anchors.findIndex((a) => a.name === activeAnchorName);
      const nextAnchors: GlyphAnchor[] = [...glyph.anchors];
      const updated: GlyphAnchor = { name: activeAnchorName, x: Math.round(fx), y: Math.round(fy) };
      if (existingIdx >= 0) nextAnchors[existingIdx] = updated;
      else nextAnchors.push(updated);
      setGlyph({ ...glyph, anchors: nextAnchors });
      setDirty(true);
      dragState.current = { kind: "anchor", name: activeAnchorName };
      return;
    }

    // Vector mode
    if (vectorTool === "move") {
      for (let cIdx = 0; cIdx < glyph.contours.length; cIdx++) {
        const pts = glyph.contours[cIdx].points;
        for (let pIdx = 0; pIdx < pts.length; pIdx++) {
          const [px, py] = fontToCanvas(pts[pIdx].x, pts[pIdx].y);
          if (Math.hypot(px - cx, py - cy) <= 9) {
            setActiveContourIdx(cIdx);
            dragState.current = { kind: "point", cIdx, pIdx };
            return;
          }
        }
      }
    } else if (vectorTool === "pen") {
      const [fx, fy] = canvasToFont(cx, cy);
      const nextContours = [...glyph.contours];
      if (!nextContours[activeContourIdx]) {
        nextContours[activeContourIdx] = { points: [] };
      }
      nextContours[activeContourIdx] = {
        points: [
          ...nextContours[activeContourIdx].points,
          { x: Math.round(fx), y: Math.round(fy), on_curve: !e.shiftKey },
        ],
      };
      setGlyph({ ...glyph, contours: nextContours, origin: "vector_drawn" });
      setDirty(true);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragState.current || !glyph) return;
    const [cx, cy] = getCanvasCoords(e);
    const st = dragState.current;
    if (st.kind === "pixel") {
      paintPixelAt(cx, cy, st.paint);
    } else if (st.kind === "point") {
      const [fx, fy] = canvasToFont(cx, cy);
      const nextContours = glyph.contours.map((c, ci) =>
        ci === st.cIdx
          ? {
              points: c.points.map((p, pi) =>
                pi === st.pIdx ? { ...p, x: Math.round(fx), y: Math.round(fy) } : p
              ),
            }
          : c
      );
      setGlyph({ ...glyph, contours: nextContours, origin: "vector_drawn" });
      setDirty(true);
    } else if (st.kind === "anchor") {
      const [fx, fy] = canvasToFont(cx, cy);
      const nextAnchors = glyph.anchors.map((a) =>
        a.name === st.name ? { ...a, x: Math.round(fx), y: Math.round(fy) } : a
      );
      setGlyph({ ...glyph, anchors: nextAnchors });
      setDirty(true);
    }
  };

  const handlePointerUp = () => {
    dragState.current = null;
  };

  const handleImportSvg = async () => {
    const svgPath = await pickSvgFile();
    if (!svgPath) return;
    try {
      const content = await readTextFile(svgPath);
      const imported = await api.importSvgGlyph(project, selectedCp, content);
      await commitGlyph(imported);
      onNotify(locale === "th" ? "นำเข้า SVG ลงช่องสำเร็จ" : "Imported SVG into glyph slot.");
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handleTracePng = async () => {
    const pngPath = await pickImageFile();
    if (!pngPath) return;
    try {
      const traced = await api.tracePngGlyph(
        project,
        selectedCp,
        pngPath,
        toolMode === "pixel",
        145,
        0.45
      );
      await commitGlyph(traced);
      onNotify(locale === "th" ? "แปลงภาพ PNG ลงช่องสำเร็จ" : "Traced PNG into glyph slot.");
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handleAddRect = () => {
    if (!glyph) return;
    const newContour: GlyphContour = {
      points: [
        { x: 80, y: 0, on_curve: true },
        { x: 80, y: 520, on_curve: true },
        { x: 420, y: 520, on_curve: true },
        { x: 420, y: 0, on_curve: true },
      ],
    };
    const next = {
      ...glyph,
      contours: [...glyph.contours, newContour],
      origin: "vector_drawn" as const,
    };
    setActiveContourIdx(next.contours.length - 1);
    setGlyph(next);
    setDirty(true);
  };

  const handleMirrorPixel = () => {
    if (!glyph?.pixel_bitmap) return;
    const { width: w, height: h, cells } = glyph.pixel_bitmap;
    const mirrored = [...cells];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        mirrored[y * w + x] = cells[y * w + (w - 1 - x)];
      }
    }
    setGlyph({ ...glyph, pixel_bitmap: { width: w, height: h, cells: mirrored }, origin: "pixel_drawn" });
    setDirty(true);
  };

  const handleStripTail = async () => {
    if (!glyph) return;
    try {
      const stripped = await api.cloneStripTail(glyph);
      await commitGlyph(stripped);
      onNotify(locale === "th" ? "ตัดเชิงล่างเรียบร้อย" : "Stripped lower tail.");
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handleSyncPua = async () => {
    try {
      const updated = await api.syncPuaSlots(project);
      onChange(updated);
      onNotify(locale === "th" ? "สร้างช่อง PUA ทั้ง 27 ช่องจากสระปัจจุบันแล้ว" : "Synced all 27 Thai PUA slots.");
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handleAddCustomCodepoint = () => {
    const clean = customHexInput.trim().replace(/^u\+/i, "").replace(/^0x/i, "");
    const parsed = Number.parseInt(clean, 16);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 0x10ffff) {
      onNotify(locale === "th" ? "กรุณาใส่รหัส Hex ที่ถูกต้อง เช่น E001" : "Enter a valid hex codepoint.", "error");
      return;
    }
    if (!project.custom_codepoints.includes(parsed)) {
      onChange({ ...project, custom_codepoints: [...project.custom_codepoints, parsed] });
    }
    setCategoryFilter("custom");
    setSelectedCp(parsed);
    setCustomHexInput("");
  };

  const categoryPills: Array<{ id: SlotCategory | "all"; label: string }> = [
    { id: "thai_consonants", label: dict.labels.thaiConsonants },
    { id: "thai_vowels_tones", label: dict.labels.thaiVowels },
    { id: "thai_pua", label: dict.labels.thaiPua },
    { id: "latin_upper", label: "A–Z" },
    { id: "latin_lower", label: "a–z" },
    { id: "symbols", label: dict.labels.symbols },
    { id: "custom", label: "Custom" },
    { id: "all", label: dict.labels.allSlots },
  ];

  return (
    <div className="workspace-container">
      <div className="split-studio">
        {/* Left: Categorized Character Slot Grid */}
        <section className="panel" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
            <strong style={{ fontSize: "13.5px" }}>
              {locale === "th" ? "ตารางช่องตัวอักษร" : "Character Slot Grid"}
            </strong>
            <button type="button" className="btn btn-sm" onClick={() => setTemplateOpen(true)}>
              {dict.actions.templateSheet}
            </button>
          </div>

          <input
            type="search"
            className="input"
            aria-label={dict.labels.searchSlot}
            placeholder={dict.labels.searchSlot}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
            {categoryPills.map((c) => (
              <button
                key={c.id}
                type="button"
                className="btn btn-sm"
                style={
                  categoryFilter === c.id
                    ? { boxShadow: "0 0 0 1px var(--accent-blue)", color: "var(--accent-blue)" }
                    : undefined
                }
                onClick={() => setCategoryFilter(c.id)}
              >
                {c.label}
              </button>
            ))}
          </div>

          <div className="slot-grid" role="listbox" aria-label="Character slots">
            {filteredSlots.map((slot) => (
              <button
                key={slot.codepoint}
                type="button"
                role="option"
                aria-selected={selectedCp === slot.codepoint}
                className="slot-tile"
                data-selected={selectedCp === slot.codepoint}
                data-status={slot.status}
                title={`${slot.codepoint_hex} — ${locale === "th" ? slot.label_th : slot.label_en}`}
                onClick={() => setSelectedCp(slot.codepoint)}
              >
                <span className="slot-tag" aria-hidden="true" />
                <span className="slot-char">{slot.display_char}</span>
                <span className="slot-hex">{slot.codepoint_hex.replace("U+", "")}</span>
              </button>
            ))}
          </div>

          <div style={{ display: "flex", gap: "6px" }}>
            <input
              className="input mono"
              aria-label={dict.actions.addCustomSlot}
              placeholder="U+E001"
              value={customHexInput}
              onChange={(e) => setCustomHexInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !isImeComposing(e)) {
                  e.preventDefault();
                  handleAddCustomCodepoint();
                }
              }}
            />
            <button type="button" className="btn btn-sm" onClick={handleAddCustomCodepoint}>
              <Plus size={13} aria-hidden="true" />
              <span>{dict.actions.addCustomSlot}</span>
            </button>
          </div>
        </section>

        {/* Right: Hybrid Glyph Canvas + Thai Helpers */}
        <section className="panel" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          {/* Selected Slot Header */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span
                className="thai-text"
                style={{
                  fontSize: "24px",
                  lineHeight: 1,
                  padding: "4px 10px",
                  borderRadius: "var(--radius-sm)",
                  boxShadow: "var(--shadow-border)",
                }}
              >
                {selectedSlotInfo?.display_char || String.fromCodePoint(selectedCp)}
              </span>
              <div>
                <div style={{ fontWeight: 600, fontSize: "14px" }}>
                  {selectedSlotInfo
                    ? locale === "th"
                      ? selectedSlotInfo.label_th
                      : selectedSlotInfo.label_en
                    : `U+${selectedCp.toString(16).toUpperCase()}`}
                </div>
                <div className="mono" style={{ fontSize: "11.5px", color: "var(--ink-secondary)" }}>
                  U+{selectedCp.toString(16).toUpperCase().padStart(4, "0")} ·{" "}
                  {selectedSlotInfo?.thai_role || "glyph"}
                </div>
              </div>
            </div>

            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
              <button type="button" className="btn btn-sm" onClick={handleImportSvg}>
                <FileCode2 size={13} aria-hidden="true" />
                <span>{dict.actions.importSvg}</span>
              </button>
              <button type="button" className="btn btn-sm" onClick={handleTracePng}>
                <ImagePlus size={13} aria-hidden="true" />
                <span>{dict.actions.tracePng}</span>
              </button>
              <button
                type="button"
                className="btn btn-blue btn-sm"
                disabled={!glyph}
                onClick={() => glyph && commitGlyph(glyph)}
              >
                <Save size={13} aria-hidden="true" />
                <span>{dirty ? `${dict.actions.saveGlyph} *` : dict.actions.saveGlyph}</span>
              </button>
            </div>
          </div>

          {/* Mode Tabs */}
          <div role="tablist" aria-label="Glyph editor mode">
            <button
              type="button"
              role="tab"
              aria-selected={toolMode === "pixel"}
              onClick={() => setToolMode("pixel")}
            >
              <Grid3X3 size={13} style={{ marginInlineEnd: "6px", verticalAlign: "-2px" }} aria-hidden="true" />
              {dict.labels.modePixel}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={toolMode === "vector"}
              onClick={() => setToolMode("vector")}
            >
              <PenTool size={13} style={{ marginInlineEnd: "6px", verticalAlign: "-2px" }} aria-hidden="true" />
              {dict.labels.modeVector}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={toolMode === "anchor"}
              onClick={() => setToolMode("anchor")}
            >
              <Pin size={13} style={{ marginInlineEnd: "6px", verticalAlign: "-2px" }} aria-hidden="true" />
              {dict.labels.modeAnchor}
            </button>
          </div>

          <div className="canvas-stage">
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {/* Mode-Specific Sub-Toolbar */}
              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
                {toolMode === "pixel" && (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-pressed={pixelTool === "brush"}
                      onClick={() => setPixelTool("brush")}
                    >
                      Brush
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-pressed={pixelTool === "eraser"}
                      onClick={() => setPixelTool("eraser")}
                    >
                      <Eraser size={13} aria-hidden="true" /> Eraser
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-pressed={pixelTool === "fill"}
                      onClick={() => setPixelTool("fill")}
                    >
                      <PaintBucket size={13} aria-hidden="true" /> Fill
                    </button>
                    <button type="button" className="btn btn-sm" onClick={handleMirrorPixel}>
                      <FlipHorizontal2 size={13} aria-hidden="true" /> Mirror
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={undoStack.length === 0}
                      onClick={handleUndo}
                    >
                      Undo
                    </button>
                    <select
                      aria-label="Pixel grid size"
                      className="select"
                      style={{ width: "auto", minBlockSize: "28px", paddingBlock: "2px" }}
                      value={`${project.pixel_grid.width}x${project.pixel_grid.height}`}
                      onChange={(e) => {
                        const [w, h] = e.target.value.split("x").map(Number);
                        const nextGrid = {
                          width: w,
                          height: h,
                          baseline_row: Math.round(h * 0.75),
                          consonant_top_row: Math.round(h * 0.37),
                          upper_vowel_row: Math.round(h * 0.2),
                          tone_row: Math.max(0, Math.round(h * 0.08)),
                          descender_row: Math.min(h - 1, Math.round(h * 0.92)),
                        };
                        onChange({ ...project, pixel_grid: nextGrid });
                        if (glyph) {
                          setGlyph({
                            ...glyph,
                            pixel_bitmap: { width: w, height: h, cells: new Array(w * h).fill(false) },
                          });
                        }
                      }}
                    >
                      <option value="8x12">8×12</option>
                      <option value="12x16">12×16</option>
                      <option value="16x24">16×24</option>
                      <option value="24x24">24×24</option>
                      <option value="32x32">32×32</option>
                    </select>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        if (!glyph) return;
                        setGlyph({
                          ...glyph,
                          pixel_bitmap: {
                            width: project.pixel_grid.width,
                            height: project.pixel_grid.height,
                            cells: new Array(project.pixel_grid.width * project.pixel_grid.height).fill(false),
                          },
                          contours: [],
                        });
                        setDirty(true);
                      }}
                    >
                      <Trash2 size={13} aria-hidden="true" /> Clear
                    </button>
                  </>
                )}

                {toolMode === "vector" && (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-pressed={vectorTool === "move"}
                      onClick={() => setVectorTool("move")}
                    >
                      Move Node
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-pressed={vectorTool === "pen"}
                      onClick={() => setVectorTool("pen")}
                    >
                      Pen (+Shift = Curve)
                    </button>
                    <button type="button" className="btn btn-sm" onClick={handleAddRect}>
                      + Rect
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        if (!glyph) return;
                        setGlyph({ ...glyph, contours: [...glyph.contours, { points: [] }] });
                        setActiveContourIdx(glyph.contours.length);
                      }}
                    >
                      + Contour
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        if (!glyph) return;
                        setGlyph({ ...glyph, contours: [] });
                        setDirty(true);
                      }}
                    >
                      <Trash2 size={13} aria-hidden="true" /> Clear
                    </button>
                  </>
                )}

                {toolMode === "anchor" && (
                  <>
                    {(["top", "bottom", "tone"] as const).map((name) => (
                      <button
                        key={name}
                        type="button"
                        className="btn btn-sm"
                        aria-pressed={activeAnchorName === name}
                        onClick={() => setActiveAnchorName(name)}
                      >
                        @{name}
                      </button>
                    ))}
                    <span style={{ fontSize: "12px", color: "var(--ink-secondary)" }}>
                      {locale === "th"
                        ? "คลิกบนแคนวาสเพื่อปักหมุดจุดเกาะสระ"
                        : "Click canvas to place anchor pin"}
                    </span>
                  </>
                )}
              </div>

              <div className="glyph-canvas-wrap">
                <canvas
                  ref={canvasRef}
                  width={CANVAS_PX}
                  height={CANVAS_PX}
                  onContextMenu={(e) => e.preventDefault()}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                />
              </div>
            </div>

            {/* Side Inspector: Metrics, Ghost Overlay, Thai Mod Helpers & Live Combo Strip */}
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              {glyph && (
                <div className="panel-subtle" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  <div className="field">
                    <label className="field-label" htmlFor="glyph-adv">
                      Advance Width (units)
                    </label>
                    <input
                      id="glyph-adv"
                      type="number"
                      className="input tnum"
                      value={glyph.advance_width}
                      onChange={(e) => {
                        setGlyph({ ...glyph, advance_width: Number(e.target.value) || 0 });
                        setDirty(true);
                      }}
                    />
                  </div>
                </div>
              )}

              <div className="panel-subtle" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={showGhost}
                    onChange={(e) => setShowGhost(e.target.checked)}
                  />
                  <span>{dict.labels.ghostRef}</span>
                </label>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setGhostSysOpen(true)}
                >
                  {ghostFontPath
                    ? locale === "th"
                      ? "เปลี่ยนฟอนต์ต้นแบบจาง"
                      : "Change Ghost Font"
                    : locale === "th"
                    ? "เลือกฟอนต์ต้นแบบ (Ghost)"
                    : "Pick Ghost Font"}
                </button>
              </div>

              <div className="panel-subtle" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                <span className="field-label">{dict.labels.liveCombo}</span>
                <div
                  style={{
                    background: "#111113",
                    borderRadius: "var(--radius-sm)",
                    padding: "8px",
                    minBlockSize: "64px",
                    display: "grid",
                    placeItems: "center",
                    overflowX: "auto",
                  }}
                >
                  {comboPreview ? (
                    <img
                      src={`data:image/png;base64,${comboPreview.image_base64}`}
                      width={comboPreview.width}
                      height={comboPreview.height}
                      alt="Live Thai combination preview"
                      style={{ maxInlineSize: "100%", blockSize: "auto" }}
                    />
                  ) : (
                    <span style={{ fontSize: "11px", color: "#a1a1aa" }}>—</span>
                  )}
                </div>
              </div>

              <div className="panel-subtle" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                <button type="button" className="btn btn-sm" onClick={handleStripTail}>
                  <Scissors size={13} aria-hidden="true" />
                  <span>{dict.actions.stripTail}</span>
                </button>
                <button type="button" className="btn btn-sm" onClick={handleSyncPua}>
                  <Sparkles size={13} aria-hidden="true" />
                  <span>{dict.actions.syncPua}</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>

      <SystemFontDialog
        open={ghostSysOpen}
        locale={locale}
        preferThaiOnly
        onClose={() => setGhostSysOpen(false)}
        onSelect={(item: SystemFontItem) => setGhostFontPath(item.path)}
      />

      <TemplateSheetDialog
        open={templateOpen}
        locale={locale}
        project={project}
        onClose={() => setTemplateOpen(false)}
        onProjectUpdate={onChange}
        onNotify={onNotify}
      />
    </div>
  );
}

function drawContoursPath(
  ctx: CanvasRenderingContext2D,
  contours: GlyphContour[],
  mapPt: (x: number, y: number) => [number, number]
) {
  ctx.beginPath();
  for (const contour of contours) {
    const pts = contour.points;
    if (pts.length < 2) continue;
    const [sx, sy] = mapPt(pts[0].x, pts[0].y);
    ctx.moveTo(sx, sy);
    let i = 1;
    while (i < pts.length) {
      const p = pts[i];
      if (p.on_curve) {
        const [lx, ly] = mapPt(p.x, p.y);
        ctx.lineTo(lx, ly);
        i++;
      } else {
        const next = pts[(i + 1) % pts.length];
        const [cx, cy] = mapPt(p.x, p.y);
        if (next.on_curve) {
          const [ex, ey] = mapPt(next.x, next.y);
          ctx.quadraticCurveTo(cx, cy, ex, ey);
          i += 2;
        } else {
          const midX = (p.x + next.x) * 0.5;
          const midY = (p.y + next.y) * 0.5;
          const [ex, ey] = mapPt(midX, midY);
          ctx.quadraticCurveTo(cx, cy, ex, ey);
          i++;
        }
      }
    }
    ctx.closePath();
  }
}
