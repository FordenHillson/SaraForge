import type {
  EditableGlyph,
  GlyphAnchor,
  GlyphContour,
  PathPoint,
  PixelBitmap,
  SaraForgeProject,
} from "../types/project";

export interface CanvasCamera {
  zoom: number;
  panX: number;
  panY: number;
}

export const FIT_CAMERA: CanvasCamera = { zoom: 1, panX: 0, panY: 0 };

export function cameraMetrics(
  cam: CanvasCamera,
  viewW: number,
  viewH: number,
  upem: number
) {
  const safeUpem = Math.max(64, upem || 1000);
  const baseSpan = Math.max(200, Math.min(viewW, viewH) * 0.78);
  const fontScale = (baseSpan / safeUpem) * cam.zoom;
  const originX = viewW * 0.5 - safeUpem * 0.34 * fontScale + cam.panX;
  const baselineY = viewH * 0.5 + safeUpem * 0.32 * fontScale + cam.panY;
  return { fontScale, originX, baselineY, baseSpan };
}

export function fontToScreen(
  cam: CanvasCamera,
  viewW: number,
  viewH: number,
  upem: number,
  fx: number,
  fy: number
): [number, number] {
  const { fontScale, originX, baselineY } = cameraMetrics(cam, viewW, viewH, upem);
  return [originX + fx * fontScale, baselineY - fy * fontScale];
}

export function screenToFont(
  cam: CanvasCamera,
  viewW: number,
  viewH: number,
  upem: number,
  sx: number,
  sy: number
): [number, number] {
  const { fontScale, originX, baselineY } = cameraMetrics(cam, viewW, viewH, upem);
  return [(sx - originX) / fontScale, (baselineY - sy) / fontScale];
}

export function zoomCameraAt(
  cam: CanvasCamera,
  viewW: number,
  viewH: number,
  upem: number,
  targetZoom: number,
  cursorX: number,
  cursorY: number
): CanvasCamera {
  const clampedZoom = Math.min(8, Math.max(0.25, targetZoom));
  const [fx, fy] = screenToFont(cam, viewW, viewH, upem, cursorX, cursorY);
  const zeroCam: CanvasCamera = { zoom: clampedZoom, panX: 0, panY: 0 };
  const [sx0, sy0] = fontToScreen(zeroCam, viewW, viewH, upem, fx, fy);
  return {
    zoom: clampedZoom,
    panX: cursorX - sx0,
    panY: cursorY - sy0,
  };
}

// ---------- Pixel Grid Operations ----------

export function stampPixelBrush(
  bm: PixelBitmap,
  col: number,
  row: number,
  size: number,
  paintVal: boolean
): boolean {
  const r0 = Math.floor((size - 1) / 2);
  const r1 = size - 1 - r0;
  let changed = false;
  for (let dy = -r0; dy <= r1; dy++) {
    for (let dx = -r0; dx <= r1; dx++) {
      const c = col + dx;
      const r = row + dy;
      if (c < 0 || r < 0 || c >= bm.width || r >= bm.height) continue;
      const idx = r * bm.width + c;
      if (bm.cells[idx] !== paintVal) {
        bm.cells[idx] = paintVal;
        changed = true;
      }
    }
  }
  return changed;
}

export function snapLineEnd(
  c0: number,
  r0: number,
  c1: number,
  r1: number,
  snap45: boolean
): [number, number] {
  if (!snap45) return [c1, r1];
  const dx = c1 - c0;
  const dy = r1 - r0;
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  if (adx > ady * 2) return [c1, r0];
  if (ady > adx * 2) return [c0, r1];
  const m = Math.max(adx, ady);
  return [c0 + Math.sign(dx) * m, r0 + Math.sign(dy) * m];
}

