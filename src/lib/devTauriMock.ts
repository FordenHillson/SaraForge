/// <reference types="vite/client" />

import type {
  CharacterSlotInfo,
  EditableGlyph,
  PixelBitmap,
  PreviewRenderResult,
  SaraForgeProject,
  SlotCategory,
  SlotStatus,
} from "../types/project";

function makeSlot(
  codepoint: number,
  category: SlotCategory,
  status: SlotStatus,
  isCombining = false
): CharacterSlotInfo {
  const ch = String.fromCodePoint(codepoint);
  const specialNames: Record<number, string> = {
    0x0e01: "ก ไก่",
    0x0e02: "ข ไข่",
    0x0e04: "ค ควาย",
    0x0e1b: "ป ปลา",
    0x0e0e: "ฎ ชฎา",
    0x0e34: "สระอิ (บน)",
    0x0e35: "สระอี (บน)",
    0x0e49: "ไม้โท (วรรณยุกต์)",
    0x0e38: "สระอุ (ล่าง)",
    0x0e39: "สระอู (ล่าง)",
  };
  return {
    codepoint,
    codepoint_hex: `U+${codepoint.toString(16).toUpperCase().padStart(4, "0")}`,
    display_char: ch,
    label_th: specialNames[codepoint] || `ตัวอักษร ${ch}`,
    label_en: `Glyph ${ch}`,
    category,
    thai_role: isCombining ? "upper_vowel" : codepoint === 0x0e1b ? "consonant_tall" : "consonant_normal",
    status,
    is_combining: isCombining,
  };
}

function buildMockSlots(): CharacterSlotInfo[] {
  const consonants = Array.from({ length: 44 }, (_, i) => 0x0e01 + i).filter(
    (cp) => cp !== 0x0e03 && cp !== 0x0e05
  );
  const vowels = [
    0x0e30, 0x0e31, 0x0e32, 0x0e33, 0x0e34, 0x0e35, 0x0e36, 0x0e37, 0x0e38, 0x0e39, 0x0e40, 0x0e41,
    0x0e42, 0x0e43, 0x0e44, 0x0e47, 0x0e48, 0x0e49, 0x0e4a, 0x0e4b, 0x0e4c,
  ];
  const combiningSet = new Set([
    0x0e31, 0x0e34, 0x0e35, 0x0e36, 0x0e37, 0x0e38, 0x0e39, 0x0e47, 0x0e48, 0x0e49, 0x0e4a, 0x0e4b,
    0x0e4c,
  ]);
  const pua = Array.from({ length: 27 }, (_, i) => 0xf700 + i);
  const latinUpper = Array.from({ length: 26 }, (_, i) => 0x0041 + i);
  const latinLower = Array.from({ length: 26 }, (_, i) => 0x0061 + i);
  const digits = Array.from({ length: 10 }, (_, i) => 0x0030 + i);

  return [
    ...consonants.map((cp, idx) =>
      makeSlot(cp, "thai_consonants", idx < 3 ? "user_edited" : idx < 12 ? "from_thai_font" : "empty")
    ),
    ...vowels.map((cp, idx) =>
      makeSlot(cp, "thai_vowels_tones", idx < 8 ? "from_thai_font" : "empty", combiningSet.has(cp))
    ),
    ...pua.map((cp) => makeSlot(cp, "thai_pua", "pua_auto", true)),
    ...latinUpper.map((cp) => makeSlot(cp, "latin_upper", "from_base_font")),
    ...latinLower.map((cp) => makeSlot(cp, "latin_lower", "from_base_font")),
    ...digits.map((cp) => makeSlot(cp, "symbols", "from_base_font")),
  ];
}

function buildKoKaiContours() {
  return [
    {
      points: [
        { x: 140, y: 0, on_curve: true },
        { x: 140, y: 310, on_curve: true },
        { x: 95, y: 360, on_curve: true },
        { x: 165, y: 490, on_curve: true },
        { x: 340, y: 550, on_curve: true },
        { x: 465, y: 465, on_curve: true },
        { x: 465, y: 0, on_curve: true },
        { x: 390, y: 0, on_curve: true },
        { x: 390, y: 420, on_curve: true },
        { x: 310, y: 475, on_curve: true },
        { x: 210, y: 430, on_curve: true },
        { x: 175, y: 360, on_curve: true },
        { x: 215, y: 310, on_curve: true },
        { x: 215, y: 0, on_curve: true },
      ],
    },
  ];
}

