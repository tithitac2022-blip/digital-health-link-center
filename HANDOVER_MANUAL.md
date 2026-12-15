# คู่มือส่งมอบระบบ Digital Health Link Center
**หน่วยงานรับมอบ:** กลุ่มงานสุขภาพดิจิทัล สำนักงานสาธารณสุขจังหวัดนครนายก  
**URL เว็บไซต์หลัก:** `https://tithitac2022-blip.github.io/digital-health-link-center/`  
**Repository ต้นทาง:** `tithitac2022-blip/digital-health-link-center` (Branch: `main`)  
**รูปแบบการให้บริการ:** ฟรี 100% (GitHub Pages + Google Sheets + Google Apps Script + Google Identity Services — ไม่ต้องเปิด Billing)

---

## 1. โครงสร้าง Source Code ฉบับสมบูรณ์

| ไฟล์ / โฟลเดอร์ | บทบาทหน้าที่ |
|---|---|
| `index.html` | หน้าเว็บไซต์หลักฉบับสมบูรณ์ (UI, ระบบค้นหา, สลับมุมมองตามภารกิจ/ตามหน่วยงาน, ข้อมูลตั้งต้น 75 ระบบงาน / 11 หมวดภารกิจ / 11 กลุ่มหน่วยงาน, ปุ่ม Sign in with Google, Modal จัดการลิงก์/หมวดหมู่/หน่วยงาน/ผู้ดูแล/ประวัติ/ถังขยะ) |
| `google-apps-script/Code.gs` | Backend API บน Google Apps Script ทำหน้าที่ยืนยัน Google ID Token กับ `oauth2.googleapis.com/tokeninfo`, ตรวจสอบสิทธิ์ RBAC จากชีต `Admins`, ป้องกันข้อมูลด้วย `LockService`, Rate Limit, Soft Delete และบันทึก `AuditLog` (ก่อน/หลังแก้ไข) |
| `.github/workflows/deploy.yml` | GitHub Actions Workflow สำหรับตรวจสอบ TypeScript (`npm run lint`), Build (`npm run build`) และ Deploy โฟลเดอร์ `dist/` ไปยัง GitHub Pages อัตโนมัติทุกครั้งที่ Push เข้า `main` |
| `vite.config.ts` | ตั้งค่า Vite base path (`/digital-health-link-center/`), คัดลอก `.nojekyll` และรองรับการฉีดค่า `VITE_APPS_SCRIPT_API_URL` / `VITE_GOOGLE_CLIENT_ID` ตอน Build จาก GitHub Repository Variables |
| `package.json`, `package-lock.json` | รายการ Dependencies และ Lockfile สำหรับ Build อัตโนมัติบน Node.js 24 |
| `.env.example` | ตัวอย่างตัวแปรสาธารณะฝั่ง Frontend (`VITE_APPS_SCRIPT_API_URL`, `VITE_GOOGLE_CLIENT_ID`) — ไม่มี Secret |
| `GOOGLE_SHEETS_SETUP.md` | คู่มือการติดตั้งและเชื่อมต่อ Google Sheets / Apps Script / OAuth แบบย่อ |
| `HANDOVER_MANUAL.md` | คู่มือส่งมอบงานและการบริหารจัดการต่อเนื่องฉบับนี้ |

---

## 2. โครงสร้างฐานข้อมูลกลาง (Google Sheets)

ฐานข้อมูลใช้ไฟล์ **Google Sheets เดิม** โดยประกอบด้วย 5 แท็บ (ฟังก์ชัน `setupDatabase()` จะสร้างเฉพาะแท็บ/คอลัมน์ที่ยังไม่มี **ไม่ลบหรือรีเซ็ตข้อมูลเดิม**):

1. **`Links`** — เก็บรายการระบบงานทั้งหมด (75 ระบบตั้งต้น + รายการที่เพิ่มใหม่)
   - คอลัมน์: `id`, `name`, `url`, `description`, `topics_json`, `orgs_json`, `owner_org`, `org_level`, `visible`, `sort_order`, `is_deleted`, `created_at`, `updated_at`, `deleted_at`
