# คู่มือส่งมอบระบบ Digital Health Link Center
**หน่วยงานรับมอบ:** กลุ่มงานสุขภาพดิจิทัล สำนักงานสาธารณสุขจังหวัดนครนายก  
**URL เว็บไซต์หลัก:** `https://tithitac2022-blip.github.io/digital-health-link-center/`  
**Repository ต้นทาง:** `tithitac2022-blip/digital-health-link-center` (Branch: `main`)  
**รูปแบบการให้บริการ:** ฟรี 100% (GitHub Pages + Google Sheets + Google Apps Script — ไม่มีค่าใช้จ่าย ไม่ต้องเปิด Billing และไม่พึ่งพา Google OAuth / Google Cloud Console)

---

## 1. โครงสร้าง Source Code ฉบับสมบูรณ์

| ไฟล์ / โฟลเดอร์ | บทบาทหน้าที่ |
|---|---|
| `index.html` | หน้าเว็บไซต์หลักฉบับสมบูรณ์ (UI, ระบบค้นหา, สลับมุมมองตามภารกิจ/ตามหน่วยงาน, ข้อมูลตั้งต้น 75 ระบบงาน / 11 หมวดภารกิจ / 11 กลุ่มหน่วยงาน, หน้าตั้งรหัสผ่านครั้งแรก First-Time Setup, หน้าต่างเข้าสู่ระบบ Username/Password พร้อมปุ่มแสดง/ซ่อนรหัสผ่าน, หน้าต่างเปลี่ยนรหัสผ่าน และ Modal จัดการลิงก์/หมวดหมู่/หน่วยงาน/ผู้ใช้งาน/ประวัติ/ถังขยะ) |
| `google-apps-script/Code.gs` | Backend API บน Google Apps Script ทำหน้าที่สร้างและตรวจสอบรหัสเปิดใช้งานแบบใช้ครั้งเดียว (`generateFirstTimeActivationCode`), ตรวจสอบ Username & Password ด้วย **PBKDF2-HMAC-SHA256** (100,000 รอบ + Salt สุ่ม), จัดการเซสชัน (`Sessions` แบบ SHA-256 Token Hash มีวันหมดอายุ 8 ชั่วโมง), ป้องกัน Brute Force (ล็อก 15 นาทีหลังผิด 5 ครั้ง), ตรวจสอบสิทธิ์ RBAC สดทุกคำขอ, ป้องกัน Race Condition ด้วย `LockService`, Rate Limit, Soft Delete และบันทึก `AuditLog` (ก่อน/หลังแก้ไข) |
| `.github/workflows/deploy.yml` | GitHub Actions Workflow สำหรับตรวจสอบ TypeScript (`npm run lint`), Build (`npm run build`) และ Deploy โฟลเดอร์ `dist/` ไปยัง GitHub Pages อัตโนมัติทุกครั้งที่ Push เข้า `main` |
| `vite.config.ts` | ตั้งค่า Vite base path (`/digital-health-link-center/`), คัดลอก `.nojekyll` และฉีดค่า `VITE_APPS_SCRIPT_API_URL` ตอน Build จาก GitHub Repository Variables |
| `package.json`, `package-lock.json` | รายการ Dependencies และ Lockfile สำหรับ Build อัตโนมัติบน Node.js 24 |
| `.env.example` | ตัวอย่างตัวแปรสาธารณะฝั่ง Frontend (`VITE_APPS_SCRIPT_API_URL`) — ไม่มีรหัสผ่านหรือ Secret |
| `GOOGLE_SHEETS_SETUP.md` | คู่มือการติดตั้งและการเปิดใช้งาน First-Time Setup แบบย่อ |
| `HANDOVER_MANUAL.md` | คู่มือส่งมอบงานและการบริหารจัดการต่อเนื่องฉบับนี้ |

---

## 2. โครงสร้างฐานข้อมูลกลาง (Google Sheets)

ฐานข้อมูลใช้ไฟล์ **Google Sheets เดิม** โดยประกอบด้วย 6 แท็บ (ฟังก์ชัน `setupDatabase()` ทำงานแบบ Non-destructive สร้างเฉพาะแท็บ/คอลัมน์ที่ยังไม่มี **ไม่ลบหรือรีเซ็ตข้อมูลเดิม**):

