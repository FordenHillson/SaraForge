# SaraForge (`สระฟอร์จ`) — Agent Guidelines

## Design System Governance
1. **Primary Visual Spec**: Follow `DESIGN.md` (LongCipher / Vercel Web Interface & Design System Guidelines) at the repository root.
   - Monochrome precision: Light (`#ffffff` canvas, `#171717` ink) and Dark (`#0a0a0a` canvas, `#ededed` ink).
   - **Shadow-as-border**: Use subtle 1px ring shadows (`box-shadow: 0 0 0 1px ...`) instead of heavy solid borders.
   - **Workflow Accents (Restrained, Functional Only)**:
     - Develop Blue (`#0a72ef`) — active step, primary focus ring, selection
     - Ship Red (`#ff5b4f`) — clipping/missing-glyph warnings, destructive confirmations
     - Preview Pink (`#de1d8d`) — live baseline/safe-zone overlay guides
   - **Typography**: `Geist` + `Geist Mono` + `IBM Plex Sans Thai` (bundled locally via `@fontsource/*`, 100% offline). Use `font-variant-numeric: tabular-nums` on all metrics, codepoints, and pixel sizes. Apply tight negative letter-spacing only on English display headings — NEVER apply negative letter-spacing to Thai text.
2. **Modern Web Guidance**: Always apply Modern CSS & HTML standards (`@layer reset, base, theme, components, utilities`, `light-dark()`, native `<dialog>` with `showModal()` and `overscroll-behavior: contain`, native `[popover]`, `accent-color`, accessible `tablist`, IME-safe `Enter` handling checking `event.isComposing || event.keyCode === 229`, `prefers-reduced-motion`).
3. **Browser Support Policy**:
   - **Target Runtime:** Tauri v2 WebView2 (Chromium 158+ on Windows).
   - **Policy:** Baseline Newly Available features (`light-dark()`, native `<dialog>`, `[popover]`, `@layer`, `@scope`, `accent-color`) are allowed without heavy external polyfills; keep lightweight progressive fallbacks (`<= 20` lines) where helpful (e.g., `closedby` pointer-outside fallback and `@media (prefers-color-scheme: dark)` token fallback).
4. **Anti-Slop (Impeccable & Unslop)**:
   - No decorative eyebrow tags, no glowing live dots, no redundant subtitles explaining obvious controls, no cards nested inside cards, no `transition: all`, no ungrounded telemetry.
   - Active voice, specific button labels ("Export Selected Targets" instead of "Continue"), constructive error messages with clear recovery paths.

## Rust & Build Rules
- Active Rust toolchain: `stable-x86_64-pc-windows-gnu`.
- Keep `crates/saraforge-core` 100% pure Rust (zero MSVC/C++ native build dependencies).
- Always run `cargo test --workspace`, `npx tsc --noEmit`, and `npm run build` after meaningful changes.
