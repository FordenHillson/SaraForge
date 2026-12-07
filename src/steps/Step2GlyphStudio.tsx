import { getCurrentWebview } from "@tauri-apps/api/webview";
import { readTextFile } from "@tauri-apps/plugin-fs";
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  Download,
  Eraser,
  FolderInput,
  FlipHorizontal2,
  ImagePlus,
  Languages,
  PaintBucket,
  PenTool,
  Pin,
  Plus,
  Save,
  Scissors,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import { isImeComposing } from "../lib/modernDom";
import { api, pickExportDirectory, pickGlyphImageOrSvg } from "../lib/tauriApi";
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
  TraceOptions,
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
  onGoStep: (step: number) => void;
  registerFlush: (fn: (() => Promise<SaraForgeProject | null>) | null) => void;
}

type StudioTab = "import" | "draw" | "anchor";
type DrawSubMode = "pixel" | "vector";
type PixelTool = "brush" | "eraser" | "fill";
type VectorTool = "move" | "pen";
type ZoomMode = "fit" | "75" | "100" | "125";

interface LoadedImageSource {
  kind: "raster" | "svg";
  path: string | null;
  base64: string | null;
  svgText: string | null;
}

export function Step2GlyphStudio({
  project,
  dict,
  locale,
  coverage,
  onChange,
  onNotify,
  onGoStep,
  registerFlush,
}: Step2GlyphStudioProps) {
  const [categoryFilter, setCategoryFilter] = useState<SlotCategory | "all">("thai_consonants");
  const [search, setSearch] = useState("");
  const [selectedCp, setSelectedCp] = useState<number>(0x0e01); // ก
  const [customHexInput, setCustomHexInput] = useState("");

  const [glyph, setGlyph] = useState<EditableGlyph | null>(null);
  const [ghostGlyph, setGhostGlyph] = useState<EditableGlyph | null>(null);
  const [ghostFontPath, setGhostFontPath] = useState<string | null>(null);
  const [showGhost, setShowGhost] = useState(true);
  const [ghostOpacity, setGhostOpacity] = useState(0.18);
  const [sysDialogMode, setSysDialogMode] = useState<"ghost" | "copy_glyph" | null>(null);
  const [templateOpen, setTemplateOpen] = useState(false);

  const [studioTab, setStudioTab] = useState<StudioTab>(
    project.creation_mode === "hybrid" ? "import" : "draw"
  );
  const [drawSubMode, setDrawSubMode] = useState<DrawSubMode>(
    project.creation_mode === "pixel" ? "pixel" : "vector"
  );
  const [pixelTool, setPixelTool] = useState<PixelTool>("brush");
  const [vectorTool, setVectorTool] = useState<VectorTool>("move");
  const [activeContourIdx, setActiveContourIdx] = useState<number>(0);
  const [activeAnchorName, setActiveAnchorName] = useState<string>("top");

  // Per-glyph Import & Live Fit state
  const [loadedSource, setLoadedSource] = useState<LoadedImageSource | null>(null);
  const [traceOpts, setTraceOpts] = useState<TraceOptions>({
    pixel_mode: project.creation_mode === "pixel",
    threshold: 145,
    smoothness: 0.45,
    scale: 1.0,
    offset_x: 0,
    offset_y: 0,
  });

  const [comboPreview, setComboPreview] = useState<PreviewRenderResult | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [isPointerActive, setIsPointerActive] = useState(false);
  const [undoStack, setUndoStack] = useState<EditableGlyph[]>([]);
  const [dragActive, setDragActive] = useState(false);

  const projectRef = useRef(project);
  projectRef.current = project;
  const glyphRef = useRef(glyph);
  glyphRef.current = glyph;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const selectedCpRef = useRef(selectedCp);
  selectedCpRef.current = selectedCp;
  const manualWidthRef = useRef(false);

  useEffect(() => {
    if (project.creation_mode === "pixel") {
      setDrawSubMode("pixel");
      setStudioTab("draw");
    } else if (project.creation_mode === "vector") {
      setDrawSubMode("vector");
      setStudioTab("draw");
    }
  }, [project.creation_mode]);

  // Dynamic canvas sizing via ResizeObserver
  const canvasWrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [wrapSize, setWrapSize] = useState<{ w: number; h: number }>({ w: 520, h: 520 });
  const [zoomMode, setZoomMode] = useState<ZoomMode>("fit");

  const canvasPx = useMemo(() => {
    const avail = Math.max(360, Math.min(wrapSize.w - 28, wrapSize.h - 28));
    if (zoomMode === "fit") return Math.min(720, Math.round(avail));
    if (zoomMode === "75") return 380;
    if (zoomMode === "100") return 480;
    return 620;
  }, [wrapSize, zoomMode]);

  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0 && r.height > 0) {
        setWrapSize({ w: r.width, h: r.height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const dragState = useRef<
    | { kind: "pixel"; paint: boolean }
    | { kind: "point"; cIdx: number; pIdx: number }
    | { kind: "anchor"; name: string }
    | null
  >(null);

  // Load selected glyph + optional ghost reference
  useEffect(() => {
    let cancelled = false;
    setLoadedSource(null);
    manualWidthRef.current = false;
    api
      .getGlyphForEdit(projectRef.current, selectedCp, ghostFontPath)
      .then((payload) => {
        if (cancelled) return;
        const g = payload.glyph;
        if (!g.pixel_bitmap && projectRef.current.creation_mode === "pixel") {
          g.pixel_bitmap = {
            width: projectRef.current.pixel_grid.width,
            height: projectRef.current.pixel_grid.height,
            cells: new Array(
              projectRef.current.pixel_grid.width * projectRef.current.pixel_grid.height
            ).fill(false),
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

  const glyphHasGeometry = useMemo(() => {
    if (!glyph) return false;
    if (glyph.contours.length > 0) return true;
    if (glyph.pixel_bitmap && glyph.pixel_bitmap.cells.some(Boolean)) return true;
    return false;
  }, [glyph]);

  // Refresh live Thai combination strip immediately using current draft glyph
  useEffect(() => {
    if (!glyphHasGeometry || !glyph) {
      setComboPreview(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .renderComboStrip(projectRef.current, selectedCp, glyph)
        .then((r) => {
          if (!cancelled) setComboPreview(r);
        })
        .catch(() => {});
    }, 140);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [project, selectedCp, glyph, glyphHasGeometry]);

  // Re-trace live when user adjusts Fit Sliders after loading an image/SVG into current slot
  useEffect(() => {
    if (!loadedSource) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        let nextGlyph: EditableGlyph;
        if (loadedSource.kind === "svg" && loadedSource.svgText) {
          nextGlyph = await api.importSvgGlyphOptions(
            project,
            selectedCp,
            loadedSource.svgText,
            traceOpts.scale,
            traceOpts.offset_x,
            traceOpts.offset_y
          );
        } else {
          nextGlyph = await api.traceImageGlyph(
            project,
            selectedCp,
            traceOpts,
            loadedSource.path,
            loadedSource.base64
          );
        }
        if (!cancelled) {
          setGlyph(nextGlyph);
          setDirty(true);
        }
      } catch (e) {
        if (!cancelled) onNotify(String(e), "error");
      }
    }, 90);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [loadedSource, traceOpts]);

  // Tauri native drag-and-drop image/SVG onto current glyph slot
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    getCurrentWebview()
      .onDragDropEvent(async (event) => {
        if (event.payload.type === "enter" || event.payload.type === "over") {
          setDragActive(true);
          return;
        }
        setDragActive(false);
        if (event.payload.type !== "drop") return;
        const imgPath = event.payload.paths.find((p) => /\.(png|jpe?g|webp|svg)$/i.test(p));
        if (imgPath) {
          await loadGlyphFromPath(imgPath);
        }
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, [selectedCp, project, traceOpts]);

  // Clipboard Ctrl+V image paste into current glyph slot
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (!blob) continue;
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === "string") {
              setStudioTab("import");
              setLoadedSource({
                kind: "raster",
                path: null,
                base64: reader.result,
                svgText: null,
              });
            }
          };
          reader.readAsDataURL(blob);
          e.preventDefault();
          break;
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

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

  // Only show Strip Tail action when viewing ญ, ฐ, or their PUA variants
  const isRemovableTailSlot = useMemo(() => {
    const pb = project.thai_fix.pua_base;
    return selectedCp === 0x0e0d || selectedCp === 0x0e10 || selectedCp === pb || selectedCp === pb + 0x0f;
  }, [selectedCp, project.thai_fix.pua_base]);

  // Coordinate transforms between Font Units and Canvas Pixels
  const upem = project.units_per_em || 1000;
  const padPx = Math.round(canvasPx * 0.1);
  const drawSpan = canvasPx - padPx * 2;
  const fontScale = drawSpan / upem;
  const baselineCanvasY = canvasPx - padPx - upem * 0.22 * fontScale;

  const fontToCanvas = (fx: number, fy: number): [number, number] => [
    padPx + fx * fontScale,
    baselineCanvasY - fy * fontScale,
  ];
  const canvasToFont = (cx: number, cy: number): [number, number] => [
    (cx - padPx) / fontScale,
    (baselineCanvasY - cy) / fontScale,
  ];

  // Draw Canvas + Aligned Ghost Reference
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !glyph) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const isDark =
      document.documentElement.dataset.theme === "dark" ||
      (!document.documentElement.dataset.theme &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);

    ctx.clearRect(0, 0, canvasPx, canvasPx);
    ctx.fillStyle = isDark ? "#111113" : "#ffffff";
    ctx.fillRect(0, 0, canvasPx, canvasPx);

    const gh = Math.max(1, project.pixel_grid.height);
    const gw = Math.max(1, project.pixel_grid.width);
    const gridToFontY = (row: number) => ((project.pixel_grid.baseline_row - row) / gh) * upem;
    const isPixelView = studioTab === "draw" && drawSubMode === "pixel";

    const activeBoxWidthUnits = isPixelView ? (gw / gh) * upem : upem * 0.72;
    const targetCapUnits = Math.max(100, gridToFontY(project.pixel_grid.consonant_top_row));

    const guides: Array<{ label: string; fy: number; color: string; dash: number[] }> = [
      { label: "Tone", fy: gridToFontY(project.pixel_grid.tone_row), color: "#de1d8d", dash: [4, 4] },
      { label: "Vowel+", fy: gridToFontY(project.pixel_grid.upper_vowel_row), color: "#de1d8d", dash: [2, 4] },
      { label: "ก Cap", fy: targetCapUnits, color: isDark ? "#3f3f46" : "#d4d4d8", dash: [] },
      { label: "Base", fy: 0, color: "#0a72ef", dash: [] },
      { label: "Vowel-", fy: gridToFontY(project.pixel_grid.descender_row), color: "#de1d8d", dash: [4, 4] },
    ];

    ctx.font = "11px Geist Mono, monospace";
    for (const g of guides) {
      const [, cy] = fontToCanvas(0, g.fy);
      ctx.save();
      ctx.strokeStyle = g.color;
      ctx.lineWidth = 1;
      ctx.setLineDash(g.dash);
      ctx.beginPath();
      ctx.moveTo(0, Math.round(cy) + 0.5);
      ctx.lineTo(canvasPx, Math.round(cy) + 0.5);
      ctx.stroke();
      ctx.fillStyle = g.color;
      ctx.fillText(g.label, 8, cy - 4);
      ctx.restore();
    }

    // Origin X=0 & Advance Width vertical guide
    const [x0] = fontToCanvas(0, 0);
    const [advX] = fontToCanvas(glyph.advance_width, 0);
    ctx.save();
    ctx.strokeStyle = isDark ? "rgba(255,255,255,0.16)" : "rgba(0,0,0,0.14)";
    ctx.beginPath();
    ctx.moveTo(x0, 0);
    ctx.lineTo(x0, canvasPx);
    ctx.moveTo(advX, 0);
    ctx.lineTo(advX, canvasPx);
    ctx.stroke();
    ctx.restore();

    // Aligned Ghost Reference Overlay (ALWAYS centered inside active drawing box!)
    if (showGhost && ghostOpacity > 0) {
      if (ghostGlyph && ghostGlyph.contours.length > 0) {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const c of ghostGlyph.contours) {
          for (const p of c.points) {
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
          }
        }
        const ghostW = Number.isFinite(minX) ? Math.max(1, maxX - minX) : activeBoxWidthUnits * 0.5;
        const ghostH = Number.isFinite(minY) ? Math.max(1, maxY - minY) : targetCapUnits;
        const fitScale =
          isPixelView && !selectedSlotInfo?.is_combining
            ? Math.min((activeBoxWidthUnits * 0.8) / ghostW, targetCapUnits / ghostH)
            : 1.0;
        const shiftX = Number.isFinite(minX)
          ? activeBoxWidthUnits * 0.5 - ((minX + maxX) * 0.5) * fitScale
          : activeBoxWidthUnits * 0.25;

        ctx.save();
        ctx.fillStyle = `rgba(10, 114, 239, ${ghostOpacity.toFixed(2)})`;
        drawContoursPath(ctx, ghostGlyph.contours, (fx, fy) =>
          fontToCanvas(fx * fitScale + shiftX, fy * fitScale)
        );
        ctx.fill("nonzero");
        ctx.restore();
      } else if (selectedSlotInfo) {
        ctx.save();
        ctx.fillStyle = isDark
          ? `rgba(255, 255, 255, ${ghostOpacity.toFixed(2)})`
          : `rgba(23, 23, 23, ${ghostOpacity.toFixed(2)})`;
        const pxSize = Math.round(targetCapUnits * 1.48 * fontScale);
        ctx.font = `${pxSize}px "IBM Plex Sans Thai", sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "alphabetic";
        const [gx, gy] = fontToCanvas(activeBoxWidthUnits * 0.5, 0);
        const text = selectedSlotInfo.is_combining
          ? `อ${selectedSlotInfo.display_char}`
          : selectedSlotInfo.display_char;
        ctx.fillText(text, gx, gy);
        ctx.restore();
      }
    }

    // Pixel Grid Rendering
    if (isPixelView) {
      const bm: PixelBitmap = glyph.pixel_bitmap || {
        width: gw,
        height: gh,
        cells: new Array(gw * gh).fill(false),
      };
      const cellPx = (upem / gh) * fontScale;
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
      if (glyph.contours.length > 0) {
        ctx.save();
        ctx.fillStyle = isDark ? "rgba(237, 237, 237, 0.88)" : "rgba(23, 23, 23, 0.88)";
        drawContoursPath(ctx, glyph.contours, fontToCanvas);
        ctx.fill("nonzero");
        ctx.strokeStyle = "#0a72ef";
        ctx.lineWidth = 1.25;
        ctx.stroke();
        ctx.restore();
      }

      if (studioTab === "draw" && drawSubMode === "vector") {
        glyph.contours.forEach((contour, cIdx) => {
          contour.points.forEach((pt) => {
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
          });
        });
      }
    }

    // Draw Anchor Pins
    glyph.anchors.forEach((a) => {
      const [ax, ay] = fontToCanvas(a.x, a.y);
      ctx.save();
      ctx.fillStyle = a.name === activeAnchorName ? "#0a72ef" : "#ff5b4f";
      ctx.beginPath();
      ctx.arc(ax, ay, studioTab === "anchor" ? 7 : 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = isDark ? "#ededed" : "#171717";
      ctx.font = "11px Geist Mono, monospace";
      ctx.fillText(`@${a.name}`, ax + 9, ay + 4);
      ctx.restore();
    });
  }, [
    glyph,
    ghostGlyph,
    showGhost,
    ghostOpacity,
    studioTab,
    drawSubMode,
    activeContourIdx,
    activeAnchorName,
    project.pixel_grid,
    upem,
    canvasPx,
    selectedSlotInfo,
  ]);

  const commitGlyph = async (
    nextGlyph: EditableGlyph,
    opts?: { autoFit?: boolean; silent?: boolean }
  ): Promise<SaraForgeProject | null> => {
    const autoFit = opts?.autoFit ?? (!manualWidthRef.current && nextGlyph.origin === "pixel_drawn");
    setSaving(true);
    try {
      const updated = await api.saveGlyphEdit(projectRef.current, nextGlyph, autoFit);
      projectRef.current = updated;
      onChange(updated);
      if (nextGlyph.codepoint === selectedCpRef.current) {
        const persisted = updated.glyph_overrides[nextGlyph.codepoint];
        if (persisted) {
          setGlyph(persisted);
        }
        setDirty(false);
      }
      return updated;
    } catch (e) {
      onNotify(String(e), "error");
      return null;
    } finally {
      setSaving(false);
    }
  };

  // Zero-data-loss debounced auto-save after drawing/importing/adjusting stops
  useEffect(() => {
    if (!dirty || !glyph || isPointerActive) return;
    const timer = window.setTimeout(() => {
      void commitGlyph(glyph, {
        autoFit: !manualWidthRef.current && glyph.origin === "pixel_drawn",
        silent: true,
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [dirty, glyph, isPointerActive]);

  // Register flush callback so App can auto-save before switching steps or saving .gfont.json
  useEffect(() => {
    registerFlush(async () => {
      if (dirtyRef.current && glyphRef.current) {
        return await commitGlyph(glyphRef.current, {
          autoFit: !manualWidthRef.current && glyphRef.current.origin === "pixel_drawn",
          silent: true,
        });
      }
      return projectRef.current;
    });
    return () => registerFlush(null);
  }, [registerFlush]);

  const handleSelectSlot = async (cp: number) => {
    if (cp === selectedCp) return;
    if (dirtyRef.current && glyphRef.current) {
      await commitGlyph(glyphRef.current, {
        autoFit: !manualWidthRef.current && glyphRef.current.origin === "pixel_drawn",
        silent: true,
      });
    }
    setSelectedCp(cp);
  };

  const handleAutoFitWidth = async () => {
    if (!glyph) return;
    try {
      const fitted = await api.autoFitGlyphWidth(projectRef.current, glyph);
      manualWidthRef.current = false;
      setGlyph(fitted);
      setDirty(true);
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const loadGlyphFromPath = async (filePath: string) => {
    setStudioTab("import");
    if (/\.svg$/i.test(filePath)) {
      try {
        const svgText = await readTextFile(filePath);
        setLoadedSource({ kind: "svg", path: filePath, base64: null, svgText });
      } catch (e) {
        onNotify(String(e), "error");
      }
    } else {
      setLoadedSource({ kind: "raster", path: filePath, base64: null, svgText: null });
    }
  };

  const handleChooseImageOrSvg = async () => {
    const filePath = await pickGlyphImageOrSvg();
    if (filePath) await loadGlyphFromPath(filePath);
  };

  const handleBulkFolderImport = async () => {
    const dir = await pickExportDirectory();
    if (!dir) return;
    try {
      const [updated, count, labels] = await api.importBulkFolder(project, dir, traceOpts);
      onChange(updated);
      if (count === 0) {
        onNotify(
          locale === "th"
            ? "ไม่พบไฟล์ที่ชื่อตรงตัวอักษร/รหัส Unicode ในโฟลเดอร์นี้ (เช่น ก.png, A.svg, 0E01.png)"
            : "No matching files found (name files like ก.png, A.svg, 0E01.png).",
          "error"
        );
      } else {
        onNotify(
          locale === "th"
            ? `นำเข้าสำเร็จ ${count} ช่อง: ${labels.slice(0, 6).join(", ")}${count > 6 ? "…" : ""}`
            : `Imported ${count} glyphs: ${labels.slice(0, 6).join(", ")}`
        );
      }
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handleSystemFontPick = async (item: SystemFontItem) => {
    if (sysDialogMode === "ghost") {
      setGhostFontPath(item.path);
    } else if (sysDialogMode === "copy_glyph") {
      try {
        const extracted = await api.copySingleGlyphFromFont(
          project,
          selectedCp,
          item.path,
          item.face_index
        );
        await commitGlyph(extracted);
        onNotify(
          locale === "th"
            ? `คัดลอกตัวอักษรจาก ${item.family_name} ลงช่องนี้แล้ว`
            : `Copied character from ${item.family_name}.`
        );
      } catch (e) {
        onNotify(String(e), "error");
      }
    }
  };

  // Pointer handlers
  const getCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const rect = e.currentTarget.getBoundingClientRect();
    const scaleX = canvasPx / rect.width;
    const scaleY = canvasPx / rect.height;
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
    if (studioTab === "import") return;
    setIsPointerActive(true);
    pushUndo(structuredClone(glyph));
    e.currentTarget.setPointerCapture(e.pointerId);
    const [cx, cy] = getCanvasCoords(e);

    if (studioTab === "draw" && drawSubMode === "pixel") {
      if (pixelTool === "fill") {
        floodFillAt(cx, cy);
        return;
      }
      const paint = pixelTool === "brush" && e.button !== 2;
      dragState.current = { kind: "pixel", paint };
      paintPixelAt(cx, cy, paint);
      return;
    }

    if (studioTab === "anchor") {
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
    setIsPointerActive(false);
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
      onNotify(locale === "th" ? "ตัดเชิงล่างของ ญ/ฐ เรียบร้อย" : "Stripped lower tail.");
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handleSyncPua = async () => {
    try {
      const updated = await api.syncPuaSlots(project);
      onChange(updated);
      onNotify(
        locale === "th" ? "สร้างช่องสระเลื่อน PUA ทั้ง 27 ช่องแล้ว" : "Synced all 27 Thai PUA slots."
      );
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handleAddCustomCodepoint = () => {
    const clean = customHexInput.trim().replace(/^u\+/i, "").replace(/^0x/i, "");
    const parsed = Number.parseInt(clean, 16);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 0x10ffff) {
      onNotify(locale === "th" ? "กรุณาใส่รหัส Hex เช่น E001" : "Enter a valid hex codepoint.", "error");
      return;
    }
    if (!project.custom_codepoints.includes(parsed)) {
      onChange({ ...project, custom_codepoints: [...project.custom_codepoints, parsed] });
    }
    setCategoryFilter("custom");
    void handleSelectSlot(parsed);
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
        {/* Left: Full-height Character Slot Grid */}
        <section className="panel studio-left-panel">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
            <strong style={{ fontSize: "13.5px" }}>
              {locale === "th" ? "ตารางช่องตัวอักษร" : "Character Slot Grid"}
            </strong>
            <button
              type="button"
              className="btn btn-sm"
              title={
                locale === "th"
                  ? "ดาวน์โหลดแผ่นตารางพร้อมชื่อทุกช่องไปวาดใน Procreate / Photoshop"
                  : "Export labeled template sheet for external drawing"
              }
              onClick={() => setTemplateOpen(true)}
            >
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
                aria-pressed={categoryFilter === c.id}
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
                onClick={() => {
                  void handleSelectSlot(slot.codepoint);
                }}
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

        {/* Right: Full-Viewport Workbench */}
        <section className="panel studio-right-panel">
          {/* Selected Slot Header */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span
                className="thai-text"
                style={{
                  fontSize: "24px",
                  lineHeight: 1,
                  padding: "6px 12px",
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
                <div className="mono" style={{ fontSize: "12px", color: "var(--ink-secondary)" }}>
                  U+{selectedCp.toString(16).toUpperCase().padStart(4, "0")} ·{" "}
                  {glyphHasGeometry
                    ? locale === "th"
                      ? "มีตัวอักษรแล้ว"
                      : "Has glyph"
                    : locale === "th"
                    ? "ช่องว่าง — พร้อมนำเข้าหรือวาด"
                    : "Empty slot"}
                </div>
              </div>
            </div>

            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
              <select
                aria-label="Canvas Zoom"
                className="select"
                style={{ width: "auto", minBlockSize: "28px", paddingBlock: "2px" }}
                value={zoomMode}
                onChange={(e) => setZoomMode(e.target.value as ZoomMode)}
              >
                <option value="fit">{locale === "th" ? "ขยายพอดีจอ" : "Zoom: Fit"}</option>
                <option value="75">75%</option>
                <option value="100">100%</option>
                <option value="125">125%</option>
              </select>

              <button
                type="button"
                className="btn btn-sm"
                disabled={!glyph || saving}
                title={locale === "th" ? "บันทึกการเปลี่ยนแปลงช่องนี้ (Ctrl+S)" : "Save glyph (Ctrl+S)"}
                onClick={() => glyph && void commitGlyph(glyph)}
              >
                {dirty ? <Save size={13} aria-hidden="true" /> : <Check size={13} aria-hidden="true" />}
                <span>
                  {saving
                    ? locale === "th"
                      ? "กำลังบันทึก…"
                      : "Saving…"
                    : dirty
                    ? `${dict.actions.saveGlyph} *`
                    : locale === "th"
                    ? "บันทึกแล้ว"
                    : "Saved"}
                </span>
              </button>

              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onGoStep(3)}
              >
                <span>{locale === "th" ? "พรีวิว" : "Preview"}</span>
                <ArrowRight size={13} aria-hidden="true" />
              </button>

              <button
                type="button"
                className="btn btn-blue btn-sm"
                onClick={() => onGoStep(4)}
              >
                <Download size={13} aria-hidden="true" />
                <span>{locale === "th" ? "ส่งออกไฟล์" : "Export"}</span>
              </button>
            </div>
          </div>

          {/* User-friendly 3 Modes */}
          <div role="tablist" aria-label="Glyph studio mode">
            <button
              type="button"
              role="tab"
              aria-selected={studioTab === "import"}
              onClick={() => setStudioTab("import")}
            >
              <ImagePlus size={13} style={{ marginInlineEnd: "6px", verticalAlign: "-2px" }} aria-hidden="true" />
              {dict.labels.modeImport}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={studioTab === "draw"}
              onClick={() => setStudioTab("draw")}
            >
              <PenTool size={13} style={{ marginInlineEnd: "6px", verticalAlign: "-2px" }} aria-hidden="true" />
              {dict.labels.modeDraw}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={studioTab === "anchor"}
              onClick={() => setStudioTab("anchor")}
            >
              <Pin size={13} style={{ marginInlineEnd: "6px", verticalAlign: "-2px" }} aria-hidden="true" />
              {dict.labels.modeAnchor}
            </button>
          </div>

          <div className="canvas-stage">
            <div className="glyph-canvas-col">
              {/* Contextual Toolbar */}
              {studioTab === "import" && (
                <div className="import-drop-banner">
                  <span style={{ color: "var(--ink-secondary)" }}>
                    {locale === "th"
                      ? "ลากรูป PNG/JPG/SVG มาวาง หรือกด Ctrl+V เพื่อใส่ลงช่องนี้"
                      : "Drop PNG/JPG/SVG here or press Ctrl+V to paste into this slot"}
                  </span>
                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={handleChooseImageOrSvg}
                    >
                      <ImagePlus size={13} aria-hidden="true" />
                      <span>{dict.actions.importImageOrSvg}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      title={
                        locale === "th"
                          ? "เลือกโฟลเดอร์ที่มีไฟล์ชื่อ ก.png, ข.svg, A.png ระบบจะใส่ทุกช่องให้อัตโนมัติ"
                          : "Import all character images named like ก.png or 0E01.png from a folder"
                      }
                      onClick={handleBulkFolderImport}
                    >
                      <FolderInput size={13} aria-hidden="true" />
                      <span>{dict.actions.importBulkFolder}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      title={
                        locale === "th"
                          ? "คัดลอกตัวอักษรนี้ตัวเดียวจากฟอนต์อื่นใน Windows"
                          : "Extract this single character from another font"
                      }
                      onClick={() => setSysDialogMode("copy_glyph")}
                    >
                      <Languages size={13} aria-hidden="true" />
                      <span>{dict.actions.copyFromFont}</span>
                    </button>
                  </div>
                </div>
              )}

              {studioTab === "draw" && (
                <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-pressed={drawSubMode === "pixel"}
                    onClick={() => setDrawSubMode("pixel")}
                  >
                    {dict.labels.modePixel}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-pressed={drawSubMode === "vector"}
                    onClick={() => setDrawSubMode("vector")}
                  >
                    {dict.labels.modeVector}
                  </button>

                  {drawSubMode === "pixel" ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-pressed={pixelTool === "brush"}
                        onClick={() => setPixelTool("brush")}
                      >
                        {locale === "th" ? "วาดจุด" : "Brush"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-pressed={pixelTool === "eraser"}
                        onClick={() => setPixelTool("eraser")}
                      >
                        <Eraser size={13} aria-hidden="true" /> {locale === "th" ? "ยางลบ" : "Eraser"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-pressed={pixelTool === "fill"}
                        onClick={() => setPixelTool("fill")}
                      >
                        <PaintBucket size={13} aria-hidden="true" /> {locale === "th" ? "เทสี" : "Fill"}
                      </button>
                      <button type="button" className="btn btn-sm" onClick={handleMirrorPixel}>
                        <FlipHorizontal2 size={13} aria-hidden="true" /> {locale === "th" ? "กลับซ้ายขวา" : "Mirror"}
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
                          if (glyph) pushUndo(structuredClone(glyph));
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
                            setDirty(true);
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
                        <Trash2 size={13} aria-hidden="true" /> {locale === "th" ? "ล้างช่อง" : "Clear"}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-pressed={vectorTool === "move"}
                        onClick={() => setVectorTool("move")}
                      >
                        {locale === "th" ? "ขยับจุด" : "Move Node"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-pressed={vectorTool === "pen"}
                        onClick={() => setVectorTool("pen")}
                      >
                        {locale === "th" ? "ปากกา (+Shift โค้ง)" : "Pen (+Shift Curve)"}
                      </button>
                      <button type="button" className="btn btn-sm" onClick={handleAddRect}>
                        + {locale === "th" ? "สี่เหลี่ยม" : "Rect"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={undoStack.length === 0}
                        onClick={handleUndo}
                      >
                        Undo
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
                        <Trash2 size={13} aria-hidden="true" /> {locale === "th" ? "ล้างช่อง" : "Clear"}
                      </button>
                    </>
                  )}
                </div>
              )}

              {studioTab === "anchor" && (
                <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
                  {(
                    [
                      ["top", locale === "th" ? "จุดสระบน (@top)" : "Upper Vowel (@top)"],
                      ["bottom", locale === "th" ? "จุดสระล่าง (@bottom)" : "Lower Vowel (@bottom)"],
                      ["tone", locale === "th" ? "จุดวรรณยุกต์ (@tone)" : "Tone Mark (@tone)"],
                    ] as const
                  ).map(([name, lbl]) => (
                    <button
                      key={name}
                      type="button"
                      className="btn btn-sm"
                      aria-pressed={activeAnchorName === name}
                      onClick={() => setActiveAnchorName(name)}
                    >
                      {lbl}
                    </button>
                  ))}
                  <span style={{ fontSize: "12px", color: "var(--ink-secondary)" }}>
                    {locale === "th"
                      ? "คลิกบนตัวอักษรเพื่อปักหมุดตำแหน่งให้สระ/วรรณยุกต์เกาะตรงจุด"
                      : "Click on the glyph to pin where Thai vowels & tones attach"}
                  </span>
                </div>
              )}

              <div
                ref={canvasWrapRef}
                className="glyph-canvas-wrap"
                data-drag-active={dragActive}
              >
                <canvas
                  ref={canvasRef}
                  width={canvasPx}
                  height={canvasPx}
                  onContextMenu={(e) => e.preventDefault()}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                />
              </div>
            </div>

            {/* Right Inspector Column */}
            <div className="studio-inspector-col">
              {/* Live Import Fit Sliders (active when importing image/SVG into this slot) */}
              {studioTab === "import" && (
                <div className="panel-subtle" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                  <strong style={{ fontSize: "12.5px" }}>
                    {locale === "th" ? "ปรับแต่งรูปที่นำเข้า (Live Fit)" : "Imported Image Fit"}
                  </strong>

                  <div style={{ display: "flex", gap: "6px" }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ flex: 1 }}
                      aria-pressed={!traceOpts.pixel_mode}
                      onClick={() => setTraceOpts((o) => ({ ...o, pixel_mode: false }))}
                    >
                      {locale === "th" ? "ลายเส้นคม" : "Smooth"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ flex: 1 }}
                      aria-pressed={traceOpts.pixel_mode}
                      onClick={() => setTraceOpts((o) => ({ ...o, pixel_mode: true }))}
                    >
                      {locale === "th" ? "พิกเซล" : "Pixel"}
                    </button>
                  </div>

                  <div className="range-row">
                    <div className="range-head">
                      <label htmlFor="fit-scale">{locale === "th" ? "ขนาดภาพ" : "Scale"}</label>
                      <span className="range-val">{Math.round(traceOpts.scale * 100)}%</span>
                    </div>
                    <input
                      id="fit-scale"
                      type="range"
                      min={0.4}
                      max={1.8}
                      step={0.05}
                      value={traceOpts.scale}
                      onChange={(e) => setTraceOpts((o) => ({ ...o, scale: Number(e.target.value) }))}
                    />
                  </div>

                  <div className="range-row">
                    <div className="range-head">
                      <label htmlFor="fit-ox">{locale === "th" ? "ขยับซ้าย–ขวา" : "Offset X"}</label>
                      <span className="range-val">{traceOpts.offset_x}u</span>
                    </div>
                    <input
                      id="fit-ox"
                      type="range"
                      min={-300}
                      max={300}
                      step={10}
                      value={traceOpts.offset_x}
                      onChange={(e) => setTraceOpts((o) => ({ ...o, offset_x: Number(e.target.value) }))}
                    />
                  </div>

                  <div className="range-row">
                    <div className="range-head">
                      <label htmlFor="fit-oy">{locale === "th" ? "ขยับขึ้น–ลง" : "Offset Y"}</label>
                      <span className="range-val">{traceOpts.offset_y}u</span>
                    </div>
                    <input
                      id="fit-oy"
                      type="range"
                      min={-300}
                      max={300}
                      step={10}
                      value={traceOpts.offset_y}
                      onChange={(e) => setTraceOpts((o) => ({ ...o, offset_y: Number(e.target.value) }))}
                    />
                  </div>

                  <div className="range-row">
                    <div className="range-head">
                      <label htmlFor="fit-thr">{locale === "th" ? "ความเข้มเส้น" : "Ink Threshold"}</label>
                      <span className="range-val">{traceOpts.threshold}</span>
                    </div>
                    <input
                      id="fit-thr"
                      type="range"
                      min={50}
                      max={230}
                      step={5}
                      value={traceOpts.threshold}
                      onChange={(e) => setTraceOpts((o) => ({ ...o, threshold: Number(e.target.value) }))}
                    />
                  </div>

                  {!traceOpts.pixel_mode && (
                    <div className="range-row">
                      <div className="range-head">
                        <label htmlFor="fit-sm">{locale === "th" ? "ความเรียบโค้ง" : "Smoothness"}</label>
                        <span className="range-val">{traceOpts.smoothness.toFixed(2)}</span>
                      </div>
                      <input
                        id="fit-sm"
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={traceOpts.smoothness}
                        onChange={(e) =>
                          setTraceOpts((o) => ({ ...o, smoothness: Number(e.target.value) }))
                        }
                      />
                    </div>
                  )}
                </div>
              )}

              {glyph && (
                <div className="panel-subtle" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  <div className="field">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
                      <label
                        className="field-label"
                        htmlFor="glyph-adv"
                        title={
                          locale === "th"
                            ? "ระยะห่างก่อนขึ้นตัวอักษรถัดไป (สระ/วรรณยุกต์บนล่างควรเป็น 0)"
                            : "Horizontal advance width before the next character (0 for Thai combining marks)"
                        }
                      >
                        {dict.labels.advanceWidth}
                      </label>
                      {!selectedSlotInfo?.is_combining && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ minBlockSize: "22px", padding: "2px 8px", fontSize: "11px" }}
                          onClick={handleAutoFitWidth}
                        >
                          <Wand2 size={11} aria-hidden="true" />
                          <span>{locale === "th" ? "พอดีตัว" : "Auto-fit"}</span>
                        </button>
                      )}
                    </div>
                    <input
                      id="glyph-adv"
                      type="number"
                      className="input tnum"
                      value={glyph.advance_width}
                      onChange={(e) => {
                        manualWidthRef.current = true;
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
                {showGhost && (
                  <div className="range-row">
                    <div className="range-head">
                      <label htmlFor="ghost-op">{locale === "th" ? "ความจางไกด์" : "Opacity"}</label>
                      <span className="range-val">{Math.round(ghostOpacity * 100)}%</span>
                    </div>
                    <input
                      id="ghost-op"
                      type="range"
                      min={0.05}
                      max={0.5}
                      step={0.05}
                      value={ghostOpacity}
                      onChange={(e) => setGhostOpacity(Number(e.target.value))}
                    />
                  </div>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setSysDialogMode("ghost")}
                >
                  {ghostFontPath
                    ? locale === "th"
                      ? "เปลี่ยนฟอนต์ไกด์จาง"
                      : "Change Ghost Font"
                    : locale === "th"
                    ? "เลือกฟอนต์ไกด์จางจากเครื่อง"
                    : "Pick Ghost Font"}
                </button>
              </div>

              <div className="panel-subtle" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                <span className="field-label">{dict.labels.liveCombo}</span>
                <div
                  style={{
                    background: "#111113",
                    borderRadius: "var(--radius-sm)",
                    padding: "10px",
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
                    <span style={{ fontSize: "11.5px", color: "#a1a1aa", textAlign: "center" }}>
                      {locale === "th"
                        ? "นำเข้าภาพหรือวาดช่องนี้ก่อน เพื่อดูตัวอย่าง"
                        : "Import or draw this glyph to preview"}
                    </span>
                  )}
                </div>
                {comboPreview && coverage && coverage.thai_vowels_tones.covered === 0 && (
                  <span style={{ fontSize: "11px", color: "var(--ink-secondary)" }}>
                    {locale === "th"
                      ? "วาด/นำเข้าสระ (ิ ี ุ ู ้) เพิ่มเติมเพื่อทดสอบการซ้อนสระ"
                      : "Add Thai vowels/tones to preview character stacking."}
                  </span>
                )}
              </div>

              <div className="panel-subtle" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                {isRemovableTailSlot && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    title={
                      locale === "th"
                        ? "ลบหางล่างของ ญ หรือ ฐ อัตโนมัติเพื่อไม่ให้ชนกับสระอุ/สระอู"
                        : "Removes the lower loop of ญ/ฐ so ุ and ู fit cleanly"
                    }
                    onClick={handleStripTail}
                  >
                    <Scissors size={13} aria-hidden="true" />
                    <span>{dict.actions.stripTail}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  title={
                    locale === "th"
                      ? "สร้างชุดสระ/วรรณยุกต์เลื่อนตำแหน่ง (U+F700–U+F71A) สำหรับเกมที่ไม่รองรับ OpenType"
                      : "Generate pre-shifted PUA Thai glyphs for engines without OpenType shaping"
                  }
                  onClick={handleSyncPua}
                >
                  <Sparkles size={13} aria-hidden="true" />
                  <span>{dict.actions.syncPua}</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>

      <SystemFontDialog
        open={sysDialogMode !== null}
        locale={locale}
        preferThaiOnly
        onClose={() => setSysDialogMode(null)}
        onSelect={handleSystemFontPick}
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