1. **`Links`** — เก็บรายการระบบงานทั้งหมด (75 ระบบตั้งต้น + รายการที่เพิ่มใหม่)
   - คอลัมน์: `id`, `name`, `url`, `description`, `topics_json`, `orgs_json`, `owner_org`, `org_level`, `visible`, `sort_order`, `is_deleted`, `created_at`, `updated_at`, `deleted_at`
2. **`Topics`** — หมวดภารกิจ (11 หมวดตั้งต้น)
   - คอลัมน์: `id`, `title`, `subtitle`, `icon`, `keywords`, `sort_order`, `is_deleted`, `updated_at`, `deleted_at`
3. **`Organizations`** — กลุ่มหน่วยงาน กรม กอง สำนัก เขตสุขภาพ และจังหวัด (11 กลุ่มตั้งต้น)
   - คอลัมน์: `id`, `title`, `subtitle`, `icon`, `keywords`, `sort_order`, `is_deleted`, `updated_at`, `deleted_at`
4. **`AuditLog`** — ประวัติการเปลี่ยนแปลงข้อมูลและเหตุการณ์ด้านความปลอดภัยพร้อม Snapshot ก่อน/หลังแก้ไข
   - คอลัมน์: `id`, `timestamp`, `action`, `entity_type`, `entity_id`, `entity_name`, `detail`, `actor`, `before_json`, `after_json`
   - ค่า `actor` ถูกดึงจากชื่อผู้ใช้งานใน Session ฝั่ง Backend เท่านั้น และ **ไม่บันทึกรหัสผ่าน Activation Code หรือ Session Token ลงใน AuditLog**
5. **`Users`** — ฐานข้อมูลบัญชีผู้ดูแลระบบและสิทธิ์ (RBAC)
   - คอลัมน์: `username`, `display_name`, `role` (`super_admin` / `admin`), `status` (`Active` / `Suspended` / `Revoked`), `password_hash` (`pbkdf2_sha256$100000$<salt>$<hash>` — **ไม่เก็บรหัสผ่านแบบ Plain Text**), `must_change_password`, `failed_login_count`, `locked_until`, `created_at`, `created_by`, `updated_at`, `updated_by`, `last_login_at`
6. **`Sessions`** — ฐานข้อมูลเซสชันการเข้าสู่ระบบฝั่ง Backend
   - คอลัมน์: `session_id`, `token_hash` (SHA-256 ของ Session Token), `username`, `role`, `created_at`, `expires_at` (+8 ชม.), `last_seen_at`, `revoked`, `revoked_at`, `revoke_reason`

---

## 3. การตั้งค่า Google Apps Script และการเปิดใช้งานครั้งแรก (First-Time Setup)

1. เปิดไฟล์ Google Sheets ฐานข้อมูลกลางของหน่วยงาน → เมนู **ส่วนขยาย (Extensions)** → **Apps Script**
2. วางโค้ดทั้งหมดจาก `google-apps-script/Code.gs` ลงในไฟล์ `Code.gs` แล้วกด **บันทึก (Save)**
3. เลือกและกด **เรียกใช้ (Run)** ฟังก์ชันตามลำดับ:
   - **`setupDatabase`** — ไม่ลบข้อมูลเดิม สร้างแท็บ `Users` และ `Sessions` พร้อมสร้างแถวบัญชี Super Admin หลักเพียงบัญชีเดียวคือ **`digitalhealthnayok@gmail.com`** (ไม่ฝังรหัสผ่านไว้ในโค้ด)
   - **`generateFirstTimeActivationCode`** — สร้างรหัสเปิดใช้งานแบบใช้ครั้งเดียว (`XXXX-XXXX-XXXX-XXXX-XXXX` อายุ 24 ชั่วโมง) แสดงใน Execution Log เพียงครั้งเดียว และบันทึกเฉพาะค่า SHA-256 Hash ไว้ใน Script Properties
   - **`verifyBackendSetup`** — ตรวจสอบ Execution Log ว่า `minPasswordLength: 12`, `singlePrimarySuperAdmin.username: "digitalhealthnayok@gmail.com"`, `firstTimeSetup.firstTimeSetupOpen: true`, `activationCodeIssued: true` และข้อมูลใน `Links`, `Topics`, `Organizations`, `AuditLog` อยู่ครบถ้วน
