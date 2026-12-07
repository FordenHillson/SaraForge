use image::{Rgba, RgbaImage};

use crate::project::AtlasEffectConfig;

/// Apply stroke/outline, drop shadow, and padding/edge-extrusion to a glyph alpha mask.
/// Returns (padded RGBA glyph sprite, extra left offset, extra top offset).
pub fn render_glyph_with_effects(
    alpha: &[u8],
    gw: u32,
    gh: u32,
    effects: &AtlasEffectConfig,
) -> (RgbaImage, i32, i32) {
    let stroke_r = effects.stroke_width.max(0.0).ceil() as i32;
    let blur_r = effects.shadow_blur.max(0.0).ceil() as i32;
    let pad_left = stroke_r.max((-effects.shadow_offset_x).max(0) + blur_r);
    let pad_right = stroke_r.max(effects.shadow_offset_x.max(0) + blur_r);
    let pad_top = stroke_r.max((-effects.shadow_offset_y).max(0) + blur_r);
    let pad_bot = stroke_r.max(effects.shadow_offset_y.max(0) + blur_r);

    let out_w = (gw as i32 + pad_left + pad_right).max(1) as u32;
    let out_h = (gh as i32 + pad_top + pad_bot).max(1) as u32;

    // 1. Place normalized alpha in padded buffer
    let mut fill_a = vec![0.0f32; (out_w * out_h) as usize];
    for y in 0..gh {
        for x in 0..gw {
            let v = alpha[(y * gw + x) as usize] as f32 / 255.0;
            let ox = (x as i32 + pad_left) as u32;
            let oy = (y as i32 + pad_top) as u32;
            fill_a[(oy * out_w + ox) as usize] = v;
        }
    }

    // 2. Exact 2D Euclidean Distance Transform for crisp stroke (Felzenszwalb-Huttenlocher)
    let stroke_a = if effects.stroke_width > 0.05 && effects.stroke_color[3] > 0 {
        let dist = euclidean_distance_field(&fill_a, out_w as usize, out_h as usize, 0.35);
        let sw = effects.stroke_width;
        dist.into_iter()
            .map(|d| {
                if d <= sw {
                    1.0
                } else if d < sw + 1.0 {
                    (sw + 1.0 - d).clamp(0.0, 1.0)
                } else {
                    0.0
                }
            })
            .collect::<Vec<f32>>()
    } else {
        vec![0.0f32; (out_w * out_h) as usize]
    };

    // 3. Drop shadow (combined fill+stroke silhouette shifted & box-blurred)
    let has_shadow = (effects.shadow_offset_x != 0 || effects.shadow_offset_y != 0 || effects.shadow_blur > 0.0)
        && effects.shadow_color[3] > 0;
    let shadow_a = if has_shadow {
        let mut shifted = vec![0.0f32; (out_w * out_h) as usize];
        for y in 0..out_h as i32 {
            for x in 0..out_w as i32 {
                let sx = x - effects.shadow_offset_x;
                let sy = y - effects.shadow_offset_y;
                if sx >= 0 && sx < out_w as i32 && sy >= 0 && sy < out_h as i32 {
                    let sidx = (sy as u32 * out_w + sx as u32) as usize;
                    shifted[(y as u32 * out_w + x as u32) as usize] = fill_a[sidx].max(stroke_a[sidx]);
                }
            }
        }
        if blur_r > 0 {
            box_blur(&shifted, out_w as usize, out_h as usize, blur_r as usize)
        } else {
            shifted
        }
    } else {
        vec![0.0f32; (out_w * out_h) as usize]
    };

    // 4. Composite: Shadow -> Stroke -> Fill
    let mut img = RgbaImage::from_pixel(out_w, out_h, Rgba([0, 0, 0, 0]));
    for y in 0..out_h {
        for x in 0..out_w {
            let idx = (y * out_w + x) as usize;
            let mut px = [0.0f32; 4];

            if shadow_a[idx] > 0.0 {
                let sa = shadow_a[idx] * (effects.shadow_color[3] as f32 / 255.0);
                px = alpha_over(px, effects.shadow_color, sa);
            }
            if stroke_a[idx] > 0.0 {
                let st_a = stroke_a[idx] * (effects.stroke_color[3] as f32 / 255.0);
                px = alpha_over(px, effects.stroke_color, st_a);
            }
            if fill_a[idx] > 0.0 {
                let fa = fill_a[idx] * (effects.fill_color[3] as f32 / 255.0);
                px = alpha_over(px, effects.fill_color, fa);
            }

            img.put_pixel(
                x,
                y,
                Rgba([
                    (px[0] * 255.0).round().clamp(0.0, 255.0) as u8,
                    (px[1] * 255.0).round().clamp(0.0, 255.0) as u8,
                    (px[2] * 255.0).round().clamp(0.0, 255.0) as u8,
                    (px[3] * 255.0).round().clamp(0.0, 255.0) as u8,
                ]),
            );
        }
    }

    (img, pad_left, pad_top)
}