function buildKoKaiPixelBitmap(w = 16, h = 24): PixelBitmap {
  const cells = new Array<boolean>(w * h).fill(false);
  const paint = (c: number, r: number) => {
    if (c >= 0 && c < w && r >= 0 && r < h) cells[r * w + c] = true;
  };
  for (let r = 11; r <= 18; r++) {
    paint(4, r);
    paint(11, r);
  }
  for (let c = 5; c <= 10; c++) paint(c, 9);
  paint(3, 12);
  paint(4, 10);
  paint(11, 10);
  return { width: w, height: h, cells };
}

function makeSampleProject(mode: "hybrid" | "pixel" | "vector" = "hybrid", family = "SaraForge Game"): SaraForgeProject {
  return {
    schema_version: 1,
    name: family,
    family_name: family,
    style_name: "Regular",
    creation_mode: mode,
    preset: "unity_tmp",
    units_per_em: 1000,
    pixel_grid: {
      width: 16,
      height: 24,
      baseline_row: 18,
      consonant_top_row: 9,
      upper_vowel_row: 5,
      tone_row: 2,
      descender_row: 22,
    },
    sources: {
      base_font:
        mode === "hybrid"
          ? { path: "C:/Windows/Fonts/segoeui.ttf", face_index: 0, family_name: "Segoe UI" }
          : null,
      thai_font:
        mode === "hybrid"
          ? { path: "C:/Windows/Fonts/leelawui.ttf", face_index: 0, family_name: "Leelawadee UI" }
          : null,
      fallback_font: null,
    },
    metrics: {
      thai_scale: 1.08,
      thai_baseline_offset: 0,
      thai_advance_scale: 1.0,
      ascender: 950,
      descender: -280,
      line_gap: 0,
      safe_zone_mode: "expand_metrics",
    },
    thai_fix: {
      enable_opentype_gpos: true,
      enable_opentype_gsub: true,
      enable_pua: true,
      pua_base: 0xf700,
      tall_shift_dx: -160,
      upper_mark_dy: 0,
      tone_low_dy: -160,
      tone_high_dy: 40,
      lower_mark_dy: -120,
      include_lo_chula_tall: true,
      custom_pua_offsets: {},
    },
    glyph_overrides: {},
    custom_codepoints: [],
    export_targets: [
      {
        id: "ttf-1",
        label: "Patched TTF",
        enabled: true,
        format: "ttf",
        font_size: 32,
        atlas_size: 1024,
        bmfont_format: "text",
        texture_format: "png",
        charset: "thai_eng_plus_pua",
        crisp_pixel: false,
        sdf_spread: 6,
        effects: {
          stroke_width: 0,
          stroke_color: [0, 0, 0, 255],
          fill_color: [255, 255, 255, 255],
          shadow_offset_x: 0,
          shadow_offset_y: 0,
          shadow_blur: 0,
          shadow_color: [0, 0, 0, 200],
          padding: 2,
          extrude: 1,
        },
      },
      {
        id: "bmf-1",
        label: "BMFont 32px (Game HUD)",
        enabled: true,
        format: "bm_font",
        font_size: 32,
        atlas_size: 1024,
        bmfont_format: "text",
        texture_format: "png",
        charset: "thai_eng_plus_pua",
        crisp_pixel: false,
        sdf_spread: 6,
        effects: {
          stroke_width: 2,
          stroke_color: [0, 0, 0, 255],
          fill_color: [255, 255, 255, 255],
          shadow_offset_x: 1,
          shadow_offset_y: 2,
          shadow_blur: 0,
          shadow_color: [0, 0, 0, 200],
          padding: 2,
          extrude: 1,
        },
      },
      {
        id: "msdf-1",
        label: "Unity TMP MSDF Atlas",
        enabled: false,
        format: "msdf_atlas",
        font_size: 48,
        atlas_size: 2048,
        bmfont_format: "text",
        texture_format: "png",
        charset: "thai_eng_plus_pua",
        crisp_pixel: false,
        sdf_spread: 8,
        effects: {
          stroke_width: 0,
          stroke_color: [0, 0, 0, 255],
          fill_color: [255, 255, 255, 255],
          shadow_offset_x: 0,
          shadow_offset_y: 0,
          shadow_blur: 0,
          shadow_color: [0, 0, 0, 200],
          padding: 2,
          extrude: 1,
        },
      },
    ],
  };
}