export function drawPixelLine(
  bm: PixelBitmap,
  c0: number,
  r0: number,
  c1: number,
  r1: number,
  size: number,
  paintVal: boolean
) {
  let x0 = c0;
  let y0 = r0;
  const x1 = c1;
  const y1 = r1;
  const dx = Math.abs(x1 - x0);
  const sx = x0 < x1 ? 1 : -1;
  const dy = -Math.abs(y1 - y0);
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;

  while (true) {
    stampPixelBrush(bm, x0, y0, size, paintVal);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y0 += sy;
    }
  }
}

export function normalizeBox(
  c0: number,
  r0: number,
  c1: number,
  r1: number,
  constrainSquare: boolean
): [number, number, number, number] {
  let endC = c1;
  let endR = r1;
  if (constrainSquare) {
    const dx = c1 - c0;
    const dy = r1 - r0;
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    endC = c0 + (dx >= 0 ? side : -side);
    endR = r0 + (dy >= 0 ? side : -side);
  }
  return [
    Math.min(c0, endC),
    Math.min(r0, endR),
    Math.max(c0, endC),
    Math.max(r0, endR),
  ];
}

export function drawPixelRect(
  bm: PixelBitmap,
  c0: number,
  r0: number,
  c1: number,
  r1: number,
  filled: boolean,
  paintVal: boolean,
  constrainSquare: boolean
) {
  const [minC, minR, maxC, maxR] = normalizeBox(c0, r0, c1, r1, constrainSquare);
  for (let r = minR; r <= maxR; r++) {
    for (let c = minC; c <= maxC; c++) {
      if (c < 0 || r < 0 || c >= bm.width || r >= bm.height) continue;
      if (filled || r === minR || r === maxR || c === minC || c === maxC) {
        bm.cells[r * bm.width + c] = paintVal;
      }
    }
  }
}

export function drawPixelEllipse(
  bm: PixelBitmap,
  c0: number,
  r0: number,
  c1: number,
  r1: number,
  filled: boolean,
  paintVal: boolean,
  constrainCircle: boolean
) {
  const [minC, minR, maxC, maxR] = normalizeBox(c0, r0, c1, r1, constrainCircle);
  const cx = (minC + maxC) / 2;
  const cy = (minR + maxR) / 2;
  const rx = Math.max(0.5, (maxC - minC) / 2 + 0.35);
  const ry = Math.max(0.5, (maxR - minR) / 2 + 0.35);
  for (let r = minR; r <= maxR; r++) {
    for (let c = minC; c <= maxC; c++) {
      if (c < 0 || r < 0 || c >= bm.width || r >= bm.height) continue;
      const dist = ((c - cx) / rx) ** 2 + ((r - cy) / ry) ** 2;
      if (filled) {
        if (dist <= 1.0) bm.cells[r * bm.width + c] = paintVal;
      } else {
        const innerDist =
          ((c - cx) / Math.max(0.1, rx - 1.0)) ** 2 +
          ((r - cy) / Math.max(0.1, ry - 1.0)) ** 2;
        if (dist <= 1.0 && innerDist >= 0.72) {
          bm.cells[r * bm.width + c] = paintVal;
        }
      }
    }
  }
}

export function shiftPixelBitmap(bm: PixelBitmap, dc: number, dr: number): PixelBitmap {
  const next = new Array(bm.width * bm.height).fill(false);
  for (let r = 0; r < bm.height; r++) {
    for (let c = 0; c < bm.width; c++) {
      const nc = c + dc;
      const nr = r + dr;
      if (nc >= 0 && nr >= 0 && nc < bm.width && nr < bm.height) {
        next[nr * bm.width + nc] = bm.cells[r * bm.width + c];
      }
    }
  }
  return { ...bm, cells: next };
}

// ---------- Vector Photoshop / Illustrator Geometry ----------

function perpDistance(
  p: { x: number; y: number },
  a: { x: number; y: number },
  b: { x: number; y: number }
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-6) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / Math.sqrt(len2);
}