2. **`Topics`** — หมวดภารกิจ (11 หมวดตั้งต้น)
   - คอลัมน์: `id`, `title`, `subtitle`, `icon`, `keywords`, `sort_order`, `is_deleted`, `updated_at`, `deleted_at`
3. **`Organizations`** — กลุ่มหน่วยงาน กรม กอง สำนัก เขตสุขภาพ และจังหวัด (11 กลุ่มตั้งต้น)
   - คอลัมน์: `id`, `title`, `subtitle`, `icon`, `keywords`, `sort_order`, `is_deleted`, `updated_at`, `deleted_at`
4. **`AuditLog`** — ประวัติการเปลี่ยนแปลงข้อมูลทุกครั้งพร้อม Snapshot ก่อน/หลังแก้ไข
   - คอลัมน์: `id`, `timestamp`, `action`, `entity_type`, `entity_id`, `entity_name`, `detail`, `actor`, `before_json`, `after_json`
   - ค่า `actor` ถูกดึงจากอีเมลที่ผ่านการยืนยันใน Google ID Token ฝั่ง Backend เท่านั้น (ป้องกันการปลอมชื่อ)
5. **`Admins`** — ฐานข้อมูลสิทธิ์ผู้ดูแลระบบ (RBAC)
   - คอลัมน์: `email`, `role` (`super_admin` หรือ `admin`), `status` (`Active` หรือ `Revoked`), `granted_at`, `granted_by`, `revoked_at`, `revoked_by`, `updated_at`

---

## 3. การตั้งค่า Google Apps Script (Backend API)

1. เปิดไฟล์ Google Sheets ฐานข้อมูลกลางของหน่วยงาน → เมนู **ส่วนขยาย (Extensions)** → **Apps Script**
2. วางโค้ดทั้งหมดจาก `google-apps-script/Code.gs` ลงในไฟล์ `Code.gs` แล้วกด **บันทึก (Save)**
3. ไปที่ **การตั้งค่าโปรเจกต์ (Project Settings)** → **คุณสมบัติของสคริปต์ (Script Properties)** → เพิ่มค่า:
   - Property: `GOOGLE_CLIENT_ID`
   - Value: `<OAuth 2.0 Web Client ID จากหัวข้อ 4>`
4. กลับไปที่หน้า Editor เลือกและกด **เรียกใช้ (Run)** ตามลำดับ:
   - `setupDatabase` — อนุญาตสิทธิ์ Google Sheets และ UrlFetchApp (ไม่ลบข้อมูลเดิม, สร้างแท็บ `Admins` พร้อมกำหนด Super Admin เริ่มต้น 2 บัญชี)
   - `verifyBackendSetup` — ตรวจสอบ Execution Log ว่าทุกค่าเป็นปกติ:
     - `primaryAgencyRoleResolved: "super_admin"` (`digitalhealthnayok@gmail.com`)
     - `initialDeveloperRoleResolved: "super_admin"` (`tithita.c.2022@gmail.com`)
     - `googleClientIdFormatValid: true`
     - `tokeninfoReachable: true`
     - จำนวนแถวใน `Links`, `Topics`, `Organizations`, `AuditLog` อยู่ครบ
5. กด **ทำให้ใช้งานได้ (Deploy)** → **จัดการการทำให้ใช้งานได้ (Manage deployments)** → แก้ไข Deployment เดิมเป็น **New version** (เพื่อรักษา URL เดิม):
   - **Execute as:** `Me` (แนะนำให้เป็นบัญชีหลักของหน่วยงาน `digitalhealthnayok@gmail.com` หลังโอนความเป็นเจ้าของ)
   - **Who has access:** `Anyone`
   - คัดลอก **Web App URL** (ลงท้ายด้วย `/exec`)

---

