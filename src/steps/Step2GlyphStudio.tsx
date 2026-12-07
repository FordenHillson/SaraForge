import { getCurrentWebview } from "@tauri-apps/api/webview";
import { readTextFile } from "@tauri-apps/plugin-fs";
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { MIcon } from "../components/MIcon";
import { isImeComposing } from "../lib/modernDom";
import {
  api,
  pickExportDirectory,
  pickFontFile,
  pickGlyphImageOrSvg,
  pickImageFile,
} from "../lib/tauriApi";
import {
  buildBlobBrushContour,
  cameraMetrics,
  computeDefaultAnchors,
  createEllipseContour,
  createRectContour,
  drawContoursPath,
  drawPixelEllipse,
  drawPixelLine,
  drawPixelRect,
  eraseVectorAt,
  FIT_CAMERA,
  fontToScreen,
  type CanvasCamera,
  type FontBBox,
  type TransformHandle,
  getBBoxHandlePositions,
  getContoursBBox,
  hitTestContour,
  normalizeBox,
  rotateContoursAround,
  scaleContoursFromPivot,
  screenToFont,
  shiftPixelBitmap,
  snapLineEnd,
  stampPixelBrush,
  translateContours,
  zoomCameraAt,
} from "../lib/glyphGeometry";
import type { Dict, Locale } from "../i18n/useI18n";
import type {
  BridgeFormat,
  BridgeWatchStatus,
  CharacterSlotInfo,
  CoverageReport,
  EditableGlyph,
  GlyphAnchor,
  GlyphContour,
  PathPoint,
  PixelBitmap,
  PreviewRenderResult,
  SaraForgeProject,
  SlotCategory,
  SystemFontItem,
  TraceOptions,
} from "../types/project";
import { SystemFontDialog } from "../components/SystemFontDialog";
import { TemplateSheetDialog } from "../components/TemplateSheetDialog";
import {
  CanvasZoomHud,
  StudioOptionsBar,
  StudioVerticalToolRail,
  type DrawSubMode,
  type PixelTool,
  type ShapeKind,
  type VectorTool,
} from "../components/StudioToolRail";
import { GhostReferencePanel, type GhostTransform } from "../components/GhostReferencePanel";
import {
  AnchorPreviewPanel,
  drawAnchorLivePreviewOverlay,
  type AnchorTestId,
} from "../components/AnchorPreviewPanel";
import { ExternalBridgePanel } from "../components/ExternalBridgePanel";
import {
  BridgeSettingsDialog,
  loadBridgeAppConfig,
  saveBridgeAppConfig,
  type BridgeAppConfig,
} from "../components/BridgeSettingsDialog";

interface Step2GlyphStudioProps {
  project: SaraForgeProject;
  dict: Dict;
  locale: Locale;
  theme: "light" | "dark";
  coverage: CoverageReport | null;
  onChange: (p: SaraForgeProject) => void;
  onNotify: (msg: string, tone?: "info" | "error") => void;
  onGoStep: (step: number) => void;
  registerFlush: (fn: (() => Promise<SaraForgeProject | null>) | null) => void;
}

type StudioTab = "import" | "draw" | "anchor";
type InspectorTab = "props" | "bridge";

interface LoadedImageSource {
  kind: "raster" | "svg";
  path: string | null;
  base64: string | null;
  svgText: string | null;
}

interface PersistedGhostConfig {
  path: string | null;
  faceIndex: number;
  label: string | null;
  show: boolean;
  opacity: number;
  transform: GhostTransform;
}

const GHOST_CONFIG_STORAGE_KEY = "saraforge_ghost_config_v1";