4. กด **ทำให้ใช้งานได้ (Deploy)** → **จัดการการทำให้ใช้งานได้ (Manage deployments)** → แก้ไข Deployment เดิมเป็น **New version** (เพื่อรักษา Web App URL เดิม):
   - **Execute as:** `Me` (แนะนำให้เป็นบัญชีหลักของหน่วยงาน `digitalhealthnayok@gmail.com` หลังโอนความเป็นเจ้าของ)
   - **Who has access:** `Anyone`
   - คัดลอก **Web App URL** (ลงท้ายด้วย `/exec`)
5. เปิดเว็บไซต์ → กด **เข้าสู่ระบบผู้ดูแล** → กรอกรหัสเปิดใช้งานและตั้งรหัสผ่านด้วยตนเอง (≥ 12 ตัวอักษร) ในหน้า **ตั้งรหัสผ่านครั้งแรก (First-Time Setup)** → เมื่อสำเร็จ ระบบจะ **ปิดหน้า First-Time Setup ถาวร** และ **ยกเลิกรหัสเปิดใช้งานทันที**

---

## 4. การตั้งค่าตัวแปรเชื่อมต่อ (Environment Variable)

ระบบใช้ค่าสาธารณะฝั่งเบราว์เซอร์เพียง **1 ค่า** (ไม่มีรหัสผ่านหรือ Secret ใด ๆ):

| ชื่อตัวแปร (GitHub Actions Variables) | ชื่อตัวแปรตอน Build (Vite) | ตัวอย่างค่า |
|---|---|---|
| `APPS_SCRIPT_API_URL` | `VITE_APPS_SCRIPT_API_URL` | `https://script.google.com/macros/s/AKfycb.../exec` |

**วิธีตั้งค่าบน GitHub (แนะนำ — ไม่ต้องแก้โค้ดเวลาเปลี่ยน URL):**
1. เข้า GitHub Repository → **Settings → Secrets and variables → Actions → แท็บ Variables**
2. เพิ่ม/อัปเดตตัวแปร `APPS_SCRIPT_API_URL` *(หากมีตัวแปร `GOOGLE_CLIENT_ID` เดิมสามารถลบออกได้)*
3. หรือใส่โดยตรงใน `index.html` ที่บรรทัด `const APPS_SCRIPT_API_URL = '';`

---

## 5. โครงสร้างสิทธิ์ผู้ดูแลระบบ (RBAC) และมาตรการความปลอดภัย

| บทบาท | บัญชีเริ่มต้น | สิทธิ์การใช้งาน | การคุ้มครองสิทธิ์ |
|---|---|---|---|
| **Super Admin หลักของหน่วยงาน** | `digitalhealthnayok@gmail.com` *(เพียงบัญชีเดียว)* | จัดการลิงก์/หมวดหมู่/หน่วยงานทั้งหมด, กู้คืน Soft Delete, ดู Audit Log, สร้าง/ระงับ/เปิดใช้งาน/เพิกถอน/รีเซ็ตรหัสผ่านบัญชี `Admin` | **ถาวร** — ล็อกในระดับ Backend ไม่สามารถลบ ระงับ เพิกถอน หรือสร้าง Super Admin ซ้ำได้ |
| **Admin** | บัญชีที่ Super Admin สร้าง (`Active`) | เพิ่ม แก้ไข จัดลำดับ เปิด-ปิด ลบลิงก์ (Soft Delete) และเปลี่ยนรหัสผ่านของตนเอง | ไม่สามารถจัดการหมวดหมู่/หน่วยงาน กู้คืนข้อมูล ดู Audit Log หรือจัดการผู้ใช้งานอื่นได้ |
| **บุคคลทั่วไป (Public)** | ไม่ต้อง Login | ค้นหา สลับมุมมอง และเปิดลิงก์ที่เปิดแสดงทั้งหมด | ไม่มีหน้าสมัครสมาชิก ซ่อนปุ่มจัดการทั้งหมด และ Backend ปฏิเสธคำขอแก้ไข (`401`) |