fn alpha_over(dst: [f32; 4], src_rgba: [u8; 4], src_a: f32) -> [f32; 4] {
    let sr = src_rgba[0] as f32 / 255.0;
    let sg = src_rgba[1] as f32 / 255.0;
    let sb = src_rgba[2] as f32 / 255.0;
    let out_a = src_a + dst[3] * (1.0 - src_a);
    if out_a <= 1e-6 {
        return [0.0; 4];
    }
    [
        (sr * src_a + dst[0] * dst[3] * (1.0 - src_a)) / out_a,
        (sg * src_a + dst[1] * dst[3] * (1.0 - src_a)) / out_a,
        (sb * src_a + dst[2] * dst[3] * (1.0 - src_a)) / out_a,
        out_a,
    ]
}

fn euclidean_distance_field(mask: &[f32], w: usize, h: usize, threshold: f32) -> Vec<f32> {
    const INF: f32 = 1e12;
    let mut f = vec![INF; w * h];
    for i in 0..(w * h) {
        if mask[i] >= threshold {
            f[i] = 0.0;
        }
    }

    // 1D vertical pass
    let mut d = vec![0.0f32; w * h];
    let mut v = vec![0usize; w.max(h)];
    let mut z = vec![0.0f32; w.max(h) + 1];

    for x in 0..w {
        let mut k = 0usize;
        v[0] = 0;
        z[0] = -INF;
        z[1] = INF;
        for q in 1..h {
            let fq = f[q * w + x];
            let mut s = ((fq + (q * q) as f32) - (f[v[k] * w + x] + (v[k] * v[k]) as f32))
                / (2.0 * (q as f32 - v[k] as f32));
            while s <= z[k] {
                if k == 0 {
                    break;
                }
                k -= 1;
                s = ((fq + (q * q) as f32) - (f[v[k] * w + x] + (v[k] * v[k]) as f32))
                    / (2.0 * (q as f32 - v[k] as f32));
            }
            k += 1;
            v[k] = q;
            z[k] = s;
            z[k + 1] = INF;
        }
        let mut k_scan = 0usize;
        for q in 0..h {
            while z[k_scan + 1] < q as f32 {
                k_scan += 1;
            }
            let diff = q as f32 - v[k_scan] as f32;
            d[q * w + x] = diff * diff + f[v[k_scan] * w + x];
        }
    }

    // 1D horizontal pass
    let mut out = vec![0.0f32; w * h];
    for y in 0..h {
        let mut k = 0usize;
        v[0] = 0;
        z[0] = -INF;
        z[1] = INF;
        for q in 1..w {
            let dq = d[y * w + q];
            let mut s = ((dq + (q * q) as f32) - (d[y * w + v[k]] + (v[k] * v[k]) as f32))
                / (2.0 * (q as f32 - v[k] as f32));
            while s <= z[k] {
                if k == 0 {
                    break;
                }
                k -= 1;
                s = ((dq + (q * q) as f32) - (d[y * w + v[k]] + (v[k] * v[k]) as f32))
                    / (2.0 * (q as f32 - v[k] as f32));
            }
            k += 1;
            v[k] = q;
            z[k] = s;
            z[k + 1] = INF;
        }
        let mut k_scan = 0usize;
        for q in 0..w {
            while z[k_scan + 1] < q as f32 {
                k_scan += 1;
            }
            let diff = q as f32 - v[k_scan] as f32;
            out[y * w + q] = (diff * diff + d[y * w + v[k_scan]]).sqrt();
        }
    }

    out
}

fn box_blur(src: &[f32], w: usize, h: usize, r: usize) -> Vec<f32> {
    let mut tmp = vec![0.0f32; w * h];
    let mut dst = vec![0.0f32; w * h];
    let norm = (2 * r + 1) as f32;
    for y in 0..h {
        for x in 0..w {
            let mut sum = 0.0;
            for dx in -(r as isize)..=(r as isize) {
                let sx = (x as isize + dx).clamp(0, w as isize - 1) as usize;
                sum += src[y * w + sx];
            }
            tmp[y * w + x] = sum / norm;
        }
    }
    for y in 0..h {
        for x in 0..w {
            let mut sum = 0.0;
            for dy in -(r as isize)..=(r as isize) {
                let sy = (y as isize + dy).clamp(0, h as isize - 1) as usize;
                sum += tmp[sy * w + x];
            }
            dst[y * w + x] = sum / norm;
        }
    }
    dst
}

/// Extrude border pixels of a packed sub-rectangle into surrounding gutter to prevent texture bleed.
pub fn extrude_rect_edges(atlas: &mut RgbaImage, rx: u32, ry: u32, rw: u32, rh: u32, extrude: u32) {
    if extrude == 0 || rw == 0 || rh == 0 {
        return;
    }
    let aw = atlas.width();
    let ah = atlas.height();
    for e in 1..=extrude {
        // Top & Bottom edges
        for x in rx..(rx + rw) {
            if ry >= e {
                let p = *atlas.get_pixel(x, ry);
                atlas.put_pixel(x, ry - e, p);
            }
            if ry + rh - 1 + e < ah {
                let p = *atlas.get_pixel(x, ry + rh - 1);
                atlas.put_pixel(x, ry + rh - 1 + e, p);
            }
        }
        // Left & Right edges
        for y in ry..(ry + rh) {
            if rx >= e {
                let p = *atlas.get_pixel(rx, y);
                atlas.put_pixel(rx - e, y, p);
            }
            if rx + rw - 1 + e < aw {
                let p = *atlas.get_pixel(rx + rw - 1, y);
                atlas.put_pixel(rx + rw - 1 + e, y, p);
            }
        }
    }
}