function loadGhostConfig(): PersistedGhostConfig {
  const defaults: PersistedGhostConfig = {
    path: null,
    faceIndex: 0,
    label: null,
    show: true,
    opacity: 0.2,
    transform: { scale: 1, offsetX: 0, offsetY: 0 },
  };
  try {
    const raw = window.localStorage.getItem(GHOST_CONFIG_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PersistedGhostConfig>;
    return {
      path: typeof parsed.path === "string" && parsed.path ? parsed.path : null,
      faceIndex: typeof parsed.faceIndex === "number" ? parsed.faceIndex : 0,
      label: typeof parsed.label === "string" && parsed.label ? parsed.label : null,
      show: typeof parsed.show === "boolean" ? parsed.show : true,
      opacity: typeof parsed.opacity === "number" ? parsed.opacity : 0.2,
      transform:
        parsed.transform &&
        typeof parsed.transform.scale === "number" &&
        typeof parsed.transform.offsetX === "number" &&
        typeof parsed.transform.offsetY === "number"
          ? parsed.transform
          : defaults.transform,
    };
  } catch {
    return defaults;
  }
}

function saveGhostConfig(cfg: PersistedGhostConfig) {
  try {
    window.localStorage.setItem(GHOST_CONFIG_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage errors
  }
}

export function Step2GlyphStudio({
  project,
  dict,
  locale,
  theme,
  coverage,
  onChange,
  onNotify,
  onGoStep,
  registerFlush,
}: Step2GlyphStudioProps) {
  const [initialGhost] = useState<PersistedGhostConfig>(() => loadGhostConfig());
  const [categoryFilter, setCategoryFilter] = useState<SlotCategory | "all">("thai_consonants");
  const [search, setSearch] = useState("");
  const [selectedCp, setSelectedCp] = useState<number>(0x0e01); // ก
  const [customHexInput, setCustomHexInput] = useState("");

  const [glyph, setGlyph] = useState<EditableGlyph | null>(null);
  const [ghostGlyph, setGhostGlyph] = useState<EditableGlyph | null>(null);
  const [anchorPreviewGlyphs, setAnchorPreviewGlyphs] = useState<Record<number, EditableGlyph>>({});
  const [ghostFontPath, setGhostFontPath] = useState<string | null>(initialGhost.path);
  const [ghostFaceIndex, setGhostFaceIndex] = useState<number>(initialGhost.faceIndex);
  const [ghostFontLabel, setGhostFontLabel] = useState<string | null>(initialGhost.label);
  const [ghostImageUrl, setGhostImageUrl] = useState<string | null>(null);
  const [ghostImageName, setGhostImageName] = useState<string | null>(null);
  const [ghostImageLoadedTick, setGhostImageLoadedTick] = useState(0);
  const ghostImgElRef = useRef<HTMLImageElement | null>(null);
  const [showGhost, setShowGhost] = useState(initialGhost.show);
  const [ghostOpacity, setGhostOpacity] = useState(initialGhost.opacity);
  const [ghostTransform, setGhostTransform] = useState<GhostTransform>(initialGhost.transform);

  useEffect(() => {
    saveGhostConfig({
      path: ghostFontPath,
      faceIndex: ghostFaceIndex,
      label: ghostFontLabel,
      show: showGhost,
      opacity: ghostOpacity,
      transform: ghostTransform,
    });
  }, [ghostFontPath, ghostFaceIndex, ghostFontLabel, showGhost, ghostOpacity, ghostTransform]);

  const [sysDialogMode, setSysDialogMode] = useState<"ghost" | "copy_glyph" | null>(null);
  const [templateOpen, setTemplateOpen] = useState(false);

  const [studioTab, setStudioTab] = useState<StudioTab>(
    project.creation_mode === "hybrid" ? "import" : "draw"
  );
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("props");
  const [drawSubMode, setDrawSubMode] = useState<DrawSubMode>(
    project.creation_mode === "pixel" ? "pixel" : "vector"
  );
  const [pixelTool, setPixelTool] = useState<PixelTool>("brush");
  const [vectorTool, setVectorTool] = useState<VectorTool>("blob");
  const [pixelBrushSize, setPixelBrushSize] = useState<number>(1);
  const [vectorBrushRadius, setVectorBrushRadius] = useState<number>(40);
  const [shapeKind, setShapeKind] = useState<ShapeKind>("rect");
  const [shapeFilled, setShapeFilled] = useState<boolean>(true);
  const [snapGrid, setSnapGrid] = useState<boolean>(false);

  const [selectedContourIdx, setSelectedContourIdx] = useState<number | null>(null);
  const [selectedNode, setSelectedNode] = useState<{ cIdx: number; pIdx: number } | null>(null);
  const [activeAnchorName, setActiveAnchorName] = useState<string>("top");
  const [anchorTest, setAnchorTest] = useState<AnchorTestId>("ii_tho");

  // External Editor Bridge state
  const [bridgeFormat, setBridgeFormat] = useState<BridgeFormat>(
    project.creation_mode === "pixel" ? "png_pixel" : "svg"
  );
  const [bridgeStatus, setBridgeStatus] = useState<BridgeWatchStatus | null>(null);
  const [bridgeSettingsOpen, setBridgeSettingsOpen] = useState(false);
  const [bridgeApps, setBridgeApps] = useState<BridgeAppConfig>(() => loadBridgeAppConfig());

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
  const [redoStack, setRedoStack] = useState<EditableGlyph[]>([]);
  const [dragActive, setDragActive] = useState(false);

  // Camera & interactive overlay state
  const canvasWrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [viewSize, setViewSize] = useState<{ w: number; h: number }>({ w: 640, h: 520 });
  const [camera, setCamera] = useState<CanvasCamera>(FIT_CAMERA);
  const [spacePressed, setSpacePressed] = useState(false);
  const [hoverScreen, setHoverScreen] = useState<[number, number] | null>(null);
  const [rubberBandTick, setRubberBandTick] = useState(0);

  // Ref mirrors for race-free async operations
  const projectRef = useRef(project);
  projectRef.current = project;
  const glyphRef = useRef(glyph);
  glyphRef.current = glyph;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const selectedCpRef = useRef(selectedCp);
  selectedCpRef.current = selectedCp;
  const manualWidthRef = useRef(false);
  const undoStackRef = useRef(undoStack);
  undoStackRef.current = undoStack;

  // Interactive stroke/drag working refs
  const penPointsRef = useRef<PathPoint[]>([]);
  const dragState = useRef<
    | { kind: "pan"; startX: number; startY: number; origPanX: number; origPanY: number }
    | { kind: "pixel_brush"; paint: boolean }
    | { kind: "pixel_line"; c0: number; r0: number; c1: number; r1: number; paint: boolean; snap: boolean }
    | { kind: "pixel_shape"; c0: number; r0: number; c1: number; r1: number; paint: boolean; sq: boolean }
    | { kind: "pixel_move"; c0: number; r0: number; origBm: PixelBitmap }
    | { kind: "vec_blob"; pts: Array<{ x: number; y: number }> }
    | { kind: "vec_shape"; x0: number; y0: number; x1: number; y1: number; eq: boolean }
    | { kind: "vec_eraser" }
    | { kind: "vec_point"; cIdx: number; pIdx: number }
    | {
        kind: "vec_transform";
        handle: TransformHandle;
        startFx: number;
        startFy: number;
        origContours: GlyphContour[];
        bbox: FontBBox;
        targetIdx: number | null;
      }
    | { kind: "vec_pen_drag"; anchorFx: number; anchorFy: number }
    | { kind: "anchor"; name: string }
    | null
  >(null);

  useEffect(() => {
    if (project.creation_mode === "pixel") {
      setDrawSubMode("pixel");
      setStudioTab("draw");
    } else if (project.creation_mode === "vector") {
      setDrawSubMode("vector");
      setStudioTab("draw");
    }
  }, [project.creation_mode]);

  // Measure canvas container cleanly via ResizeObserver
  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0 && r.height > 0) {
        setViewSize({ w: Math.round(r.width), h: Math.round(r.height) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Load ghost custom image element when URL changes
  useEffect(() => {
    if (!ghostImageUrl) {
      ghostImgElRef.current = null;
      setGhostImageLoadedTick((t) => t + 1);
      return;
    }
    const img = new Image();
    img.onload = () => {
      ghostImgElRef.current = img;
      setGhostImageLoadedTick((t) => t + 1);
    };
    img.src = ghostImageUrl;
  }, [ghostImageUrl]);

  // Load selected glyph + optional ghost reference
  useEffect(() => {
    let cancelled = false;
    setLoadedSource(null);
    setGhostImageUrl(null);
    setGhostImageName(null);
    setSelectedContourIdx(null);
    setSelectedNode(null);
    penPointsRef.current = [];
    manualWidthRef.current = false;

    api
      .getGlyphForEdit(projectRef.current, selectedCp, ghostFontPath, ghostFaceIndex)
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
        setAnchorPreviewGlyphs(payload.anchor_preview_glyphs || {});
        setDirty(false);
        setUndoStack([]);
        setRedoStack([]);
      })
      .catch((e) => onNotify(String(e), "error"));

    return () => {
      cancelled = true;
    };
  }, [
    selectedCp,
    ghostFontPath,
    ghostFaceIndex,
    project.sources.base_font,
    project.sources.thai_font,
  ]);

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

  // Re-trace live when user adjusts Import Fit Sliders
  useEffect(() => {
    if (!loadedSource) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        let nextGlyph: EditableGlyph;
        if (loadedSource.kind === "svg" && loadedSource.svgText) {
          nextGlyph = await api.importSvgGlyphOptions(
            projectRef.current,
            selectedCp,
            loadedSource.svgText,
            traceOpts.scale,
            traceOpts.offset_x,
            traceOpts.offset_y
          );
        } else {
          nextGlyph = await api.traceImageGlyph(
            projectRef.current,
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
  }, [selectedCp]);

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

  // External Bridge live file watcher listener
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    api
      .onBridgeFileChanged(async (ev) => {
        try {
          const imported = await api.reloadBridgeFile(
            projectRef.current,
            ev.codepoint,
            ev.path,
            ev.format
          );
          if (ev.codepoint === selectedCpRef.current) {
            if (glyphRef.current) {
              setUndoStack((prev) => [...prev.slice(-29), structuredClone(glyphRef.current!)]);
              setRedoStack([]);
            }
            manualWidthRef.current = false;
            setGlyph(imported);
            setDirty(true);
          } else {
            const updated = await api.saveGlyphEdit(projectRef.current, imported, false);
            projectRef.current = updated;
            onChange(updated);
          }
          const ch = String.fromCodePoint(ev.codepoint);
          onNotify(
            locale === "th"
              ? `ซิงก์ ${ch} จากโปรแกรมภายนอกแล้ว`
              : `Synced ${ch} from external editor.`
          );
        } catch (e) {
          onNotify(String(e), "error");
        }
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, [locale]);

  // Restore active bridge status on mount
  useEffect(() => {
    api
      .getBridgeStatus()
      .then((st) => {
        if (st.active) setBridgeStatus(st);
      })
      .catch(() => {});
  }, []);

  // Native non-passive wheel listener for smooth zoom at cursor position
  const upem = project.units_per_em || 1000;
  useEffect(() => {
    const wrap = canvasWrapRef.current;
    if (!wrap) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      setCamera((cam) =>
        zoomCameraAt(cam, viewSize.w, viewSize.h, upem, cam.zoom * factor, sx, sy)
      );
    };
    wrap.addEventListener("wheel", onWheel, { passive: false });
    return () => wrap.removeEventListener("wheel", onWheel);
  }, [viewSize.w, viewSize.h, upem]);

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

  // Set sensible default anchor test when switching between consonant and combining mark
  useEffect(() => {
    if (selectedSlotInfo?.is_combining) {
      setAnchorTest("base_ko");
    } else {
      setAnchorTest("ii_tho");
    }
  }, [selectedCp, selectedSlotInfo?.is_combining]);

  const isRemovableTailSlot = useMemo(() => {
    const pb = project.thai_fix.pua_base;
    return (
      selectedCp === 0x0e0d ||
      selectedCp === 0x0e10 ||
      selectedCp === pb ||
      selectedCp === pb + 0x0f
    );
  }, [selectedCp, project.thai_fix.pua_base]);

  // Save & Auto-save helpers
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

  const pushUndo = (snapshot: EditableGlyph) => {
    setUndoStack((prev) => [...prev.slice(-29), snapshot]);
    setRedoStack([]);
  };

  const handleUndo = () => {
    if (undoStack.length === 0 || !glyph) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r.slice(-29), structuredClone(glyph)]);
    setGlyph(prev);
    setDirty(true);
  };

  const handleRedo = () => {
    if (redoStack.length === 0 || !glyph) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u.slice(-29), structuredClone(glyph)]);
    setGlyph(next);
    setDirty(true);
  };

  // Global keyboard shortcuts (Ps/Ai tools, Undo/Redo, Zoom, Space Pan, Nudge, Delete)
  useEffect(() => {
    const isTypingTarget = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName.toLowerCase();
      return tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isImeComposing(e)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (glyphRef.current) void commitGlyph(glyphRef.current);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === "y" || (e.shiftKey && e.key.toLowerCase() === "z"))
      ) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "0") {
        e.preventDefault();
        setCamera(FIT_CAMERA);
        return;
      }
      if (isTypingTarget(e.target)) return;

      if (e.code === "Space") {
        e.preventDefault();
        setSpacePressed(true);
        return;
      }

      const k = e.key.toLowerCase();
      if (studioTab === "draw") {
        if (k === "[") {
          if (drawSubMode === "pixel") setPixelBrushSize((s) => Math.max(1, s - 1));
          else setVectorBrushRadius((r) => Math.max(15, r - 5));
          return;
        }
        if (k === "]") {
          if (drawSubMode === "pixel") setPixelBrushSize((s) => Math.min(4, s + 1));
          else setVectorBrushRadius((r) => Math.min(120, r + 5));
          return;
        }
        if (!e.ctrlKey && !e.metaKey && !e.altKey) {
          if (drawSubMode === "pixel") {
            if (k === "b") setPixelTool("brush");
            else if (k === "e") setPixelTool("eraser");
            else if (k === "l") setPixelTool("line");
            else if (k === "u") setPixelTool("shape");
            else if (k === "g") setPixelTool("fill");
            else if (k === "v") setPixelTool("move");
            else if (k === "h") setPixelTool("hand");
          } else {
            if (k === "v") setVectorTool("select");
            else if (k === "a") setVectorTool("node");
            else if (k === "b") setVectorTool("blob");
            else if (k === "p") setVectorTool("pen");
            else if (k === "u") setVectorTool("shape");
            else if (k === "e") setVectorTool("eraser");
            else if (k === "h") setVectorTool("hand");
          }
        }

        // Delete selected contour or node
        if ((e.key === "Delete" || e.key === "Backspace") && drawSubMode === "vector" && glyphRef.current) {
          if (vectorTool === "node" && selectedNode) {
            e.preventDefault();
            pushUndo(structuredClone(glyphRef.current));
            const nextContours = glyphRef.current.contours
              .map((c, ci) =>
                ci === selectedNode.cIdx
                  ? { points: c.points.filter((_, pi) => pi !== selectedNode.pIdx) }
                  : c
              )
              .filter((c) => c.points.length >= 3);
            setSelectedNode(null);
            setGlyph({ ...glyphRef.current, contours: nextContours, origin: "vector_drawn" });
            setDirty(true);
            return;
          }
          if (vectorTool === "select" && selectedContourIdx !== null) {
            e.preventDefault();
            pushUndo(structuredClone(glyphRef.current));
            const nextContours = glyphRef.current.contours.filter(
              (_, ci) => ci !== selectedContourIdx
            );
            setSelectedContourIdx(null);
            setGlyph({ ...glyphRef.current, contours: nextContours, origin: "vector_drawn" });
            setDirty(true);
            return;
          }
        }

        // Enter/Escape completes active Pen path
        if ((e.key === "Enter" || e.key === "Escape") && vectorTool === "pen" && penPointsRef.current.length > 0) {
          e.preventDefault();
          if (e.key === "Enter" && penPointsRef.current.length >= 3 && glyphRef.current) {
            pushUndo(structuredClone(glyphRef.current));
            const newC: GlyphContour = { points: [...penPointsRef.current] };
            const nextContours = [...glyphRef.current.contours, newC];
            setSelectedContourIdx(nextContours.length - 1);
            setGlyph({ ...glyphRef.current, contours: nextContours, origin: "vector_drawn" });
            setDirty(true);
          }
          penPointsRef.current = [];
          setRubberBandTick((t) => t + 1);
          return;
        }

        // Arrow nudge
        if (
          glyphRef.current &&
          ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)
        ) {
          e.preventDefault();
          const dxSign = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          const dySign = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
          if (drawSubMode === "pixel" && glyphRef.current.pixel_bitmap) {
            pushUndo(structuredClone(glyphRef.current));
            const shifted = shiftPixelBitmap(glyphRef.current.pixel_bitmap, dxSign, -dySign);
            setGlyph({ ...glyphRef.current, pixel_bitmap: shifted, origin: "pixel_drawn" });
            setDirty(true);
          } else if (drawSubMode === "vector" && glyphRef.current.contours.length > 0) {
            pushUndo(structuredClone(glyphRef.current));
            const step = e.shiftKey ? 40 : 10;
            const nextContours = translateContours(
              glyphRef.current.contours,
              selectedContourIdx,
              dxSign * step,
              dySign * step
            );
            setGlyph({ ...glyphRef.current, contours: nextContours, origin: "vector_drawn" });
            setDirty(true);
          }
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePressed(false);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [
    glyph,
    undoStack,
    redoStack,
    studioTab,
    drawSubMode,
    vectorTool,
    selectedContourIdx,
    selectedNode,
  ]);

  // Main HiDPI Canvas Renderer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !glyph) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const { w: vw, h: vh } = viewSize;
    const targetW = Math.max(1, Math.round(vw * dpr));
    const targetH = Math.max(1, Math.round(vh * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const isDark = theme === "dark";

    ctx.clearRect(0, 0, vw, vh);
    ctx.fillStyle = isDark ? "#111113" : "#ffffff";
    ctx.fillRect(0, 0, vw, vh);

    const { fontScale, originX, baselineY } = cameraMetrics(camera, vw, vh, upem);
    const mapPt = (fx: number, fy: number): [number, number] => [
      originX + fx * fontScale,
      baselineY - fy * fontScale,
    ];

    const gh = Math.max(1, project.pixel_grid.height);
    const gw = Math.max(1, project.pixel_grid.width);
    const gridToFontY = (row: number) => ((project.pixel_grid.baseline_row - row) / gh) * upem;
    const isPixelView = studioTab === "draw" && drawSubMode === "pixel";
    const activeBoxWidthUnits = isPixelView ? (gw / gh) * upem : upem * 0.72;
    const targetCapUnits = Math.max(100, gridToFontY(project.pixel_grid.consonant_top_row));

    // Typography Guide Lines
    const guides: Array<{ label: string; fy: number; color: string; dash: number[] }> = [
      { label: "Tone", fy: gridToFontY(project.pixel_grid.tone_row), color: "#de1d8d", dash: [4, 4] },
      { label: "Vowel+", fy: gridToFontY(project.pixel_grid.upper_vowel_row), color: "#de1d8d", dash: [2, 4] },
      { label: "ก Cap", fy: targetCapUnits, color: isDark ? "#3f3f46" : "#d4d4d8", dash: [] },
      { label: "Base", fy: 0, color: "#0a72ef", dash: [] },
      { label: "Vowel-", fy: gridToFontY(project.pixel_grid.descender_row), color: "#de1d8d", dash: [4, 4] },
    ];
    ctx.font = "11px Geist Mono, monospace";
    for (const g of guides) {
      const [, cy] = mapPt(0, g.fy);
      ctx.save();
      ctx.strokeStyle = g.color;
      ctx.lineWidth = 1;
      ctx.setLineDash(g.dash);
      ctx.beginPath();
      ctx.moveTo(0, Math.round(cy) + 0.5);
      ctx.lineTo(vw, Math.round(cy) + 0.5);
      ctx.stroke();
      ctx.fillStyle = g.color;
      ctx.fillText(g.label, 10, cy - 4);
      ctx.restore();
    }

    // X=0 & Advance Width vertical guides
    const [x0] = mapPt(0, 0);
    const [advX] = mapPt(glyph.advance_width, 0);
    ctx.save();
    ctx.strokeStyle = isDark ? "rgba(255,255,255,0.16)" : "rgba(0,0,0,0.14)";
    ctx.beginPath();
    ctx.moveTo(x0, 0);
    ctx.lineTo(x0, vh);
    ctx.moveTo(advX, 0);
    ctx.lineTo(advX, vh);
    ctx.stroke();
    ctx.restore();

    // Ghost Overlay (Custom Font File / Windows Font / Custom Reference Image)
    if (showGhost && ghostOpacity > 0) {
      if (ghostImgElRef.current) {
        const imgEl = ghostImgElRef.current;
        const aspect = imgEl.naturalWidth / Math.max(1, imgEl.naturalHeight);
        const drawH = targetCapUnits * 1.15 * ghostTransform.scale * fontScale;
        const drawW = drawH * aspect;
        const [cx, baseScreenY] = mapPt(
          activeBoxWidthUnits * 0.5 + ghostTransform.offsetX,
          ghostTransform.offsetY
        );
        ctx.save();
        ctx.globalAlpha = ghostOpacity;
        ctx.drawImage(imgEl, cx - drawW * 0.5, baseScreenY - drawH, drawW, drawH);
        ctx.restore();
      } else if (ghostGlyph && ghostGlyph.contours.length > 0) {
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
        const baseFit =
          isPixelView && !selectedSlotInfo?.is_combining
            ? Math.min((activeBoxWidthUnits * 0.8) / ghostW, targetCapUnits / ghostH)
            : 1.0;
        const totalScale = baseFit * ghostTransform.scale;
        const shiftX =
          (Number.isFinite(minX)
            ? activeBoxWidthUnits * 0.5 - ((minX + maxX) * 0.5) * totalScale
            : activeBoxWidthUnits * 0.25) + ghostTransform.offsetX;

        ctx.save();
        ctx.fillStyle = `rgba(10, 114, 239, ${ghostOpacity.toFixed(2)})`;
        drawContoursPath(ctx, ghostGlyph.contours, (fx, fy) =>
          mapPt(fx * totalScale + shiftX, fy * totalScale + ghostTransform.offsetY)
        );
        ctx.fill("nonzero");
        ctx.restore();
      } else if (selectedSlotInfo) {
        ctx.save();
        ctx.fillStyle = isDark
          ? `rgba(255, 255, 255, ${ghostOpacity.toFixed(2)})`
          : `rgba(23, 23, 23, ${ghostOpacity.toFixed(2)})`;
        const pxSize = Math.round(targetCapUnits * 1.48 * ghostTransform.scale * fontScale);
        ctx.font = `${pxSize}px "IBM Plex Sans Thai", sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "alphabetic";
        const [gx, gy] = mapPt(
          activeBoxWidthUnits * 0.5 + ghostTransform.offsetX,
          ghostTransform.offsetY
        );
        const text = selectedSlotInfo.is_combining
          ? `อ${selectedSlotInfo.display_char}`
          : selectedSlotInfo.display_char;
        ctx.fillText(text, gx, gy);
        ctx.restore();
      }
    }

    // Glyph Geometry (Pixel Grid vs Vector Contours)
    if (isPixelView) {
      const bm: PixelBitmap = glyph.pixel_bitmap || {
        width: gw,
        height: gh,
        cells: new Array(gw * gh).fill(false),
      };
      const cellPx = (upem / gh) * fontScale;
      const gridLeft = originX;
      const gridTop = baselineY - project.pixel_grid.baseline_row * cellPx;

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

      // Live Pixel Line / Shape Rubber-Band Preview
      const st = dragState.current;
      if (st && (st.kind === "pixel_line" || st.kind === "pixel_shape")) {
        const prevBm: PixelBitmap = { width: bm.width, height: bm.height, cells: new Array(bm.width * bm.height).fill(false) };
        if (st.kind === "pixel_line") {
          const [ec, er] = snapLineEnd(st.c0, st.r0, st.c1, st.r1, st.snap);
          drawPixelLine(prevBm, st.c0, st.r0, ec, er, pixelBrushSize, true);
        } else {
          if (shapeKind === "rect") drawPixelRect(prevBm, st.c0, st.r0, st.c1, st.r1, shapeFilled, true, st.sq);
          else drawPixelEllipse(prevBm, st.c0, st.r0, st.c1, st.r1, shapeFilled, true, st.sq);
        }
        ctx.save();
        ctx.fillStyle = st.paint ? "rgba(10, 114, 239, 0.45)" : "rgba(255, 91, 79, 0.45)";
        for (let r = 0; r < prevBm.height; r++) {
          for (let c = 0; c < prevBm.width; c++) {
            if (prevBm.cells[r * prevBm.width + c]) {
              ctx.fillRect(gridLeft + c * cellPx, gridTop + r * cellPx, cellPx, cellPx);
            }
          }
        }
        ctx.restore();
      }

      // Pixel Brush Hover Footprint Preview
      if (hoverScreen && (pixelTool === "brush" || pixelTool === "eraser")) {
        const col = Math.floor((hoverScreen[0] - gridLeft) / cellPx);
        const row = Math.floor((hoverScreen[1] - gridTop) / cellPx);
        if (col >= 0 && row >= 0 && col < gw && row < gh) {
          const r0 = Math.floor((pixelBrushSize - 1) / 2);
          ctx.save();
          ctx.strokeStyle = pixelTool === "eraser" ? "#ff5b4f" : "#0a72ef";
          ctx.lineWidth = 1.5;
          ctx.strokeRect(
            gridLeft + (col - r0) * cellPx + 0.5,
            gridTop + (row - r0) * cellPx + 0.5,
            pixelBrushSize * cellPx,
            pixelBrushSize * cellPx
          );
          ctx.restore();
        }
      }
    } else {
      if (glyph.contours.length > 0) {
        ctx.save();
        ctx.fillStyle = isDark ? "rgba(237, 237, 237, 0.88)" : "rgba(23, 23, 23, 0.88)";
        drawContoursPath(ctx, glyph.contours, mapPt);
        ctx.fill("nonzero");
        ctx.strokeStyle = "#0a72ef";
        ctx.lineWidth = 1.25;
        ctx.stroke();
        ctx.restore();
      }

      if (studioTab === "draw" && drawSubMode === "vector") {
        // Direct Select Nodes & Tangent Handles (A / P)
        if (vectorTool === "node" || vectorTool === "pen") {
          glyph.contours.forEach((contour, cIdx) => {
            const pts = contour.points;
            pts.forEach((pt, pIdx) => {
              const [cx, cy] = mapPt(pt.x, pt.y);
              if (!pt.on_curve && pts.length > 1) {
                const prev = pts[(pIdx - 1 + pts.length) % pts.length];
                const [px, py] = mapPt(prev.x, prev.y);
                ctx.save();
                ctx.strokeStyle = "rgba(222, 29, 141, 0.5)";
                ctx.setLineDash([2, 2]);
                ctx.beginPath();
                ctx.moveTo(px, py);
                ctx.lineTo(cx, cy);
                ctx.stroke();
                ctx.restore();
              }
              const isSelNode = selectedNode?.cIdx === cIdx && selectedNode?.pIdx === pIdx;
              ctx.save();
              ctx.fillStyle = pt.on_curve
                ? isSelNode
                  ? "#ff5b4f"
                  : cIdx === selectedContourIdx
                  ? "#0a72ef"
                  : "#171717"
                : "#de1d8d";
              ctx.strokeStyle = "#ffffff";
              ctx.lineWidth = 1.5;
              if (pt.on_curve) {
                ctx.fillRect(cx - 4.5, cy - 4.5, 9, 9);
                ctx.strokeRect(cx - 4.5, cy - 4.5, 9, 9);
              } else {
                ctx.beginPath();
                ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke();
              }
              ctx.restore();
            });
          });
        }

        // Illustrator Transform Bounding Box 8 Handles + Rotate (V)
        if (vectorTool === "select") {
          const bbox = getContoursBBox(glyph.contours, selectedContourIdx);
          if (bbox) {
            const [bx0, by0] = mapPt(bbox.minX, bbox.maxY);
            const [bx1, by1] = mapPt(bbox.maxX, bbox.minY);
            const handles = getBBoxHandlePositions(bbox);
            const [topMidX, topMidY] = mapPt(bbox.cx, bbox.maxY);
            const [rotX, rotY] = mapPt(handles.rotate[0], handles.rotate[1]);

            ctx.save();
            ctx.strokeStyle = "#0a72ef";
            ctx.lineWidth = 1.25;
            ctx.setLineDash([4, 3]);
            ctx.strokeRect(bx0, by0, bx1 - bx0, by1 - by0);
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.moveTo(topMidX, topMidY);
            ctx.lineTo(rotX, rotY);
            ctx.stroke();

            for (const [key, [hx, hy]] of Object.entries(handles)) {
              const [sx, sy] = mapPt(hx, hy);
              ctx.fillStyle = key === "rotate" ? "#de1d8d" : "#ffffff";
              ctx.strokeStyle = key === "rotate" ? "#ffffff" : "#0a72ef";
              ctx.lineWidth = 1.5;
              if (key === "rotate") {
                ctx.beginPath();
                ctx.arc(sx, sy, 5, 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke();
              } else {
                ctx.fillRect(sx - 4, sy - 4, 8, 8);
                ctx.strokeRect(sx - 4, sy - 4, 8, 8);
              }
            }
            ctx.restore();
          }
        }

        // Active Blob Brush Live Preview
        const st = dragState.current;
        if (st?.kind === "vec_blob" && st.pts.length > 0) {
          ctx.save();
          ctx.strokeStyle = "rgba(10, 114, 239, 0.55)";
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          ctx.lineWidth = Math.max(2, vectorBrushRadius * 2 * fontScale);
          ctx.beginPath();
          const [sx0, sy0] = mapPt(st.pts[0].x, st.pts[0].y);
          ctx.moveTo(sx0, sy0);
          for (let i = 1; i < st.pts.length; i++) {
            const [sx, sy] = mapPt(st.pts[i].x, st.pts[i].y);
            ctx.lineTo(sx, sy);
          }
          ctx.stroke();
          ctx.restore();
        }

        // Active Vector Shape Live Preview
        if (st?.kind === "vec_shape") {
          const [nx0, ny0, nx1, ny1] = normalizeBox(st.x0, st.y0, st.x1, st.y1, st.eq);
          const previewC =
            shapeKind === "rect"
              ? createRectContour(nx0, ny0, nx1, ny1)
              : createEllipseContour(nx0, ny0, nx1, ny1);
          ctx.save();
          ctx.strokeStyle = "#0a72ef";
          ctx.fillStyle = "rgba(10, 114, 239, 0.18)";
          drawContoursPath(ctx, [previewC], mapPt);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }

        // Active Pen Open Path Preview
        if (vectorTool === "pen" && penPointsRef.current.length > 0) {
          ctx.save();
          ctx.strokeStyle = "#0a72ef";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          const p0 = penPointsRef.current[0];
          const [s0x, s0y] = mapPt(p0.x, p0.y);
          ctx.moveTo(s0x, s0y);
          for (let i = 1; i < penPointsRef.current.length; i++) {
            const p = penPointsRef.current[i];
            if (p.on_curve) {
              const [sx, sy] = mapPt(p.x, p.y);
              ctx.lineTo(sx, sy);
            } else if (i + 1 < penPointsRef.current.length) {
              const n = penPointsRef.current[i + 1];
              const [cx, cy] = mapPt(p.x, p.y);
              const [nx, ny] = mapPt(n.x, n.y);
              ctx.quadraticCurveTo(cx, cy, nx, ny);
              i++;
            }
          }
          if (hoverScreen) {
            ctx.lineTo(hoverScreen[0], hoverScreen[1]);
          }
          ctx.stroke();
          for (const p of penPointsRef.current) {
            const [px, py] = mapPt(p.x, p.y);
            ctx.fillStyle = p.on_curve ? "#0a72ef" : "#de1d8d";
            ctx.fillRect(px - 4, py - 4, 8, 8);
          }
          ctx.restore();
        }

        // Vector Brush / Eraser Cursor Ring
        if (hoverScreen && (vectorTool === "blob" || vectorTool === "eraser")) {
          ctx.save();
          ctx.strokeStyle = vectorTool === "eraser" ? "#ff5b4f" : "#0a72ef";
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.arc(hoverScreen[0], hoverScreen[1], Math.max(4, vectorBrushRadius * fontScale), 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // Anchor Pins & Live Thai Sample Overlay (ONLY visible when Anchor tab is active!)
    if (studioTab === "anchor") {
      drawAnchorLivePreviewOverlay(
        ctx,
        glyph,
        upem,
        fontScale,
        mapPt,
        anchorTest,
        selectedSlotInfo?.display_char || "ก",
        Boolean(selectedSlotInfo?.is_combining),
        anchorPreviewGlyphs
      );

      glyph.anchors.forEach((a) => {
        const [ax, ay] = mapPt(a.x, a.y);
        const pinColor =
          a.name === "tone"
            ? isDark
              ? "#f472b6"
              : "#de1d8d"
            : a.name === "bottom"
            ? isDark
              ? "#34d399"
              : "#059669"
            : isDark
            ? "#3b82f6"
            : "#0a72ef";
        ctx.save();
        ctx.fillStyle = pinColor;
        ctx.beginPath();
        ctx.arc(ax, ay, a.name === activeAnchorName ? 8 : 6.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = a.name === activeAnchorName ? 2 : 1.5;
        ctx.stroke();
        ctx.fillStyle = isDark ? "#ededed" : "#171717";
        ctx.font = "11px Geist Mono, monospace";
        ctx.fillText(`@${a.name}`, ax + 10, ay + 4);
        ctx.restore();
      });
    }
  }, [
    theme,
    glyph,
    ghostGlyph,
    anchorPreviewGlyphs,
    ghostImageLoadedTick,
    showGhost,
    ghostOpacity,
    ghostTransform,
    studioTab,
    drawSubMode,
    pixelTool,
    vectorTool,
    pixelBrushSize,
    vectorBrushRadius,
    shapeKind,
    shapeFilled,
    selectedContourIdx,
    selectedNode,
    activeAnchorName,
    anchorTest,
    project.pixel_grid,
    upem,
    viewSize,
    camera,
    hoverScreen,
    rubberBandTick,
    selectedSlotInfo,
  ]);

  // Helper: map screen pointer coords to canvas local CSS px
  const getCanvasScreenPos = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const rect = e.currentTarget.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  };

  const getPixelCellAt = (sx: number, sy: number): [number, number] => {
    const gh = Math.max(1, project.pixel_grid.height);
    const { fontScale, originX, baselineY } = cameraMetrics(camera, viewSize.w, viewSize.h, upem);
    const cellPx = (upem / gh) * fontScale;
    const gridLeft = originX;
    const gridTop = baselineY - project.pixel_grid.baseline_row * cellPx;
    return [Math.floor((sx - gridLeft) / cellPx), Math.floor((sy - gridTop) / cellPx)];
  };

  const snapCoord = (v: number) => (snapGrid ? Math.round(v / 10) * 10 : Math.round(v));

  const paintPixelAt = (sx: number, sy: number, paintVal: boolean) => {
    if (!glyph) return;
    const gw = project.pixel_grid.width;
    const gh = project.pixel_grid.height;
    const [col, row] = getPixelCellAt(sx, sy);
    if (col < 0 || row < 0 || col >= gw || row >= gh) return;
    const bm: PixelBitmap = glyph.pixel_bitmap
      ? { ...glyph.pixel_bitmap, cells: [...glyph.pixel_bitmap.cells] }
      : { width: gw, height: gh, cells: new Array(gw * gh).fill(false) };
    if (stampPixelBrush(bm, col, row, pixelBrushSize, paintVal)) {
      setGlyph({ ...glyph, pixel_bitmap: bm, origin: "pixel_drawn" });
      setDirty(true);
    }
  };

  const floodFillAt = (sx: number, sy: number) => {
    if (!glyph) return;
    const gw = project.pixel_grid.width;
    const gh = project.pixel_grid.height;
    const [col, row] = getPixelCellAt(sx, sy);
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

  // Pointer Interaction Handlers
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!glyph) return;
    const [sx, sy] = getCanvasScreenPos(e);
    e.currentTarget.setPointerCapture(e.pointerId);

    // Pan with Middle Mouse, Spacebar, or Hand tool
    const isHandMode =
      e.button === 1 ||
      spacePressed ||
      (studioTab === "draw" && drawSubMode === "pixel" && pixelTool === "hand") ||
      (studioTab === "draw" && drawSubMode === "vector" && vectorTool === "hand");
    if (isHandMode) {
      setIsPointerActive(true);
      dragState.current = {
        kind: "pan",
        startX: sx,
        startY: sy,
        origPanX: camera.panX,
        origPanY: camera.panY,
      };
      return;
    }

    if (studioTab === "import") return;
    setIsPointerActive(true);

    // Anchor Tab: drag existing pin or place active pin
    if (studioTab === "anchor") {
      pushUndo(structuredClone(glyph));
      const [fx, fy] = screenToFont(camera, viewSize.w, viewSize.h, upem, sx, sy);
      for (const a of glyph.anchors) {
        const [ax, ay] = fontToScreen(camera, viewSize.w, viewSize.h, upem, a.x, a.y);
        if (Math.hypot(ax - sx, ay - sy) <= 12) {
          setActiveAnchorName(a.name);
          dragState.current = { kind: "anchor", name: a.name };
          return;
        }
      }
      const nextAnchors: GlyphAnchor[] = [...glyph.anchors];
      const existingIdx = nextAnchors.findIndex((a) => a.name === activeAnchorName);
      const updated: GlyphAnchor = { name: activeAnchorName, x: Math.round(fx), y: Math.round(fy) };
      if (existingIdx >= 0) nextAnchors[existingIdx] = updated;
      else nextAnchors.push(updated);
      setGlyph({ ...glyph, anchors: nextAnchors });
      setDirty(true);
      dragState.current = { kind: "anchor", name: activeAnchorName };
      return;
    }

    // Pixel Mode Tools
    if (drawSubMode === "pixel") {
      pushUndo(structuredClone(glyph));
      const [col, row] = getPixelCellAt(sx, sy);
      const paint = e.button !== 2 && pixelTool !== "eraser";
      if (pixelTool === "fill") {
        floodFillAt(sx, sy);
        return;
      }
      if (pixelTool === "brush" || pixelTool === "eraser") {
        dragState.current = { kind: "pixel_brush", paint };
        paintPixelAt(sx, sy, paint);
        return;
      }
      if (pixelTool === "line") {
        dragState.current = {
          kind: "pixel_line",
          c0: col,
          r0: row,
          c1: col,
          r1: row,
          paint: e.button !== 2,
          snap: e.shiftKey,
        };
        setRubberBandTick((t) => t + 1);
        return;
      }
      if (pixelTool === "shape") {
        dragState.current = {
          kind: "pixel_shape",
          c0: col,
          r0: row,
          c1: col,
          r1: row,
          paint: e.button !== 2,
          sq: e.shiftKey,
        };
        setRubberBandTick((t) => t + 1);
        return;
      }
      if (pixelTool === "move") {
        const gw = project.pixel_grid.width;
        const gh = project.pixel_grid.height;
        const origBm: PixelBitmap = glyph.pixel_bitmap
          ? structuredClone(glyph.pixel_bitmap)
          : { width: gw, height: gh, cells: new Array(gw * gh).fill(false) };
        dragState.current = { kind: "pixel_move", c0: col, r0: row, origBm };
        return;
      }
      return;
    }

    // Vector Mode Tools
    const [rawFx, rawFy] = screenToFont(camera, viewSize.w, viewSize.h, upem, sx, sy);
    const fx = snapCoord(rawFx);
    const fy = snapCoord(rawFy);
    const { fontScale } = cameraMetrics(camera, viewSize.w, viewSize.h, upem);

    if (vectorTool === "blob") {
      pushUndo(structuredClone(glyph));
      dragState.current = { kind: "vec_blob", pts: [{ x: fx, y: fy }] };
      setRubberBandTick((t) => t + 1);
      return;
    }

    if (vectorTool === "shape") {
      pushUndo(structuredClone(glyph));
      dragState.current = { kind: "vec_shape", x0: fx, y0: fy, x1: fx, y1: fy, eq: e.shiftKey };
      setRubberBandTick((t) => t + 1);
      return;
    }

    if (vectorTool === "eraser") {
      pushUndo(structuredClone(glyph));
      dragState.current = { kind: "vec_eraser" };
      const nextContours = eraseVectorAt(glyph.contours, fx, fy, vectorBrushRadius);
      setGlyph({ ...glyph, contours: nextContours, origin: "vector_drawn" });
      setDirty(true);
      return;
    }

    if (vectorTool === "node") {
      for (let cIdx = 0; cIdx < glyph.contours.length; cIdx++) {
        const pts = glyph.contours[cIdx].points;
        for (let pIdx = 0; pIdx < pts.length; pIdx++) {
          const [px, py] = fontToScreen(camera, viewSize.w, viewSize.h, upem, pts[pIdx].x, pts[pIdx].y);
          if (Math.hypot(px - sx, py - sy) <= 10) {
            pushUndo(structuredClone(glyph));
            setSelectedContourIdx(cIdx);
            setSelectedNode({ cIdx, pIdx });
            dragState.current = { kind: "vec_point", cIdx, pIdx };
            return;
          }
        }
      }
      const hitIdx = hitTestContour(glyph.contours, rawFx, rawFy, 14 / fontScale);
      setSelectedContourIdx(hitIdx);
      setSelectedNode(null);
      return;
    }

    if (vectorTool === "select") {
      const bbox = getContoursBBox(glyph.contours, selectedContourIdx);
      if (bbox) {
        const handles = getBBoxHandlePositions(bbox);
        for (const [key, [hx, hy]] of Object.entries(handles)) {
          const [hsx, hsy] = fontToScreen(camera, viewSize.w, viewSize.h, upem, hx, hy);
          if (Math.hypot(hsx - sx, hsy - sy) <= 10) {
            pushUndo(structuredClone(glyph));
            dragState.current = {
              kind: "vec_transform",
              handle: key as TransformHandle,
              startFx: rawFx,
              startFy: rawFy,
              origContours: structuredClone(glyph.contours),
              bbox,
              targetIdx: selectedContourIdx,
            };
            return;
          }
        }
      }
      const hitIdx = hitTestContour(glyph.contours, rawFx, rawFy, 12 / fontScale);
      if (hitIdx !== null) {
        const nextTarget = selectedContourIdx === null ? null : hitIdx;
        if (selectedContourIdx !== null && selectedContourIdx !== hitIdx) {
          setSelectedContourIdx(hitIdx);
        }
        const activeBbox = getContoursBBox(glyph.contours, nextTarget);
        if (activeBbox) {
          pushUndo(structuredClone(glyph));
          dragState.current = {
            kind: "vec_transform",
            handle: "move",
            startFx: rawFx,
            startFy: rawFy,
            origContours: structuredClone(glyph.contours),
            bbox: activeBbox,
            targetIdx: nextTarget,
          };
        }
      } else {
        setSelectedContourIdx(null);
      }
      return;
    }

    if (vectorTool === "pen") {
      // Close path if clicking near first point
      if (penPointsRef.current.length >= 3) {
        const first = penPointsRef.current[0];
        const [fpx, fpy] = fontToScreen(camera, viewSize.w, viewSize.h, upem, first.x, first.y);
        if (Math.hypot(fpx - sx, fpy - sy) <= 12) {
          pushUndo(structuredClone(glyph));
          const closed: GlyphContour = { points: [...penPointsRef.current] };
          const nextContours = [...glyph.contours, closed];
          penPointsRef.current = [];
          setSelectedContourIdx(nextContours.length - 1);
          setGlyph({ ...glyph, contours: nextContours, origin: "vector_drawn" });
          setDirty(true);
          return;
        }
      }
      penPointsRef.current = [...penPointsRef.current, { x: fx, y: fy, on_curve: true }];
      dragState.current = { kind: "vec_pen_drag", anchorFx: fx, anchorFy: fy };
      setRubberBandTick((t) => t + 1);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const [sx, sy] = getCanvasScreenPos(e);
    setHoverScreen([sx, sy]);
    const st = dragState.current;
    if (!st || !glyph) return;

    if (st.kind === "pan") {
      setCamera((c) => ({
        ...c,
        panX: st.origPanX + (sx - st.startX),
        panY: st.origPanY + (sy - st.startY),
      }));
      return;
    }

    if (st.kind === "pixel_brush") {
      paintPixelAt(sx, sy, st.paint);
      return;
    }

    if (st.kind === "pixel_line") {
      const [col, row] = getPixelCellAt(sx, sy);
      st.c1 = col;
      st.r1 = row;
      st.snap = e.shiftKey;
      setRubberBandTick((t) => t + 1);
      return;
    }

    if (st.kind === "pixel_shape") {
      const [col, row] = getPixelCellAt(sx, sy);
      st.c1 = col;
      st.r1 = row;
      st.sq = e.shiftKey;
      setRubberBandTick((t) => t + 1);
      return;
    }

    if (st.kind === "pixel_move") {
      const [col, row] = getPixelCellAt(sx, sy);
      const shifted = shiftPixelBitmap(st.origBm, col - st.c0, row - st.r0);
      setGlyph({ ...glyph, pixel_bitmap: shifted, origin: "pixel_drawn" });
      setDirty(true);
      return;
    }

    const [rawFx, rawFy] = screenToFont(camera, viewSize.w, viewSize.h, upem, sx, sy);
    const fx = snapCoord(rawFx);
    const fy = snapCoord(rawFy);

    if (st.kind === "anchor") {
      const nextAnchors = glyph.anchors.map((a) =>
        a.name === st.name ? { ...a, x: Math.round(fx), y: Math.round(fy) } : a
      );
      setGlyph({ ...glyph, anchors: nextAnchors });
      setDirty(true);
      return;
    }

    if (st.kind === "vec_blob") {
      st.pts.push({ x: fx, y: fy });
      setRubberBandTick((t) => t + 1);
      return;
    }

    if (st.kind === "vec_shape") {
      st.x1 = fx;
      st.y1 = fy;
      st.eq = e.shiftKey;
      setRubberBandTick((t) => t + 1);
      return;
    }

    if (st.kind === "vec_eraser") {
      const nextContours = eraseVectorAt(glyph.contours, fx, fy, vectorBrushRadius);
      if (nextContours.length !== glyph.contours.length) {
        setGlyph({ ...glyph, contours: nextContours, origin: "vector_drawn" });
        setDirty(true);
      }
      return;
    }

    if (st.kind === "vec_point") {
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
      return;
    }

    if (st.kind === "vec_transform") {
      const dx = rawFx - st.startFx;
      const dy = rawFy - st.startFy;
      const b = st.bbox;
      if (st.handle === "move") {
        const next = translateContours(st.origContours, st.targetIdx, dx, dy);
        setGlyph({ ...glyph, contours: next, origin: "vector_drawn" });
        setDirty(true);
        return;
      }
      if (st.handle === "rotate") {
        const a0 = Math.atan2(st.startFy - b.cy, st.startFx - b.cx);
        const a1 = Math.atan2(rawFy - b.cy, rawFx - b.cx);
        const next = rotateContoursAround(st.origContours, st.targetIdx, b.cx, b.cy, a1 - a0);
        setGlyph({ ...glyph, contours: next, origin: "vector_drawn" });
        setDirty(true);
        return;
      }
      const pivotX = st.handle.includes("w") ? b.maxX : st.handle.includes("e") ? b.minX : b.cx;
      const pivotY = st.handle.includes("s") ? b.maxY : st.handle.includes("n") ? b.minY : b.cy;
      let sxScale = 1;
      let syScale = 1;
      if (st.handle.includes("e")) sxScale = (rawFx - b.minX) / b.w;
      if (st.handle.includes("w")) sxScale = (b.maxX - rawFx) / b.w;
      if (st.handle.includes("n")) syScale = (rawFy - b.minY) / b.h;
      if (st.handle.includes("s")) syScale = (b.maxY - rawFy) / b.h;
      sxScale = Math.max(0.08, Math.min(8, sxScale));
      syScale = Math.max(0.08, Math.min(8, syScale));
      if (e.shiftKey && ["nw", "ne", "se", "sw"].includes(st.handle)) {
        const uni = Math.max(sxScale, syScale);
        sxScale = uni;
        syScale = uni;
      }
      const next = scaleContoursFromPivot(
        st.origContours,
        st.targetIdx,
        pivotX,
        pivotY,
        sxScale,
        syScale
      );
      setGlyph({ ...glyph, contours: next, origin: "vector_drawn" });
      setDirty(true);
      return;
    }

    if (st.kind === "vec_pen_drag" && penPointsRef.current.length >= 2) {
      const dist = Math.hypot(rawFx - st.anchorFx, rawFy - st.anchorFy);
      if (dist > 18) {
        const lastIdx = penPointsRef.current.length - 1;
        // Convert the incoming segment control point by pulling symmetrical Bézier handle
        const ctrlX = Math.round(st.anchorFx - (rawFx - st.anchorFx));
        const ctrlY = Math.round(st.anchorFy - (rawFy - st.anchorFy));
        const prev = penPointsRef.current[lastIdx - 1];
        if (prev.on_curve) {
          penPointsRef.current.splice(lastIdx, 0, { x: ctrlX, y: ctrlY, on_curve: false });
          setRubberBandTick((t) => t + 1);
        } else {
          penPointsRef.current[lastIdx - 1] = { x: ctrlX, y: ctrlY, on_curve: false };
          setRubberBandTick((t) => t + 1);
        }
      }
    }
  };

  const handlePointerUp = () => {
    const st = dragState.current;
    dragState.current = null;
    setIsPointerActive(false);
    if (!st || !glyph) return;

    if (st.kind === "pixel_line") {
      const gw = project.pixel_grid.width;
      const gh = project.pixel_grid.height;
      const bm: PixelBitmap = glyph.pixel_bitmap
        ? { ...glyph.pixel_bitmap, cells: [...glyph.pixel_bitmap.cells] }
        : { width: gw, height: gh, cells: new Array(gw * gh).fill(false) };
      const [ec, er] = snapLineEnd(st.c0, st.r0, st.c1, st.r1, st.snap);
      drawPixelLine(bm, st.c0, st.r0, ec, er, pixelBrushSize, st.paint);
      setGlyph({ ...glyph, pixel_bitmap: bm, origin: "pixel_drawn" });
      setDirty(true);
      return;
    }

    if (st.kind === "pixel_shape") {
      const gw = project.pixel_grid.width;
      const gh = project.pixel_grid.height;
      const bm: PixelBitmap = glyph.pixel_bitmap
        ? { ...glyph.pixel_bitmap, cells: [...glyph.pixel_bitmap.cells] }
        : { width: gw, height: gh, cells: new Array(gw * gh).fill(false) };
      if (shapeKind === "rect") drawPixelRect(bm, st.c0, st.r0, st.c1, st.r1, shapeFilled, st.paint, st.sq);
      else drawPixelEllipse(bm, st.c0, st.r0, st.c1, st.r1, shapeFilled, st.paint, st.sq);
      setGlyph({ ...glyph, pixel_bitmap: bm, origin: "pixel_drawn" });
      setDirty(true);
      return;
    }

    if (st.kind === "vec_blob") {
      const c = buildBlobBrushContour(st.pts, vectorBrushRadius);
      if (c) {
        const nextContours = [...glyph.contours, c];
        setSelectedContourIdx(nextContours.length - 1);
        setGlyph({ ...glyph, contours: nextContours, origin: "vector_drawn" });
        setDirty(true);
      }
      return;
    }

    if (st.kind === "vec_shape") {
      const [nx0, ny0, nx1, ny1] = normalizeBox(st.x0, st.y0, st.x1, st.y1, st.eq);
      if (Math.abs(nx1 - nx0) >= 12 && Math.abs(ny1 - ny0) >= 12) {
        const c =
          shapeKind === "rect"
            ? createRectContour(nx0, ny0, nx1, ny1)
            : createEllipseContour(nx0, ny0, nx1, ny1);
        const nextContours = [...glyph.contours, c];
        setSelectedContourIdx(nextContours.length - 1);
        setGlyph({ ...glyph, contours: nextContours, origin: "vector_drawn" });
        setDirty(true);
      }
    }
  };

  const handleCanvasDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!glyph || studioTab !== "draw" || drawSubMode !== "vector") return;
    if (vectorTool === "pen" && penPointsRef.current.length >= 3) {
      pushUndo(structuredClone(glyph));
      const newC: GlyphContour = { points: [...penPointsRef.current] };
      const nextContours = [...glyph.contours, newC];
      penPointsRef.current = [];
      setSelectedContourIdx(nextContours.length - 1);
      setGlyph({ ...glyph, contours: nextContours, origin: "vector_drawn" });
      setDirty(true);
      return;
    }
    if (vectorTool === "node") {
      const rect = e.currentTarget.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      for (let cIdx = 0; cIdx < glyph.contours.length; cIdx++) {
        const pts = glyph.contours[cIdx].points;
        for (let pIdx = 0; pIdx < pts.length; pIdx++) {
          const [px, py] = fontToScreen(camera, viewSize.w, viewSize.h, upem, pts[pIdx].x, pts[pIdx].y);
          if (Math.hypot(px - sx, py - sy) <= 10) {
            pushUndo(structuredClone(glyph));
            const nextContours = glyph.contours.map((c, ci) =>
              ci === cIdx
                ? {
                    points: c.points.map((p, pi) =>
                      pi === pIdx ? { ...p, on_curve: !p.on_curve } : p
                    ),
                  }
                : c
            );
            setGlyph({ ...glyph, contours: nextContours, origin: "vector_drawn" });
            setDirty(true);
            return;
          }
        }
      }
    }
  };

  // Actions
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

  const handlePickGhostFontFile = async () => {
    const path = await pickFontFile();
    if (!path) return;
    try {
      let faceIdx = 0;
      let label = path.split(/[\\/]/).pop() || path;
      if (/\.ttc$/i.test(path)) {
        const faces = await api.listTtcFaces(path);
        if (faces[0]) {
          faceIdx = faces[0].face_index;
          label = `${faces[0].family_name} (${faces[0].style_name})`;
        }
      } else {
        const summary = await api.inspectFont(path, 0);
        label = `${summary.family_name} (${summary.style_name})`;
      }
      setGhostImageUrl(null);
      setGhostImageName(null);
      setGhostFontPath(path);
      setGhostFaceIndex(faceIdx);
      setGhostFontLabel(label);
      setShowGhost(true);
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handlePickGhostImage = async () => {
    const imgPath = await pickImageFile();
    if (!imgPath) return;
    try {
      const dataUrl = await api.readImageDataUrl(imgPath);
      setGhostImageUrl(dataUrl);
      setGhostImageName(imgPath.split(/[\\/]/).pop() || imgPath);
      setShowGhost(true);
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handleSystemFontPick = async (item: SystemFontItem) => {
    if (sysDialogMode === "ghost") {
      setGhostImageUrl(null);
      setGhostImageName(null);
      setGhostFontPath(item.path);
      setGhostFaceIndex(item.face_index);
      setGhostFontLabel(`${item.family_name} (${item.style_name})`);
      setShowGhost(true);
    } else if (sysDialogMode === "copy_glyph") {
      try {
        const extracted = await api.copySingleGlyphFromFont(
          project,
          selectedCp,
          item.path,
          item.face_index
        );
        if (glyph) pushUndo(structuredClone(glyph));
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

  // Bridge actions
  const handleEditCurrentExternal = async () => {
    try {
      const latestProj = dirtyRef.current && glyphRef.current
        ? (await commitGlyph(glyphRef.current, { silent: true })) || projectRef.current
        : projectRef.current;
      const customExe =
        bridgeFormat === "svg"
          ? bridgeApps.svgApp
          : bridgeFormat === "png512"
          ? bridgeApps.png512App
          : bridgeApps.pngPixelApp;
      const st = await api.exportAndOpenBridgeGlyph(
        latestProj,
        selectedCp,
        bridgeFormat,
        customExe || null,
        null,
        {
          ghostFontPath,
          ghostFaceIndex,
          showGhost,
          ghostScale: ghostTransform.scale,
          ghostOffsetX: ghostTransform.offsetX,
          ghostOffsetY: ghostTransform.offsetY,
        }
      );
      setBridgeStatus(st);
      setInspectorTab("bridge");
      onNotify(
        locale === "th"
          ? "เปิดไฟล์ในโปรแกรมภายนอกแล้ว — พอกด Ctrl+S ระบบจะซิงก์กลับมาที่ช่องนี้อัตโนมัติ"
          : "Opened in external editor — press Ctrl+S there to auto-sync back."
      );
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handleSyncFolderExternal = async () => {
    const dir = await pickExportDirectory();
    if (!dir) return;
    try {
      const latestProj = dirtyRef.current && glyphRef.current
        ? (await commitGlyph(glyphRef.current, { silent: true })) || projectRef.current
        : projectRef.current;
      const cps = Object.keys(latestProj.glyph_overrides).map(Number);
      if (!cps.includes(selectedCp)) cps.push(selectedCp);
      const st = await api.exportAndWatchBridgeFolder(latestProj, dir, bridgeFormat, cps, {
        ghostFontPath,
        ghostFaceIndex,
        showGhost,
        ghostScale: ghostTransform.scale,
        ghostOffsetX: ghostTransform.offsetX,
        ghostOffsetY: ghostTransform.offsetY,
      });
      setBridgeStatus(st);
      setInspectorTab("bridge");
      onNotify(
        locale === "th"
          ? "ส่งออกและเริ่มเฝ้าซิงก์โฟลเดอร์แล้ว แก้ไขไฟล์แล้ว Ctrl+S ได้เลย"
          : "Exported and watching folder for live changes."
      );
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handleBridgeReloadNow = async () => {
    if (!bridgeStatus?.active) return;
    try {
      let targetPath = bridgeStatus.path;
      let targetCp = bridgeStatus.codepoint ?? selectedCp;
      if (bridgeStatus.kind === "folder") {
        const ext = bridgeStatus.format === "svg" ? "svg" : "png";
        const sep = bridgeStatus.path.includes("\\") ? "\\" : "/";
        targetPath = `${bridgeStatus.path}${sep}${selectedCp.toString(16).toUpperCase().padStart(4, "0")}.${ext}`;
        targetCp = selectedCp;
      }
      const imported = await api.reloadBridgeFile(
        projectRef.current,
        targetCp,
        targetPath,
        bridgeStatus.format
      );
      if (glyph) pushUndo(structuredClone(glyph));
      setGlyph(imported);
      setDirty(true);
      onNotify(locale === "th" ? "ดึงงานจากไฟล์ภายนอกแล้ว" : "Reloaded from bridge file.");
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handleBridgeStop = async () => {
    await api.stopBridgeWatch().catch(() => {});
    setBridgeStatus(null);
  };

  const handleOpenWatchFolder = async () => {
    if (!bridgeStatus?.path) return;
    const dir =
      bridgeStatus.kind === "folder"
        ? bridgeStatus.path
        : bridgeStatus.path.replace(/[\\/][^\\/]+$/, "");
    await api.openFolderInExplorer(dir).catch((e) => onNotify(String(e), "error"));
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

  const handleMirrorPixel = () => {
    if (!glyph?.pixel_bitmap) return;
    pushUndo(structuredClone(glyph));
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

  const handleClearGlyph = () => {
    if (!glyph) return;
    pushUndo(structuredClone(glyph));
    penPointsRef.current = [];
    setSelectedContourIdx(null);
    setSelectedNode(null);
    if (drawSubMode === "pixel") {
      setGlyph({
        ...glyph,
        pixel_bitmap: {
          width: project.pixel_grid.width,
          height: project.pixel_grid.height,
          cells: new Array(project.pixel_grid.width * project.pixel_grid.height).fill(false),
        },
        contours: [],
      });
    } else {
      setGlyph({ ...glyph, contours: [], pixel_bitmap: null });
    }
    setDirty(true);
  };

  const handleGridSizeChange = (val: string) => {
    const [w, h] = val.split("x").map(Number);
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
  };

  const handleAutoPlaceAnchors = () => {
    if (!glyph) return;
    pushUndo(structuredClone(glyph));
    const role = selectedSlotInfo?.thai_role;
    const isTall = role === "consonant_tall";
    const isDeep = role === "consonant_deep_descender";
    const nextAnchors = computeDefaultAnchors(glyph, project, isTall, isDeep);
    setGlyph({ ...glyph, anchors: nextAnchors });
    setDirty(true);
  };

  const handleChangeAnchorCoord = (name: string, axis: "x" | "y", val: number) => {
    if (!glyph) return;
    const idx = glyph.anchors.findIndex((a) => a.name === name);
    const next = [...glyph.anchors];
    if (idx >= 0) {
      next[idx] = { ...next[idx], [axis]: Math.round(val) };
    } else {
      next.push({ name, x: axis === "x" ? Math.round(val) : 250, y: axis === "y" ? Math.round(val) : 550 });
    }
    setGlyph({ ...glyph, anchors: next });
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

  const canvasCursor = useMemo(() => {
    if (spacePressed || (studioTab === "draw" && ((drawSubMode === "pixel" && pixelTool === "hand") || (drawSubMode === "vector" && vectorTool === "hand")))) {
      return dragState.current?.kind === "pan" ? "grabbing" : "grab";
    }
    if (studioTab === "draw" && drawSubMode === "vector" && (vectorTool === "select" || vectorTool === "node")) {
      return "default";
    }
    if (studioTab === "import") return "default";
    return "crosshair";
  }, [spacePressed, studioTab, drawSubMode, pixelTool, vectorTool]);

  return (
    <div className="workspace-container">
      <div className="split-studio">
        {/* Left: Character Slot Grid */}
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
                  ? "ดาวน์โหลดแผ่นเทมเพลตพร้อมชื่อทุกช่องไปวาดใน Procreate / Photoshop"
                  : "Export labeled template sheet for external drawing"
              }
              onClick={() => setTemplateOpen(true)}
            >
              <MIcon name="grid_on" size={14} />
              <span>{dict.actions.templateSheet}</span>
            </button>
          </div>

          <input
            type="search"
            className="input input-sm"
            aria-label={dict.labels.searchSlot}
            placeholder={dict.labels.searchSlot}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          <div className="slot-filter-row">
            {categoryPills.map((c) => (
              <button
                key={c.id}
                type="button"
                className="btn btn-sm"
                style={{ minBlockSize: "26px", paddingInline: "8px", fontSize: "11.5px" }}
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
                onClick={() => void handleSelectSlot(slot.codepoint)}
              >
                <span className="slot-tag" aria-hidden="true" />
                <span className="slot-char">{slot.display_char}</span>
                <span className="slot-hex">{slot.codepoint_hex.replace("U+", "")}</span>
              </button>
            ))}
          </div>

          <div className="slot-legend" aria-label={locale === "th" ? "คำอธิบายสีสถานะช่อง" : "Slot status legend"}>
            <span className="slot-legend-item">
              <span className="slot-legend-dot" style={{ backgroundColor: "var(--accent-blue)" }} aria-hidden="true" />
              <span>{locale === "th" ? "แก้เอง" : "Edited"}</span>
            </span>
            <span className="slot-legend-item">
              <span className="slot-legend-dot" style={{ backgroundColor: "var(--ink-secondary)" }} aria-hidden="true" />
              <span>{locale === "th" ? "จากฟอนต์" : "Font"}</span>
            </span>
            <span className="slot-legend-item">
              <span className="slot-legend-dot" style={{ backgroundColor: "var(--accent-pink)" }} aria-hidden="true" />
              <span>PUA</span>
            </span>
          </div>

          <div style={{ display: "flex", gap: "6px" }}>
            <input
              className="input input-sm mono"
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
              <MIcon name="add" size={15} />
              <span>{dict.actions.addCustomSlot}</span>
            </button>
          </div>
        </section>

        {/* Right: Full-Viewport Pro Workbench */}
        <section className="panel studio-right-panel" style={{ padding: "12px 14px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span
                className="thai-text"
                style={{
                  fontSize: "22px",
                  lineHeight: 1,
                  padding: "6px 12px",
                  borderRadius: "var(--radius-sm)",
                  backgroundColor: "var(--bg-subtle)",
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
              <button
                type="button"
                className={`btn btn-sm ${dirty ? "" : "btn-emerald"}`}
                style={
                  dirty
                    ? {
                        backgroundColor: "var(--tint-amber)",
                        color: "var(--accent-amber)",
                        boxShadow: "0 0 0 1px color-mix(in srgb, var(--accent-amber) 36%, transparent)",
                      }
                    : undefined
                }
                disabled={!glyph || saving}
                title={locale === "th" ? "บันทึกการเปลี่ยนแปลงช่องนี้ (Ctrl+S)" : "Save glyph (Ctrl+S)"}
                onClick={() => glyph && void commitGlyph(glyph)}
              >
                <MIcon name={dirty ? "edit_note" : "cloud_done"} size={16} filled={!dirty} />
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

              <button type="button" className="btn btn-sm" onClick={() => onGoStep(3)}>
                <MIcon name="visibility" size={15} />
                <span>{locale === "th" ? "พรีวิวฉากเกม" : "Preview"}</span>
              </button>

              <button type="button" className="btn btn-blue btn-sm" onClick={() => onGoStep(4)}>
                <MIcon name="output" size={15} />
                <span>{locale === "th" ? "ส่งออกไฟล์" : "Export"}</span>
              </button>
            </div>
          </div>

          <div role="tablist" aria-label="Glyph studio mode">
            <button
              type="button"
              role="tab"
              aria-selected={studioTab === "import"}
              onClick={() => setStudioTab("import")}
            >
              <MIcon name="add_photo_alternate" size={16} filled={studioTab === "import"} style={{ marginInlineEnd: "6px" }} />
              {dict.labels.modeImport}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={studioTab === "draw"}
              onClick={() => setStudioTab("draw")}
            >
              <MIcon name="stylus_note" size={16} filled={studioTab === "draw"} style={{ marginInlineEnd: "6px" }} />
              {dict.labels.modeDraw}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={studioTab === "anchor"}
              onClick={() => setStudioTab("anchor")}
            >
              <MIcon name="pin_drop" size={16} filled={studioTab === "anchor"} style={{ marginInlineEnd: "6px" }} />
              {dict.labels.modeAnchor}
            </button>
          </div>

          <div className="canvas-stage">
            <div className="glyph-canvas-col">
              {studioTab === "import" && (
                <div className="import-drop-banner">
                  <span style={{ color: "var(--ink-secondary)", fontSize: "12px" }}>
                    {locale === "th"
                      ? "ลากรูป PNG/JPG/SVG มาวาง หรือกด Ctrl+V · เลื่อนลูกกลิ้งเมาส์ซูมได้"
                      : "Drop PNG/JPG/SVG or press Ctrl+V · Scroll wheel to zoom"}
                  </span>
                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    <button type="button" className="btn btn-sm btn-tinted" onClick={handleChooseImageOrSvg}>
                      <MIcon name="add_photo_alternate" size={15} />
                      <span>{dict.actions.importImageOrSvg}</span>
                    </button>
                    <button type="button" className="btn btn-sm" onClick={handleBulkFolderImport}>
                      <MIcon name="folder_open" size={15} />
                      <span>{dict.actions.importBulkFolder}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setSysDialogMode("copy_glyph")}
                    >
                      <MIcon name="translate" size={15} />
                      <span>{dict.actions.copyFromFont}</span>
                    </button>
                  </div>
                </div>
              )}

              {studioTab === "draw" && (
                <StudioOptionsBar
                  locale={locale}
                  dict={dict}
                  drawSubMode={drawSubMode}
                  onChangeSubMode={setDrawSubMode}
                  pixelTool={pixelTool}
                  onSelectPixelTool={setPixelTool}
                  vectorTool={vectorTool}
                  onSelectVectorTool={setVectorTool}
                  pixelBrushSize={pixelBrushSize}
                  onChangePixelBrushSize={setPixelBrushSize}
                  vectorBrushRadius={vectorBrushRadius}
                  onChangeVectorBrushRadius={setVectorBrushRadius}
                  shapeKind={shapeKind}
                  onChangeShapeKind={setShapeKind}
                  shapeFilled={shapeFilled}
                  onChangeShapeFilled={setShapeFilled}
                  snapGrid={snapGrid}
                  onChangeSnapGrid={setSnapGrid}
                  gridValue={`${project.pixel_grid.width}x${project.pixel_grid.height}`}
                  onChangeGridSize={handleGridSizeChange}
                  canUndo={undoStack.length > 0}
                  canRedo={redoStack.length > 0}
                  onUndo={handleUndo}
                  onRedo={handleRedo}
                  onMirrorPixel={handleMirrorPixel}
                  onClearGlyph={handleClearGlyph}
                />
              )}

              {studioTab === "anchor" && glyph && (
                <AnchorPreviewPanel
                  locale={locale}
                  glyph={glyph}
                  baseChar={selectedSlotInfo?.display_char || "ก"}
                  isCombining={Boolean(selectedSlotInfo?.is_combining)}
                  activeAnchorName={activeAnchorName}
                  onSelectAnchor={setActiveAnchorName}
                  activeTest={anchorTest}
                  onSelectTest={setAnchorTest}
                  onChangeAnchorCoord={handleChangeAnchorCoord}
                  onAutoPlaceAnchors={handleAutoPlaceAnchors}
                />
              )}

              {/* Editor Shell: Vertical Ps/Ai Rail (in Draw tab) + Full-Space HiDPI Canvas + Floating Zoom HUD */}
              <div
                className={studioTab === "draw" ? "canvas-editor-shell" : undefined}
                style={studioTab === "draw" ? undefined : { display: "flex", flex: 1, minBlockSize: 0 }}
              >
                {studioTab === "draw" && (
                  <StudioVerticalToolRail
                    locale={locale}
                    drawSubMode={drawSubMode}
                    pixelTool={pixelTool}
                    onSelectPixelTool={setPixelTool}
                    vectorTool={vectorTool}
                    onSelectVectorTool={setVectorTool}
                  />
                )}

                <div
                  ref={canvasWrapRef}
                  className="glyph-canvas-wrap"
                  data-drag-active={dragActive}
                >
                  <canvas
                    ref={canvasRef}
                    style={{ cursor: canvasCursor }}
                    onContextMenu={(e) => e.preventDefault()}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerLeave={() => setHoverScreen(null)}
                    onDoubleClick={handleCanvasDoubleClick}
                  />
                  <CanvasZoomHud
                    locale={locale}
                    zoomPct={Math.round(camera.zoom * 100)}
                    onZoomIn={() =>
                      setCamera((c) =>
                        zoomCameraAt(c, viewSize.w, viewSize.h, upem, c.zoom * 1.25, viewSize.w * 0.5, viewSize.h * 0.5)
                      )
                    }
                    onZoomOut={() =>
                      setCamera((c) =>
                        zoomCameraAt(c, viewSize.w, viewSize.h, upem, c.zoom / 1.25, viewSize.w * 0.5, viewSize.h * 0.5)
                      )
                    }
                    onZoomFit={() => setCamera(FIT_CAMERA)}
                  />
                </div>
              </div>
            </div>

            {/* Right 2-Tab Inspector Column */}
            <div className="studio-inspector-col">
              <div className="inspector-tabs" role="tablist" aria-label={locale === "th" ? "แท็บคุณสมบัติตัวอักษร" : "Inspector sections"}>
                <button
                  type="button"
                  role="tab"
                  className="inspector-tab-btn"
                  aria-selected={inspectorTab === "props"}
                  onClick={() => setInspectorTab("props")}
                >
                  <MIcon name="tune" size={15} filled={inspectorTab === "props"} />
                  <span>{locale === "th" ? "คุณสมบัติ & ไกด์" : "Properties & Ghost"}</span>
                  {(ghostFontPath || ghostImageUrl) && (
                    <span
                      className="inspector-dot"
                      style={{ backgroundColor: "var(--accent-blue)" }}
                      aria-hidden="true"
                    />
                  )}
                </button>
                <button
                  type="button"
                  role="tab"
                  className="inspector-tab-btn"
                  aria-selected={inspectorTab === "bridge"}
                  onClick={() => setInspectorTab("bridge")}
                >
                  <MIcon name="open_in_new" size={15} filled={inspectorTab === "bridge"} />
                  <span>{locale === "th" ? "สะพาน & พรีวิว" : "Bridge & Stack"}</span>
                  {bridgeStatus?.active && (
                    <span
                      className="inspector-dot"
                      style={{ backgroundColor: "var(--accent-emerald)" }}
                      aria-hidden="true"
                    />
                  )}
                </button>
              </div>

              <div className="studio-inspector-body">
                {inspectorTab === "props" ? (
                  <>
                    {/* Import Live Fit Sliders */}
                    {studioTab === "import" && (
                      <div className="panel-subtle" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                          <MIcon name="tune" size={15} style={{ color: "var(--accent-blue)" }} />
                          <strong style={{ fontSize: "12.5px" }}>
                            {locale === "th" ? "ปรับแต่งรูปที่นำเข้า (Live Fit)" : "Imported Image Fit"}
                          </strong>
                        </span>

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
                            <span className="range-val tnum">{Math.round(traceOpts.scale * 100)}%</span>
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
                            <span className="range-val tnum">{traceOpts.offset_x}u</span>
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
                            <span className="range-val tnum">{traceOpts.offset_y}u</span>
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
                            <span className="range-val tnum">{traceOpts.threshold}</span>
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
                      </div>
                    )}

                    {glyph && (
                      <div className="panel-subtle" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                        <div className="field">
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
                            <label className="field-label" htmlFor="glyph-adv">
                              {dict.labels.advanceWidth}
                            </label>
                            {!selectedSlotInfo?.is_combining && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                style={{ minBlockSize: "24px", padding: "2px 8px", fontSize: "11px" }}
                                onClick={handleAutoFitWidth}
                              >
                                <MIcon name="auto_fix_high" size={13} />
                                <span>{locale === "th" ? "พอดีตัว" : "Auto-fit"}</span>
                              </button>
                            )}
                          </div>
                          <input
                            id="glyph-adv"
                            type="number"
                            className="input input-sm tnum"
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

                    {/* Ghost Reference Panel */}
                    <GhostReferencePanel
                      locale={locale}
                      dict={dict}
                      showGhost={showGhost}
                      onToggleGhost={setShowGhost}
                      ghostOpacity={ghostOpacity}
                      onChangeOpacity={setGhostOpacity}
                      ghostLabel={ghostImageName || ghostFontLabel}
                      hasCustomGhost={Boolean(ghostFontPath)}
                      hasGhostImage={Boolean(ghostImageUrl)}
                      transform={ghostTransform}
                      onChangeTransform={setGhostTransform}
                      onPickFontFile={() => void handlePickGhostFontFile()}
                      onPickSystemFont={() => setSysDialogMode("ghost")}
                      onPickGhostImage={() => void handlePickGhostImage()}
                      onResetGhost={() => {
                        setGhostFontPath(null);
                        setGhostFaceIndex(0);
                        setGhostFontLabel(null);
                        setGhostImageUrl(null);
                        setGhostImageName(null);
                        setGhostTransform({ scale: 1, offsetX: 0, offsetY: 0 });
                      }}
                    />
                  </>
                ) : (
                  <>
                    {/* External Editor Bridge Panel */}
                    <ExternalBridgePanel
                      locale={locale}
                      format={bridgeFormat}
                      onChangeFormat={setBridgeFormat}
                      watchStatus={bridgeStatus}
                      onEditCurrentExternal={() => void handleEditCurrentExternal()}
                      onSyncFolderExternal={() => void handleSyncFolderExternal()}
                      onReloadNow={() => void handleBridgeReloadNow()}
                      onStopWatch={() => void handleBridgeStop()}
                      onOpenWatchFolder={() => void handleOpenWatchFolder()}
                      onOpenSettings={() => setBridgeSettingsOpen(true)}
                    />

                    {/* Live Thai Combination Strip */}
                    <div className="panel-subtle" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                      <span className="field-label" style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                        <MIcon name="visibility" size={14} style={{ color: "var(--accent-pink)" }} />
                        <span>{dict.labels.liveCombo}</span>
                      </span>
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
                        <button type="button" className="btn btn-sm" onClick={handleStripTail}>
                          <MIcon name="content_cut" size={15} />
                          <span>{dict.actions.stripTail}</span>
                        </button>
                      )}
                      <button type="button" className="btn btn-sm" onClick={handleSyncPua}>
                        <MIcon name="auto_awesome" size={15} style={{ color: "var(--accent-pink)" }} />
                        <span>{dict.actions.syncPua}</span>
                      </button>
                    </div>
                  </>
                )}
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

      <BridgeSettingsDialog
        open={bridgeSettingsOpen}
        locale={locale}
        config={bridgeApps}
        onChange={(next) => {
          setBridgeApps(next);
          saveBridgeAppConfig(next);
        }}
        onClose={() => setBridgeSettingsOpen(false)}
      />
    </div>
  );
}