**มาตรการความปลอดภัยหลักฝั่ง Backend:**
- **First-Time Setup Protection:** ยืนยันสิทธิ์ด้วย One-Time Activation Code (100-bit entropy, เก็บเฉพาะ SHA-256 Hash, หมดอายุ 24 ชม.), ล็อก 15 นาทีเมื่อกรอกผิด 5 ครั้ง, ยกเลิกรหัสอัตโนมัติเมื่อผิดสะสม 10 ครั้ง และปิดหน้าตั้งค่าครั้งแรกถาวรพร้อมลบรหัสทันทีหลังสำเร็จ
- **Password Hashing:** `PBKDF2-HMAC-SHA256` จำนวน `100,000` รอบ พร้อม Salt สุ่มขนาด 16 ไบต์เฉพาะแต่ละบัญชี และเปรียบเทียบแบบ Constant-Time
- **Forced First-Login Change สำหรับ Admin:** บัญชี `Admin` ที่สร้างใหม่หรือถูกรีเซ็ตรหัสผ่านจะถูกบังคับเปลี่ยนรหัสผ่าน (`must_change_password = true`) ก่อนดำเนินการใด ๆ ในระบบ
- **Password Policy:** รหัสผ่านต้องยาวอย่างน้อย **12 ตัวอักษร** ประกอบด้วย A-Z, a-z, 0-9 และอักขระพิเศษ (เช่น `!@#$%`) อย่างน้อยอย่างละ 1 ตัว และห้ามซ้ำกับรหัสผ่านเดิมเมื่อเปลี่ยนรหัสผ่าน
- **Brute Force Protection:** กรอกรหัสผ่านผิดครบ 5 ครั้ง บัญชีจะถูกล็อก 15 นาที (`429`) ร่วมกับ Rate Limit รายนาที
- **Session Security:** เก็บ Session Token ในหน่วยความจำ JS เท่านั้น (ไม่เก็บใน `localStorage`), ฝั่ง Backend เก็บเฉพาะ SHA-256 Hash พร้อมหมดอายุใน 8 ชั่วโมง และยกเลิกเซสชันทั้งหมดของบัญชีทันทีเมื่อเปลี่ยนรหัสผ่าน รีเซ็ตรหัสผ่าน ระงับ หรือเพิกถอนบัญชี

---

## 6. การสำรองข้อมูลและการกู้คืนข้อมูล

### 6.1 การกู้คืนรายการที่ถูกลบ (Soft Delete)
- การลบลิงก์ หมวดหมู่ หรือหน่วยงานจะตั้งค่า `is_deleted = TRUE` เท่านั้น (ไม่ลบแถวทิ้ง)
- Super Admin สามารถเข้าสู่ระบบ → กดปุ่ม **ถังขยะ** → กด **กู้คืน** เพื่อนำรายการกลับมาแสดงผลได้ทันที พร้อมบันทึกประวัติใน `AuditLog`

### 6.2 การสำรองข้อมูลรายเดือน (Google Sheets Backup)
1. เปิด Google Sheets ฐานข้อมูลกลางด้วยบัญชี `digitalhealthnayok@gmail.com`
2. เลือกเมนู **ไฟล์ (File) → ดาวน์โหลด (Download) → Microsoft Excel (.xlsx)** เก็บไว้ใน Google Drive ของหน่วยงาน (เช่น โฟลเดอร์ `Backup_DigitalHealthLinkCenter/YYYY-MM`)
3. หรือใช้ฟีเจอร์ **ไฟล์ (File) → ประวัติเวอร์ชัน (Version history)** เพื่อย้อนดูหรือกู้คืนชีตย้อนหลังได้ทันทีโดยไม่มีค่าใช้จ่าย

### 6.3 การกู้คืนรหัสผ่านฉุกเฉินของ Super Admin หลัก
หากผู้ถือครองบัญชี `digitalhealthnayok@gmail.com` ลืมรหัสผ่านหลังจากเปิดใช้งานระบบไปแล้ว:
- เปิด Google Sheets → **Extensions → Apps Script** → เลือกฟังก์ชัน **`resetPrimarySuperAdminPassword`** → กด **Run** → คัดลอกรหัสผ่านชั่วคราวใหม่จาก Execution Log แล้วเข้าสู่ระบบเพื่อตั้งรหัสผ่านใหม่ทันที *(หน้า First-Time Setup จะยังคงปิดถาวร)*