function simplifyStroke(
  pts: Array<{ x: number; y: number }>,
  eps: number
): Array<{ x: number; y: number }> {
  if (pts.length <= 2) return pts;
  const start = pts[0];
  const end = pts[pts.length - 1];
  let maxD = 0;
  let maxIdx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = perpDistance(pts[i], start, end);
    if (d > maxD) {
      maxD = d;
      maxIdx = i;
    }
  }
  if (maxD > eps) {
    const left = simplifyStroke(pts.slice(0, maxIdx + 1), eps);
    const right = simplifyStroke(pts.slice(maxIdx), eps);
    return [...left.slice(0, -1), ...right];
  }
  return [start, end];
}

/**
 * Illustrator Blob Brush / Photoshop Freehand Ink:
 * Converts a polyline stroke with radius into a smooth closed TrueType contour.
 */
export function buildBlobBrushContour(
  rawPts: Array<{ x: number; y: number }>,
  radiusUnits: number
): GlyphContour | null {
  const r = Math.max(8, radiusUnits);
  if (rawPts.length === 0) return null;

  // Single tap -> clean circle
  const filtered: Array<{ x: number; y: number }> = [rawPts[0]];
  for (let i = 1; i < rawPts.length; i++) {
    const prev = filtered[filtered.length - 1];
    if (Math.hypot(rawPts[i].x - prev.x, rawPts[i].y - prev.y) >= 4) {
      filtered.push(rawPts[i]);
    }
  }

  if (filtered.length < 2) {
    return createEllipseContour(
      filtered[0].x - r,
      filtered[0].y - r,
      filtered[0].x + r,
      filtered[0].y + r
    );
  }

  const pts = simplifyStroke(filtered, Math.max(4, r * 0.14));
  if (pts.length < 2) {
    return createEllipseContour(
      filtered[0].x - r,
      filtered[0].y - r,
      filtered[0].x + r,
      filtered[0].y + r
    );
  }

  const normals: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    normals.push({ x: -dy / len, y: dx / len });
  }

  const leftRail: PathPoint[] = [];
  const rightRail: PathPoint[] = [];
  for (let i = 0; i < pts.length; i++) {
    leftRail.push({
      x: Math.round(pts[i].x + normals[i].x * r),
      y: Math.round(pts[i].y + normals[i].y * r),
      on_curve: true,
    });
    rightRail.push({
      x: Math.round(pts[i].x - normals[i].x * r),
      y: Math.round(pts[i].y - normals[i].y * r),
      on_curve: true,
    });
  }

  // Semicircular endcaps
  const startCap: PathPoint[] = [];
  const startAng = Math.atan2(-normals[0].y, -normals[0].x);
  const startCenter = pts[0];
  for (let k = 1; k <= 4; k++) {
    const a = startAng + (Math.PI * k) / 5;
    startCap.push({
      x: Math.round(startCenter.x + Math.cos(a) * r),
      y: Math.round(startCenter.y + Math.sin(a) * r),
      on_curve: true,
    });
  }

  const endCap: PathPoint[] = [];
  const nLast = normals[normals.length - 1];
  const endAng = Math.atan2(nLast.y, nLast.x);
  const endCenter = pts[pts.length - 1];
  for (let k = 1; k <= 4; k++) {
    const a = endAng + (Math.PI * k) / 5;
    endCap.push({
      x: Math.round(endCenter.x + Math.cos(a) * r),
      y: Math.round(endCenter.y + Math.sin(a) * r),
      on_curve: true,
    });
  }

  const combined = [...leftRail, ...endCap, ...rightRail.reverse(), ...startCap];
  // Smooth dense on-curve chains gently while keeping corners
  return { points: combined };
}

export function createRectContour(
  x0: number,
  y0: number,
  x1: number,
  y1: number
): GlyphContour {
  const minX = Math.round(Math.min(x0, x1));
  const maxX = Math.round(Math.max(x0, x1));
  const minY = Math.round(Math.min(y0, y1));
  const maxY = Math.round(Math.max(y0, y1));
  return {
    points: [
      { x: minX, y: minY, on_curve: true },
      { x: minX, y: maxY, on_curve: true },
      { x: maxX, y: maxY, on_curve: true },
      { x: maxX, y: minY, on_curve: true },
    ],
  };
}