function renderTextToPngPreview(
  text: string,
  fontSize: number,
  color: [number, number, number, number] = [255, 255, 255, 255],
  mode: string = "open_type_shaped"
): PreviewRenderResult {
  const lines = (text || "ก").split("\n");
  const safeSize = Math.max(14, Math.min(72, fontSize || 32));
  const lineH = Math.round(safeSize * 1.65);
  const measureCanvas = document.createElement("canvas");
  const mctx = measureCanvas.getContext("2d");
  let maxTextW = 240;
  if (mctx) {
    mctx.font = `500 ${safeSize}px "IBM Plex Sans Thai", "Geist Sans", sans-serif`;
    for (const ln of lines) {
      maxTextW = Math.max(maxTextW, Math.ceil(mctx.measureText(ln).width) + 28);
    }
  }
  const w = Math.min(820, maxTextW);
  const h = Math.max(58, lines.length * lineH + 14);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.font = `500 ${safeSize}px "IBM Plex Sans Thai", "Geist Sans", sans-serif`;
    ctx.fillStyle = `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${(color[3] ?? 255) / 255})`;
    ctx.textBaseline = "alphabetic";
    lines.forEach((line, idx) => {
      const yBase = Math.round(safeSize * 1.15) + idx * lineH;
      if (mode === "raw_unshaped") {
        // Simulate raw unshifted tone marks clashing slightly in dev preview
        ctx.fillText(line.replace(/[\u0e48\u0e49\u0e4a\u0e4b]/g, (m) => m), 12, yBase);
      } else {
        ctx.fillText(line, 12, yBase);
      }
    });
  }
  const dataUrl = canvas.toDataURL("image/png");
  const baseY = Math.round(safeSize * 1.15);
  return {
    image_base64: dataUrl.split(",")[1] || "",
    width: w,
    height: h,
    baseline_y: baseY,
    ascender_y: Math.round(safeSize * 0.2),
    descender_y: Math.round(safeSize * 1.45),
    actual_min_y: 4,
    actual_max_y: h - 4,
    is_clipped: mode === "raw_unshaped",
    pua_preview_text: text,
  };
}

function makeAnchorPreviewMap(): Record<number, EditableGlyph> {
  const mkRectGlyph = (cp: number, x0: number, y0: number, x1: number, y1: number): EditableGlyph => ({
    codepoint: cp,
    advance_width: 0,
    lsb: x0,
    pixel_bitmap: null,
    contours: [
      {
        points: [
          { x: x0, y: y0, on_curve: true },
          { x: x0, y: y1, on_curve: true },
          { x: x1, y: y1, on_curve: true },
          { x: x1, y: y0, on_curve: true },
        ],
      },
    ],
    anchors: [],
    origin: "imported",
  });
  return {
    0x0e34: mkRectGlyph(0x0e34, 150, 580, 440, 690),
    0x0e35: mkRectGlyph(0x0e35, 150, 580, 440, 720),
    0x0e49: mkRectGlyph(0x0e49, 230, 740, 390, 900),
    0x0e38: mkRectGlyph(0x0e38, 250, -180, 350, -20),
    0x0e39: mkRectGlyph(0x0e39, 240, -190, 380, -20),
  };
}

