# SaraForge (สระฟอร์จ)

**Thai & English Game Font Studio** — แอปพลิเคชัน Desktop (Rust + Tauri v2) สำหรับสร้าง แก้ไขรายตัวอักษร รวมฟอนต์ และส่งออกฟอนต์สำหรับงาน Mod เกมไทย–อังกฤษโดยเฉพาะ

## ดาวน์โหลดเวอร์ชันพร้อมใช้ (Windows x64)

- **GitHub Releases:** [Download Latest Release](https://github.com/FordenHillson/SaraForge/releases/latest)
  - `SaraForge_x.x.x_x64-setup.exe` (NSIS Installer)
  - `SaraForge_x.x.x_x64_en-US.msi` (MSI Installer)
  - `SaraForge-windows-x64-portable.zip` (Portable `saraforge.exe` + `saraforge-cli.exe`)

## ความสามารถหลัก (Key Features)

1. **Setup & Sources (`1. ตั้งค่าและฟอนต์ต้นทาง`)**
   - สร้างฟอนต์ใหม่ตั้งแต่ศูนย์ (Pixel Grid / Vector) หรือนำเข้า `.ttf` / `.otf` / `.ttc` (เลือก Face ใน `.ttc` และเลือกฟอนต์ระบบ Windows ได้ทันที)
   - พรีเซ็ตพร้อมใช้สำหรับเอนจินเกม: **Unity TextMeshPro**, **Godot 4**, **RPG Maker / Ren'Py**, **BMFont Classic**, **Unreal Engine**
2. **Glyph Studio (`2. วาดและแก้รายตัว`)**
   - ตารางช่องตัวอักษรพร้อมตัวอักษรไกด์และป้ายสถานะครบชุด (`ก–ฮ` พร้อมแท็กหางยาว/เชิงตัดได้/เชิงลึก, สระ-วรรณยุกต์, `๐–๙`, ช่อง PUA `U+F700–U+F71A`, `A–Z`, `a–z`, `0–9`, สัญลักษณ์, `U+200B`)
   - Hybrid Canvas: **Pixel Grid** (แปลงเป็น TrueType Vector เหลี่ยมคม 1:1), **Vector Bézier**, **Anchor Pin**
   - เส้นไกด์ภาษาไทย 5 ระดับ, Ghost Overlay, Live Thai Combination Strip, นำเข้า SVG, Auto-Trace PNG, และส่งออก/ตัดแบ่ง **Template Sheet (`.png` / `.svg`)** สำหรับวาดใน Procreate / Photoshop / Aseprite
3. **Thai Fix & Metrics (`3. แก้สระไทยและเมทริกซ์`)**
   - Auto-Match ขนาดและ Baseline ไทยเทียบอังกฤษ
   - Safe-Zone Clipping Solver ป้องกันสระบน-ล่างโดนกล่องข้อความเกมตัดขาด
   - สร้างตาราง OpenType `GDEF` / `GSUB` (`ccmp` ตัดเชิง `ญ`/`ฐ`) / `GPOS` (`mark` + `mkmk`) และชุด **Thai PUA (`U+F700–U+F71A` / กำหนดเอง)**
4. **Game Preview (`4. พรีวิวในฉากเกม`)**
   - เปรียบเทียบ 3 โหมดสดๆ: **OpenType Shaped (`rustybuzz`)** vs **Raw Unshaped** vs **PUA Shifted**
   - ชุดประโยคทดสอบสระลอย-ซ้อน-จม และอัปโหลดภาพสกรีนช็อตเกมมาซ้อนดูผลจริงได้
5. **Multi-Target & Batch Export (`5. ส่งออกไฟล์`)**
   - Patched `.ttf` / `.otf`
   - BMFont `.fnt` (Text / XML / Binary `BMF\x03`) + `.png` / `.tga` / `.dds` พร้อม **Stroke, Drop Shadow, Padding & Edge Extrude**
   - Pure-Rust **SDF / MSDF** Atlas (`fdsm`) + JSON สำหรับ Unity TextMeshPro และ Shader
   - PUA Mapping Pack (`.json` / `.csv` / `.tbl` + Helper C# / JS) และ `saraforge-cli`

## พัฒนาจากซอร์สโค้ด (Build from Source)

```powershell
npm install
npm run tauri dev
```

ทดสอบชุด Core & Integration Tests:

```powershell
cargo test --workspace
npx tsc --noEmit
npm run build
```