export function createEllipseContour(
  x0: number,
  y0: number,
  x1: number,
  y1: number
): GlyphContour {
  const cx = (x0 + x1) * 0.5;
  const cy = (y0 + y1) * 0.5;
  const rx = Math.abs(x1 - x0) * 0.5;
  const ry = Math.abs(y1 - y0) * 0.5;
  // 8-segment TrueType quadratic spline approximation
  const pts: PathPoint[] = [];
  const segs = 8;
  const tanHalf = Math.tan(Math.PI / segs);
  for (let i = 0; i < segs; i++) {
    const a0 = (i * 2 * Math.PI) / segs;
    const a1 = ((i + 1) * 2 * Math.PI) / segs;
    const px = cx + rx * Math.cos(a0);
    const py = cy + ry * Math.sin(a0);
    const cxOff = px - rx * Math.sin(a0) * tanHalf;
    const cyOff = py + ry * Math.cos(a0) * tanHalf;
    // Clockwise in Y-up for TrueType outer winding: invert angle sign
    const _a1 = a1;
    void _a1;
    pts.push({ x: Math.round(px), y: Math.round(py), on_curve: true });
    pts.push({ x: Math.round(cxOff), y: Math.round(cyOff), on_curve: false });
  }
  return { points: pts.reverse() };
}

export interface FontBBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  cx: number;
  cy: number;
  w: number;
  h: number;
}

export function getContoursBBox(
  contours: GlyphContour[],
  selectedIdx: number | null = null
): FontBBox | null {
  const list =
    selectedIdx !== null && contours[selectedIdx] ? [contours[selectedIdx]] : contours;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of list) {
    for (const p of c.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!Number.isFinite(minX)) return null;
  return {
    minX,
    minY,
    maxX,
    maxY,
    cx: (minX + maxX) * 0.5,
    cy: (minY + maxY) * 0.5,
    w: Math.max(1, maxX - minX),
    h: Math.max(1, maxY - minY),
  };
}

export type TransformHandle =
  | "nw"
  | "n"
  | "ne"
  | "e"
  | "se"
  | "s"
  | "sw"
  | "w"
  | "rotate"
  | "move";

export function getBBoxHandlePositions(bbox: FontBBox): Record<Exclude<TransformHandle, "move">, [number, number]> {
  return {
    nw: [bbox.minX, bbox.maxY],
    n: [bbox.cx, bbox.maxY],
    ne: [bbox.maxX, bbox.maxY],
    e: [bbox.maxX, bbox.cy],
    se: [bbox.maxX, bbox.minY],
    s: [bbox.cx, bbox.minY],
    sw: [bbox.minX, bbox.minY],
    w: [bbox.minX, bbox.cy],
    rotate: [bbox.cx, bbox.maxY + Math.max(60, bbox.h * 0.14)],
  };
}

export function hitTestContour(
  contours: GlyphContour[],
  fx: number,
  fy: number,
  tolUnits: number
): number | null {
  for (let ci = contours.length - 1; ci >= 0; ci--) {
    const pts = contours[ci].points;
    if (pts.length < 2) continue;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    if (
      fx >= minX - tolUnits &&
      fx <= maxX + tolUnits &&
      fy >= minY - tolUnits &&
      fy <= maxY + tolUnits
    ) {
      // Point-in-polygon check or near boundary
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const xi = pts[i].x;
        const yi = pts[i].y;
        const xj = pts[j].x;
        const yj = pts[j].y;
        const intersect =
          yi > fy !== yj > fy &&
          fx < ((xj - xi) * (fy - yi)) / (yj - yi + 1e-9) + xi;
        if (intersect) inside = !inside;
        if (perpDistance({ x: fx, y: fy }, pts[i], pts[j]) <= tolUnits &&
            fx >= Math.min(xi, xj) - tolUnits &&
            fx <= Math.max(xi, xj) + tolUnits &&
            fy >= Math.min(yi, yj) - tolUnits &&
            fy <= Math.max(yi, yj) + tolUnits) {
          return ci;
        }
      }
      if (inside) return ci;
    }
  }
  return null;
}