## 4. การตั้งค่า Google OAuth (Google Cloud Console — ฟรี ไม่เปิด Billing)

> แนะนำให้สร้างโปรเจกต์ Google Cloud ภายใต้บัญชีหลักของหน่วยงาน **`digitalhealthnayok@gmail.com`** โดยตรง เพื่อไม่ต้องโอนโปรเจกต์ภายหลัง และ **ไม่ต้องผูกบัตรเครดิต/ไม่ต้องเปิด Billing**

1. เข้าสู่ [Google Cloud Console](https://console.cloud.google.com/) ด้วยบัญชี `digitalhealthnayok@gmail.com`
2. สร้างโปรเจกต์ใหม่ เช่น `digital-health-link-center-nyk`
3. ไปที่ **APIs & Services → OAuth consent screen** (หรือ **Google Auth Platform**):
   - User Type: `External`
   - App name: `Digital Health Link Center`
   - User support email / Developer contact email: `digitalhealthnayok@gmail.com`
   - Publishing status: **`In production`** (เพื่อให้บัญชี Gmail ของเจ้าหน้าที่ที่อนุมัติแล้วเข้าสู่ระบบได้ทุกคนโดยไม่ติดข้อจำกัด Test users)
4. ไปที่ **APIs & Services → Credentials → + Create Credentials → OAuth client ID**:
   - Application type: **`Web application`**
   - Name: `Digital Health Link Center GitHub Pages`
   - **Authorized JavaScript origins** *(ห้ามมี `/` ปิดท้าย)*:
     - `https://tithitac2022-blip.github.io` *(และหากในอนาคตย้าย GitHub Organization/Account ให้เพิ่ม `https://<บัญชีใหม่>.github.io`)*
   - **Authorized redirect URIs:** เว้นว่างไว้
5. กด **Create** และคัดลอกเฉพาะ **Client ID** (`xxxxxxxxxx-xxxxxxxxxxxxxxxx.apps.googleusercontent.com`)
   - **ข้อควรระวังความปลอดภัย:** ห้ามนำ Client Secret ใส่ในโค้ด, `.env`, หรือ GitHub Repository โดยเด็ดขาด (ระบบนี้ใช้ Google Identity Services ID Token จึงไม่จำเป็นต้องใช้ Client Secret)

---

## 5. การตั้งค่า Environment Variables

ระบบใช้ค่าสาธารณะฝั่งเบราว์เซอร์เพียง 2 ค่า (ไม่ใช่ Secret):

| ชื่อตัวแปร (GitHub Actions Variables) | ชื่อตัวแปรตอน Build (Vite) | ตัวอย่างค่า |
|---|---|---|
| `APPS_SCRIPT_API_URL` | `VITE_APPS_SCRIPT_API_URL` | `https://script.google.com/macros/s/AKfycb.../exec` |
| `GOOGLE_CLIENT_ID` | `VITE_GOOGLE_CLIENT_ID` | `1234567890-xxxx.apps.googleusercontent.com` |

**วิธีตั้งค่าบน GitHub (แนะนำ — ไม่ต้องแก้โค้ดเวลาเปลี่ยน URL/Client ID):**
1. เข้า GitHub Repository → **Settings → Secrets and variables → Actions → แท็บ Variables**
2. เพิ่มตัวแปร `APPS_SCRIPT_API_URL` และ `GOOGLE_CLIENT_ID`
3. หากต้องการตั้งค่าในโค้ดโดยตรง สามารถใส่ใน `index.html` ที่บรรทัด `const APPS_SCRIPT_API_URL = '';` และ `const GOOGLE_CLIENT_ID = '';` ได้เช่นกัน (ค่าใน `index.html` จะถูกใช้ก่อนหากไม่เป็นค่าว่าง)

---

## 6. การจัดการสิทธิ์ผู้ดูแลระบบ (RBAC)

| บทบาท | บัญชีเริ่มต้น | สิทธิ์การใช้งาน | การคุ้มครองสิทธิ์ |
|---|---|---|---|
| **Super Admin หลักของหน่วยงาน** | `digitalhealthnayok@gmail.com` | จัดการลิงก์/หมวดหมู่/หน่วยงานทั้งหมด, กู้คืน Soft Delete, ดู Audit Log, เพิ่ม/เพิกถอนสิทธิ์ Admin และแต่งตั้ง/เพิกถอน Super Admin อื่นได้ | **ถาวร** — ล็อกในระดับ Backend ไม่สามารถลบหรือเพิกถอนสิทธิ์ได้ |
| **Super Admin (ผู้พัฒนาระบบ / รอง)** | `tithita.c.2022@gmail.com` *(เริ่มต้น)* | จัดการลิงก์/หมวดหมู่/หน่วยงานทั้งหมด, กู้คืน Soft Delete, ดู Audit Log, เพิ่ม/เพิกถอนสิทธิ์ Admin | ไม่สามารถเพิกถอนบัญชีหลักหรือ Super Admin อื่นได้ และบัญชีหลักของหน่วยงานสามารถเพิกถอนได้ทันทีหลังส่งมอบ |
| **Admin** | บัญชี Gmail ที่ Super Admin อนุมัติ (`Active`) | เพิ่ม แก้ไข จัดลำดับ เปิด-ปิด และลบลิงก์ (Soft Delete) | ไม่สามารถจัดการหมวดหมู่/หน่วยงาน กู้คืนข้อมูล หรือจัดการสิทธิ์ผู้อื่นได้ |
| **บุคคลทั่วไป (Public)** | ไม่ต้อง Login | ค้นหา สลับมุมมอง และเปิดลิงก์ที่เปิดแสดงทั้งหมด | ซ่อนปุ่มจัดการทั้งหมด และ Backend ปฏิเสธคำขอแก้ไข (401/403) |

- **การยืนยันสิทธิ์:** ตรวจสอบ Google ID Token และอ่านสถานะสดจากชีต `Admins` ฝั่ง Backend ทุกคำขอ ไม่เก็บสิทธิ์ใน `localStorage` ดังนั้นการเพิกถอนสิทธิ์มีผล **ทันที**

---

## 7. การสำรองข้อมูลและการกู้คืนข้อมูล

### 7.1 การกู้คืนรายการที่ถูกลบ (Soft Delete)
- การลบลิงก์ หมวดหมู่ หรือหน่วยงานจะตั้งค่า `is_deleted = TRUE` เท่านั้น (ไม่ลบแถวทิ้ง)
- Super Admin สามารถเข้าสู่ระบบ → กดปุ่ม **ถังขยะ** → กด **กู้คืน** เพื่อนำรายการกลับมาแสดงผลได้ทันที พร้อมบันทึกประวัติใน `AuditLog`

### 7.2 การสำรองข้อมูลรายเดือน (Google Sheets Backup)
1. เปิด Google Sheets ฐานข้อมูลกลางด้วยบัญชี `digitalhealthnayok@gmail.com`
2. เลือกเมนู **ไฟล์ (File) → ดาวน์โหลด (Download) → Microsoft Excel (.xlsx)** เก็บไว้ใน Google Drive ของหน่วยงาน (เช่น โฟลเดอร์ `Backup_DigitalHealthLinkCenter/YYYY-MM`)
3. หรือใช้ฟีเจอร์ **ไฟล์ (File) → ประวัติเวอร์ชัน (Version history) → ดูประวัติเวอร์ชัน** เพื่อย้อนดูหรือกู้คืนชีตย้อนหลังได้ทันทีโดยไม่มีค่าใช้จ่าย

---

## 8. การอัปเดตและ Deploy เว็บไซต์

1. การเพิ่ม/แก้ไข/ลบลิงก์ หมวดหมู่ หน่วยงาน และผู้ดูแล **ไม่ต้องแก้โค้ดและไม่ต้อง Deploy ใหม่** — แก้ไขผ่านหน้าเว็บหรือ Google Sheets ได้ทันที ข้อมูลจะอัปเดตสดทั่วทั้งระบบ
2. กรณีต้องการอัปเดตโค้ดเว็บไซต์ (เช่น ปรับดีไซน์หรือเพิ่มฟีเจอร์):
   - แก้ไขไฟล์ใน Repository และทดสอบในเครื่องด้วยคำสั่ง:
     ```bash
     npm install
     npm run lint
     npm run build
     ```
   - Push เข้า Branch `main` → GitHub Actions (`deploy.yml`) จะ Build และ Deploy ไปยัง GitHub Pages อัตโนมัติภายใน 1–2 นาที
   - ตรวจสอบสถานะได้ที่แท็บ **Actions** ของ GitHub Repository

---

## 9. ขั้นตอนการโอนความเป็นเจ้าของระบบให้หน่วยงานอย่างสมบูรณ์

เพื่อให้ระบบดำเนินงานต่อได้ **โดยไม่พึ่งพาบัญชีส่วนตัวของผู้พัฒนา (`tithita.c.2022@gmail.com`)** ให้ดำเนินการโอน 4 ส่วนดังนี้:

1. **โอนความเป็นเจ้าของ Google Sheets + Google Apps Script:**
   - เปิดไฟล์ Google Sheets ฐานข้อมูล → กด **แชร์ (Share)** → เพิ่ม `digitalhealthnayok@gmail.com` เป็น **Editor** → เปลี่ยนสิทธิ์เป็น **Transfer ownership (โอนความเป็นเจ้าของ)** ให้ `digitalhealthnayok@gmail.com`
   - ล็อกอินด้วย `digitalhealthnayok@gmail.com` → เปิด **Extensions → Apps Script** → ตรวจสอบ Script Property `GOOGLE_CLIENT_ID` → กด **Deploy → New deployment** (Execute as: `Me` ซึ่งตอนนี้คือ `digitalhealthnayok@gmail.com`, Who has access: `Anyone`) → นำ Web App URL ใหม่ไปอัปเดตที่ตัวแปร `APPS_SCRIPT_API_URL` ใน GitHub
2. **โอน/สร้าง Google Cloud OAuth Client ภายใต้บัญชีหน่วยงาน:**
   - ล็อกอิน [Google Cloud Console](https://console.cloud.google.com/) ด้วย `digitalhealthnayok@gmail.com` สร้าง OAuth 2.0 Web Client ID ตามหัวข้อ 4 (หรือให้ผู้พัฒนาเพิ่ม `digitalhealthnayok@gmail.com` เป็น **Owner** ในเมนู IAM & Admin ของโปรเจกต์เดิม แล้วลบ `tithita.c.2022@gmail.com` ออกภายหลัง)
   - อัปเดต `GOOGLE_CLIENT_ID` ให้ตรงกันทั้ง 2 จุด: (1) Apps Script Script Properties และ (2) GitHub Actions Variable `GOOGLE_CLIENT_ID`
3. **โอนความเป็นเจ้าของ GitHub Repository (หากต้องการย้ายเข้าบัญชีหน่วยงาน):**
   - ตัวเลือกที่ 1 (รักษา URL เดิม `tithitac2022-blip.github.io/digital-health-link-center/`): เพิ่มบัญชี GitHub ของหน่วยงานเป็น Collaborator/Admin ใน Repository เดิม
   - ตัวเลือกที่ 2 (โอน Repository ไปบัญชีของหน่วยงาน): ไปที่ GitHub Repo → **Settings → General → Danger Zone → Transfer ownership** ไปยังบัญชี GitHub ของหน่วยงาน จากนั้นเพิ่ม Origin `https://<บัญชีใหม่>.github.io` ใน Google Cloud Console → Authorized JavaScript origins และเปิด GitHub Pages Source = `GitHub Actions`
4. **ทดสอบหลังโอนเสร็จสิ้น:**
   - ล็อกอินหน้าเว็บด้วย `digitalhealthnayok@gmail.com` ทดสอบเพิ่ม/แก้ไข/ลบ/กู้คืนลิงก์ และตรวจสอบว่าใน Apps Script Run `verifyBackendSetup()` ผ่านทุกข้อ

---

## 10. วิธีเปลี่ยนผู้ดูแลระบบและนำบัญชีส่วนตัวของผู้พัฒนาออกในอนาคต

### 10.1 การถอดถอนบัญชีส่วนตัวของผู้พัฒนา (`tithita.c.2022@gmail.com`) หลังส่งมอบงาน
ระบบออกแบบให้สามารถถอดถอนบัญชีส่วนตัวของผู้พัฒนาได้โดย **ไม่กระทบข้อมูล ลิงก์ ประวัติ หรือการทำงานใด ๆ ของหน่วยงาน**:
1. เข้าสู่ระบบหน้าเว็บไซต์ด้วยบัญชีหลักของหน่วยงาน **`digitalhealthnayok@gmail.com`**
2. กดปุ่ม **จัดการ Admin** → ค้นหาแถว `tithita.c.2022@gmail.com` → กดปุ่ม **เพิกถอนสิทธิ์** และยืนยัน
3. สถานะจะเปลี่ยนเป็น `Revoked` และมีผล **ทันที** (Backend จะไม่คืนสิทธิ์ให้บัญชีนี้อีก แม้รัน `setupDatabase()` ซ้ำ เพราะมีตัวแปรป้องกัน `DEV_SUPER_ADMIN_SEEDED = true` ใน Script Properties)
4. ตรวจสอบเพิ่มเติมใน 3 จุดภายนอก (หากโอนความเป็นเจ้าของครบตามหัวข้อ 9 แล้ว):
   - Google Sheets → Share → ลบ `tithita.c.2022@gmail.com` ออก
   - Google Cloud Console → IAM → ลบ `tithita.c.2022@gmail.com` ออก
   - GitHub Repository → Collaborators → ลบออก (หากโอน Repo ไปบัญชีหน่วยงานแล้ว)

### 10.2 การเปลี่ยนหรือแต่งตั้งผู้ดูแลระบบในอนาคต (เมื่อเปลี่ยนเจ้าหน้าที่/หัวหน้ากลุ่มงาน)
1. **เพิ่ม/เปลี่ยน Admin (เจ้าหน้าที่ปรับปรุงลิงก์):**
   - เข้าสู่ระบบด้วย `digitalhealthnayok@gmail.com` → กด **จัดการ Admin** → กรอกอีเมล Gmail ของเจ้าหน้าที่ใหม่ เลือกสิทธิ์ `Admin` → กด **เพิ่มสิทธิ์**
   - สำหรับเจ้าหน้าที่ที่ย้ายหรือพ้นหน้าที่ กด **เพิกถอนสิทธิ์** ได้ทันที
2. **แต่งตั้งหรือเปลี่ยน Super Admin รอง (ผู้รับผิดชอบหลักแทน):**
   - เข้าสู่ระบบด้วย **`digitalhealthnayok@gmail.com`** → กด **จัดการ Admin** → กรอกอีเมล Gmail ใหม่ เลือกสิทธิ์ **`Super Admin`** → กด **เพิ่มสิทธิ์**
   - สามารถเพิกถอน Super Admin รองคนเดิมได้ทันทีจากหน้าเดียวกัน โดยไม่ต้องแก้โค้ดใด ๆ
3. **ความปลอดภัยของบัญชีกลางหน่วยงาน:**
   - ควรเปิด **2-Step Verification (2FA)** ให้กับบัญชี `digitalhealthnayok@gmail.com` และกำหนดอีเมล/เบอร์กู้คืนของหน่วยงานไว้เสมอ พร้อมเปลี่ยนรหัสผ่านเมื่อมีการเปลี่ยนผู้รับผิดชอบถือครองบัญชีกลาง