export function installDevTauriMock() {
  if (!import.meta.env.DEV || typeof window === "undefined" || "__TAURI_INTERNALS__" in window) {
    return;
  }

  let cbId = 1;
  const slots = buildMockSlots();
  const anchorPreviewGlyphs = makeAnchorPreviewMap();

  const mockInternals = {
    transformCallback: () => cbId++,
    unregisterCallback: () => {},
    convertFileSrc: (path: string) => path,
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main" },
    },
    invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
      if (cmd.startsWith("plugin:event|") || cmd.startsWith("plugin:webview|")) {
        return 0;
      }
      switch (cmd) {
        case "create_blank_project":
          return makeSampleProject(
            (args.mode as "hybrid" | "pixel" | "vector") || "hybrid",
            (args.familyName as string) || "SaraForge Game"
          );
        case "apply_engine_preset":
          return {
            ...(args.project as SaraForgeProject),
            preset: args.preset,
          };
        case "inspect_font": {
          const p = String(args.path || "");
          const isThai = /leelaw|tahoma|cordia|angsana|thai/i.test(p);
          return {
            path: p,
            face_index: Number(args.faceIndex || 0),
            face_count: 1,
            family_name: isThai ? "Leelawadee UI" : "Segoe UI",
            style_name: "Regular",
            units_per_em: 2048,
            ascender: 1850,
            descender: -450,
            is_cff: false,
            has_thai: isThai,
            has_gpos: true,
            has_gsub: true,
            thai_glyph_count: isThai ? 86 : 0,
            total_glyphs: 1240,
          };
        }
        case "list_ttc_faces_cmd":
          return [];
        case "get_coverage_and_slots":
          return {
            total_slots: slots.length,
            total_ready: 72,
            thai_consonants: { covered: 12, total: 42, category: "thai_consonants", missing_codepoints: [] },
            thai_vowels_tones: { covered: 8, total: 21, category: "thai_vowels_tones", missing_codepoints: [] },
            thai_digits: { covered: 0, total: 10, category: "thai_digits", missing_codepoints: [] },
            thai_pua: { covered: 27, total: 27, category: "thai_pua", missing_codepoints: [] },
            latin_upper: { covered: 26, total: 26, category: "latin_upper", missing_codepoints: [] },
            latin_lower: { covered: 26, total: 26, category: "latin_lower", missing_codepoints: [] },
            digits: { covered: 10, total: 10, category: "symbols", missing_codepoints: [] },
            symbols: { covered: 12, total: 20, category: "symbols", missing_codepoints: [] },
            zero_width: { covered: 0, total: 1, category: "custom", missing_codepoints: [0x200b] },
            has_zero_width_space: false,
            slots,
          };
        case "get_glyph_for_edit": {
          const proj = args.project as SaraForgeProject | undefined;
          const cp = Number(args.codepoint || 0x0e01);
          const isPixel = proj?.creation_mode === "pixel";
          const gw = proj?.pixel_grid?.width || 16;
          const gh = proj?.pixel_grid?.height || 24;
          return {
            glyph: {
              codepoint: cp,
              advance_width: 600,
              lsb: 90,
              pixel_bitmap: isPixel ? buildKoKaiPixelBitmap(gw, gh) : null,
              contours: buildKoKaiContours(),
              anchors: [
                { name: "top", x: 300, y: 580 },
                { name: "tone", x: 300, y: 760 },
                { name: "bottom", x: 300, y: -40 },
              ],
              origin: isPixel ? "pixel_drawn" : "vector_drawn",
            },
            ghost_glyph: null,
            anchor_preview_glyphs: anchorPreviewGlyphs,
          };
        }
        case "save_glyph_edit":
          return args.project;
        case "auto_fit_glyph_width_cmd":
          return args.glyph;
        case "analyze_safe_zone_cmd":
          return {
            is_clipped: true,
            top_clip_units: 85,
            bottom_clip_units: 0,
            worst_top_y: 1035,
            worst_bottom_y: -210,
            ascender: 950,
            descender: -280,
            recommended_ascender: 1060,
            recommended_descender: -280,
          };
        case "auto_match_metrics_cmd":
          return {
            thai_scale: 1.08,
            thai_baseline_offset: 0,
            thai_advance_scale: 1.0,
            latin_cap_height: 700,
          };
        case "apply_safe_zone_cmd":
          return args.project;
        case "render_preview_cmd":
          return renderTextToPngPreview(
            String(args.text || "ก"),
            Number(args.fontSize || 32),
            (args.textColor as [number, number, number, number]) || [255, 255, 255, 255],
            String(args.mode || "open_type_shaped")
          );
        case "render_combo_strip_cmd":
          return renderTextToPngPreview("ก กิ กี กี้ กุ กู ปี้", 28, [255, 255, 255, 255]);
        case "convert_thai_pua_cmd": {
          const txt = String(args.text || "");
          return txt.replace(/\u0e49/g, "\uF70B");
        }
        case "get_bridge_status_cmd":
          return {
            active: false,
            kind: "single",
            path: "",
            codepoint: null,
            format: "svg",
          };
        case "list_system_fonts":
          return [
            { family_name: "Leelawadee UI", style_name: "Regular", path: "C:/Windows/Fonts/leelawui.ttf", face_index: 0, has_thai: true, has_latin: true },
            { family_name: "Tahoma", style_name: "Regular", path: "C:/Windows/Fonts/tahoma.ttf", face_index: 0, has_thai: true, has_latin: true },
            { family_name: "Cordia New", style_name: "Regular", path: "C:/Windows/Fonts/cordia.ttf", face_index: 0, has_thai: true, has_latin: true },
            { family_name: "Angsana New", style_name: "Regular", path: "C:/Windows/Fonts/angsa.ttf", face_index: 0, has_thai: true, has_latin: true },
            { family_name: "Segoe UI", style_name: "Regular", path: "C:/Windows/Fonts/segoeui.ttf", face_index: 0, has_thai: false, has_latin: true },
            { family_name: "Consolas", style_name: "Regular", path: "C:/Windows/Fonts/consola.ttf", face_index: 0, has_thai: false, has_latin: true },
          ];
        default:
          return null;
      }
    },
  };

  Object.defineProperty(window, "__TAURI_INTERNALS__", {
    value: mockInternals,
    configurable: true,
    writable: true,
  });

  if (!("__TAURI_EVENT_PLUGIN_INTERNALS__" in window)) {
    Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", {
      value: { unregisterListener: () => {} },
      configurable: true,
      writable: true,
    });
  }
}