export function eraseVectorAt(
  contours: GlyphContour[],
  fx: number,
  fy: number,
  radiusUnits: number
): GlyphContour[] {
  const hitIdx = hitTestContour(contours, fx, fy, radiusUnits * 0.65);
  if (hitIdx !== null) {
    return contours.filter((_, idx) => idx !== hitIdx);
  }
  return contours
    .map((c) => ({
      points: c.points.filter((p) => Math.hypot(p.x - fx, p.y - fy) > radiusUnits),
    }))
    .filter((c) => c.points.length >= 3);
}

export function translateContours(
  contours: GlyphContour[],
  targetIdx: number | null,
  dx: number,
  dy: number
): GlyphContour[] {
  return contours.map((c, ci) =>
    targetIdx === null || targetIdx === ci
      ? {
          points: c.points.map((p) => ({
            ...p,
            x: Math.round(p.x + dx),
            y: Math.round(p.y + dy),
          })),
        }
      : c
  );
}

export function scaleContoursFromPivot(
  contours: GlyphContour[],
  targetIdx: number | null,
  pivotX: number,
  pivotY: number,
  sx: number,
  sy: number
): GlyphContour[] {
  return contours.map((c, ci) =>
    targetIdx === null || targetIdx === ci
      ? {
          points: c.points.map((p) => ({
            ...p,
            x: Math.round(pivotX + (p.x - pivotX) * sx),
            y: Math.round(pivotY + (p.y - pivotY) * sy),
          })),
        }
      : c
  );
}

export function rotateContoursAround(
  contours: GlyphContour[],
  targetIdx: number | null,
  cx: number,
  cy: number,
  angleRad: number
): GlyphContour[] {
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  return contours.map((c, ci) =>
    targetIdx === null || targetIdx === ci
      ? {
          points: c.points.map((p) => {
            const dx = p.x - cx;
            const dy = p.y - cy;
            return {
              ...p,
              x: Math.round(cx + dx * cos - dy * sin),
              y: Math.round(cy + dx * sin + dy * cos),
            };
          }),
        }
      : c
  );
}

/**
 * Compute sensible default Thai anchor pins (@top, @tone, @bottom) from a glyph's actual bbox.
 */
export function computeDefaultAnchors(
  glyph: EditableGlyph,
  project: SaraForgeProject,
  isTall: boolean,
  isDeepDescender: boolean
): GlyphAnchor[] {
  const bbox = getContoursBBox(glyph.contours, null);
  const upem = project.units_per_em || 1000;
  const minX = bbox ? bbox.minX : 60;
  const maxX = bbox ? bbox.maxX : Math.max(240, glyph.advance_width - 40);
  const minY = bbox ? bbox.minY : 0;
  const maxY = bbox ? bbox.maxY : Math.round(upem * 0.55);

  const topX = isTall
    ? Math.round(minX + (maxX - minX) * 0.38)
    : Math.round((minX + maxX) * 0.5);
  const topY = Math.round(maxY + upem * 0.025);
  const toneY = Math.round(maxY + upem * 0.22);
  const botX = Math.round((minX + maxX) * 0.5);
  const botY = isDeepDescender
    ? Math.round(minY + project.thai_fix.lower_mark_dy)
    : Math.round(minY - upem * 0.03);

  return [
    { name: "top", x: topX, y: topY },
    { name: "tone", x: topX, y: toneY },
    { name: "bottom", x: botX, y: botY },
  ];
}

export function drawContoursPath(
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
          const mx = (p.x + next.x) * 0.5;
          const my = (p.y + next.y) * 0.5;
          const [ex, ey] = mapPt(mx, my);
          ctx.quadraticCurveTo(cx, cy, ex, ey);
          i += 1;
        }
      }
    }
    ctx.closePath();
  }
}