---

## 7. การอัปเดตและ Deploy เว็บไซต์

1. การเพิ่ม/แก้ไข/ลบลิงก์ หมวดหมู่ หน่วยงาน และผู้ใช้งาน **ไม่ต้องแก้โค้ดและไม่ต้อง Deploy ใหม่** — จัดการผ่านหน้าเว็บได้ทันที ข้อมูลอัปเดตสดบน Google Sheets
2. กรณีต้องการอัปเดตโค้ดเว็บไซต์:
   - แก้ไขไฟล์ใน Repository และทดสอบในเครื่องด้วยคำสั่ง:
     ```bash
     npm install
     npm run lint
     npm run build
     ```
   - Push เข้า Branch `main` → GitHub Actions (`deploy.yml`) จะ Build และ Deploy ไปยัง GitHub Pages อัตโนมัติภายใน 1–2 นาที

---

## 8. ขั้นตอนการโอนความเป็นเจ้าของระบบให้หน่วยงานอย่างสมบูรณ์

ระบบนี้ไม่ใช้ Google Cloud OAuth แล้ว จึงเหลือเพียง **2 ส่วน** ที่ต้องโอนความเป็นเจ้าของเพื่อให้หน่วยงานดูแลต่อได้โดยสมบูรณ์:

1. **โอนความเป็นเจ้าของ Google Sheets + Google Apps Script:**
   - เปิดไฟล์ Google Sheets ฐานข้อมูล → กด **แชร์ (Share)** → เพิ่ม `digitalhealthnayok@gmail.com` เป็น **Editor** → เปลี่ยนสิทธิ์เป็น **Transfer ownership (โอนความเป็นเจ้าของ)** ให้ `digitalhealthnayok@gmail.com`
   - ล็อกอินด้วย `digitalhealthnayok@gmail.com` → เปิด **Extensions → Apps Script** → กด **Deploy → New deployment** (Execute as: `Me` ซึ่งคือ `digitalhealthnayok@gmail.com`, Who has access: `Anyone`) → นำ Web App URL ใหม่ไปอัปเดตที่ตัวแปร `APPS_SCRIPT_API_URL` ใน GitHub
2. **โอนความเป็นเจ้าของ GitHub Repository (หากต้องการย้ายเข้าบัญชีหน่วยงาน):**
   - ตัวเลือกที่ 1 (รักษา URL เดิม `tithitac2022-blip.github.io/digital-health-link-center/`): เพิ่มบัญชี GitHub ของหน่วยงานเป็น Collaborator/Admin ใน Repository เดิม
   - ตัวเลือกที่ 2 (โอน Repository ไปบัญชีของหน่วยงาน): ไปที่ GitHub Repo → **Settings → General → Danger Zone → Transfer ownership** ไปยังบัญชี GitHub ของหน่วยงาน และเปิด GitHub Pages Source = `GitHub Actions`
3. **การบริหารจัดการผู้ดูแลในอนาคต:**
   - **เพิ่ม Admin:** เข้าสู่ระบบด้วย `digitalhealthnayok@gmail.com` → กด **จัดการผู้ใช้งาน** → กรอกอีเมลและชื่อ-ตำแหน่ง → กด **สร้างบัญชี Admin** → ส่งมอบรหัสผ่านชั่วคราวอย่างปลอดภัย
   - **ระงับ/เพิกถอน/รีเซ็ตรหัสผ่าน Admin:** กดปุ่มในแถวของเจ้าหน้าที่ในหน้า **จัดการผู้ใช้งาน** ได้ทันที (เซสชันเดิมของบัญชีนั้นจะถูกยกเลิกทันที)
   - **เปลี่ยนผู้รับผิดชอบถือครองบัญชีหลักหน่วยงาน:** เข้าสู่ระบบด้วย `digitalhealthnayok@gmail.com` → กดปุ่ม **เปลี่ยนรหัสผ่าน** มุมขวาบน เพื่อเปลี่ยนรหัสผ่านใหม่ทันทีทุกครั้งที่มีการเปลี่ยนผู้รับผิดชอบ
