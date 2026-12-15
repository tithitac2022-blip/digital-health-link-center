# คู่มือการติดตั้ง Digital Health Link Center (GitHub Pages + Google Sign-In RBAC + Google Sheets)

คู่มือนี้อธิบายการตั้งค่าระบบ **Authentication (Sign in with Google)**, **Role-Based Access Control (RBAC)**, **Admin Management** และ **Audit Log (ก่อน/หลังแก้ไข)** บนโครงสร้างฟรี 100% (ไม่มีค่าใช้จ่าย/ไม่ต้องเปิด Billing) โดยยังคงข้อมูลเดิมใน Google Sheets และ URL เดิมบน GitHub Pages (`https://tithitac2022-blip.github.io/digital-health-link-center/`)

---

## โครงสร้างสิทธิ์ (RBAC)

- **Super Admin หลักของหน่วยงาน (ถาวร ไม่สามารถลบหรือเพิกถอนได้):** `digitalhealthnayok@gmail.com`
  - เพิ่ม/แก้ไข/จัดลำดับ/เปิด-ปิดการแสดง/ลบ และกู้คืนลิงก์ หมวดหมู่ และหน่วยงานทั้งหมด
  - เพิ่มสิทธิ์ Admin หรือแต่งตั้ง/เพิกถอน Super Admin รองด้วยอีเมล Gmail ได้ทันที (รองรับการเปลี่ยนผู้ดูแลในอนาคตโดยไม่ต้องแก้โค้ด)
  - ดูรายชื่อผู้มีสิทธิ์ทั้งหมด และดู Audit Log (ก่อน/หลังแก้ไข)
- **Super Admin เริ่มต้น (ผู้พัฒนาระบบ — รองรับการส่งมอบงาน):** `tithita.c.2022@gmail.com`
  - มีสิทธิ์จัดการลิงก์ หมวดหมู่ หน่วยงาน กู้คืนข้อมูล ดู Audit Log และเพิ่ม/เพิกถอนสิทธิ์ Admin เท่าเทียมกัน
  - ไม่สามารถเพิกถอนสิทธิ์บัญชีหลักของหน่วยงานหรือ Super Admin อื่นได้ และบัญชีหลักของหน่วยงานสามารถเพิกถอนออกได้ทันทีหลังส่งมอบงานโดยไม่กระทบระบบ
- **Admin (บัญชี Gmail ที่ได้รับอนุมัติจาก Super Admin และสถานะเป็น Active):**
  - เพิ่ม แก้ไข จัดลำดับ เปิด-ปิดการแสดง และลบลิงก์ได้
  - ไม่สามารถจัดการหมวดหมู่/หน่วยงาน, จัดการสิทธิ์ผู้ดูแล, ดู Audit Log ระดับ Super Admin หรือกู้คืนรายการที่ถูกลบได้
- **ผู้ใช้ทั่วไป (Public User):**
  - เปิดดู ค้นหา สลับมุมมอง และเข้าลิงก์ทุกรายการได้โดยไม่ต้องเข้าสู่ระบบ
  - ปุ่มจัดการข้อมูลทั้งหมดถูกซ่อน และ Backend จะปฏิเสธคำขอแก้ไขที่ไม่มี Google ID Token ที่ผ่านการตรวจสอบสิทธิ์ทุกครั้ง

> สำหรับขั้นตอนการส่งมอบงาน การโอนความเป็นเจ้าของระบบ การสำรองข้อมูล และการถอดถอนบัญชีผู้พัฒนาในอนาคต ดูรายละเอียดฉบับสมบูรณ์ได้ที่ไฟล์ **`HANDOVER_MANUAL.md`**

---

## ส่วนที่ 1: สร้าง Google OAuth 2.0 Web Client ID (ฟรี ไม่ต้องเปิด Billing)

> ใช้เฉพาะค่า **Client ID** (ค่าสาธารณะสำหรับฝั่งเว็บ) และ **ห้ามนำ Client Secret ใส่ลงในโค้ดหรือ GitHub Repository โดยเด็ดขาด**

1. เข้าไปที่ [Google Cloud Console](https://console.cloud.google.com/) ด้วยบัญชี Google (เช่น `digitalhealthnayok@gmail.com`)
2. สร้างโปรเจกต์ใหม่ (หรือเลือกโปรเจกต์เดิมที่มีอยู่) — **ไม่ต้องผูกบัตรเครดิตหรือเปิด Billing**
3. ไปที่เมนู **APIs & Services** → **OAuth consent screen** (หรือ **Google Auth Platform → Branding / Audience**):
   - เลือก User Type เป็น **External**
   - กรอกชื่อแอป เช่น `Digital Health Link Center` และอีเมลติดต่อ `digitalhealthnayok@gmail.com`
   - ตั้งสถานะการเผยแพร่เป็น **In production** เพื่อให้บัญชี Gmail ทั่วไปที่ได้รับอนุมัติเป็น Admin สามารถลงชื่อเข้าใช้ได้ (ไม่ต้องขอ Verify App เพิ่มเติม เพราะใช้เฉพาะข้อมูลพื้นฐานของ Sign in with Google: อีเมลและชื่อโปรไฟล์)
4. ไปที่ **APIs & Services** → **Credentials** → กด **+ Create Credentials** → **OAuth client ID**:
   - Application type: **Web application**
   - Name: `Digital Health Link Center Web`
   - **Authorized JavaScript origins** (สำคัญมาก — ห้ามมี `/` ปิดท้าย):
     - `https://tithitac2022-blip.github.io`
     - (ถ้าต้องการทดสอบในเครื่อง ให้เพิ่ม `http://localhost:3000` ด้วย)
   - กด **Create** แล้วคัดลอกเฉพาะค่า **Client ID** (รูปแบบ `xxxxxxxxxx-xxxxxxxxxxxxxxxx.apps.googleusercontent.com`)

---

## ส่วนที่ 2: อัปเกรด Google Sheets และ Google Apps Script (ไม่ลบข้อมูลเดิม)

1. เปิดไฟล์ **Google Sheets** เดิมที่ใช้เป็นฐานข้อมูลกลาง (`Digital Health Link Center DB`) — **ห้ามสร้างไฟล์ใหม่ทับหากต้องการเก็บข้อมูลเดิม**
2. ไปที่เมนู **ส่วนขยาย (Extensions)** → **Apps Script**
3. แทนที่โค้ดใน `Code.gs` ด้วยโค้ดล่าสุดทั้งหมดจากไฟล์ `google-apps-script/Code.gs` แล้วกด **บันทึก (Save)**
4. ตั้งค่า **Script Properties** เพื่อยืนยัน Google ID Token ฝั่ง Backend:
   - ไปที่เมนูรูปเฟือง **การตั้งค่าโปรเจกต์ (Project Settings)** ทางซ้ายมือ
   - เลื่อนลงมาที่หัวข้อ **คุณสมบัติของสคริปต์ (Script Properties)** → กด **เพิ่มคุณสมบัติของสคริปต์ (Add script property)**
   - **คุณสมบัติ (Property):** `GOOGLE_CLIENT_ID`
   - **ค่า (Value):** วาง **Client ID** จากส่วนที่ 1
   - กด **บันทึกคุณสมบัติของสคริปต์ (Save script properties)**
5. กลับไปที่หน้าตัวแก้ไขโค้ด (`Editor`) เลือกฟังก์ชัน `setupDatabase` ที่แถบด้านบน แล้วกด **เรียกใช้ (Run)**:
   - ระบบจะทำงานแบบ **Non-destructive** (ไม่ลบและไม่รีเซ็ตข้อมูลเดิมใน `Links`, `Topics`, `Organizations`, `AuditLog`)
   - สร้างแท็บ `Admins` อัตโนมัติ พร้อมกำหนดให้ `digitalhealthnayok@gmail.com` เป็น `super_admin` สถานะ `Active`
   - เพิ่มคอลัมน์ `before_json` และ `after_json` ในแท็บ `AuditLog` อัตโนมัติหากยังไม่มี
   - (แนะนำ) เลือกฟังก์ชัน `verifyBackendSetup` แล้วกด **เรียกใช้ (Run)** เพื่อตรวจสอบใน Execution Log ว่า `googleClientIdFormatValid: true`, `primarySuperAdminRoleResolved: "super_admin"`, `tokeninfoReachable: true` และจำนวนแถวข้อมูลเดิมอยู่ครบ
6. เผยแพร่ Web App เวอร์ชันใหม่:
   - กด **ทำให้ใช้งานได้ (Deploy)** → **จัดการการทำให้ใช้งานได้ (Manage deployments)** → กดไอคอนรูปดินสอแก้ไข Deployment เดิม (เพื่อรักษา URL เดิม) หรือเลือก **การทำให้ใช้งานได้รายการใหม่ (New deployment)** หากติดตั้งครั้งแรก
   - **ดำเนินการในชื่อ (Execute as):** ฉัน (Me)
   - **ผู้ที่มีสิทธิ์เข้าถึง (Who has access):** ทุกคน (Anyone)
   - กด **ทำให้ใช้งานได้ (Deploy)** และคัดลอก **Web App URL** (ลงท้ายด้วย `/exec`)

---

## ส่วนที่ 3: เชื่อมต่อ Frontend กับ Backend (เลือกได้ 2 วิธี)

### วิธีที่ A (แนะนำ): ตั้งค่าผ่าน GitHub Repository Variables (ไม่ต้องแก้โค้ด)
1. ไปที่ GitHub Repository `tithitac2022-blip/digital-health-link-center` → **Settings** → **Secrets and variables** → **Actions** → แท็บ **Variables**
2. กด **New repository variable** เพิ่ม 2 ตัวแปร (ค่าสาธารณะ ไม่ใช่ Secret):
   - `APPS_SCRIPT_API_URL` = `https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec`
   - `GOOGLE_CLIENT_ID` = `YOUR_PROJECT_NUMBER-XXXXXXXXXXXXXXXX.apps.googleusercontent.com`
3. เมื่อ Push หรือสั่ง Run Workflow `Deploy Digital Health Link Center to GitHub Pages` ระบบจะฝังค่าทั้งสองลงใน `dist/index.html` อัตโนมัติ

### วิธีที่ B: กรอกในไฟล์ `index.html` โดยตรง
1. เปิดไฟล์ `index.html` ค้นหาส่วนตั้งค่าใกล้ด้านบนของ `<script>`:
   ```js
   const APPS_SCRIPT_API_URL = '';
   const GOOGLE_CLIENT_ID = '';
   ```
2. วางค่า **Web App URL** และ **OAuth 2.0 Web Client ID** ลงไป เช่น:
   ```js
   const APPS_SCRIPT_API_URL = 'https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec';
   const GOOGLE_CLIENT_ID = 'YOUR_PROJECT_NUMBER-XXXXXXXXXXXXXXXX.apps.googleusercontent.com';
   ```
3. บันทึกไฟล์แล้ว Push ขึ้น Branch `main` ของ Repository `tithitac2022-blip/digital-health-link-center`

---

## ส่วนที่ 4: การ Deploy อัตโนมัติผ่าน GitHub Pages (GitHub Actions)

- Repository ใช้ไฟล์ `.github/workflows/deploy.yml` ร่วมกับ Vite base path `/digital-health-link-center/`
- ทุกครั้งที่ Push เข้า Branch `main` ระบบ GitHub Actions จะติดตั้ง dependencies, build โฟลเดอร์ `dist` และ Deploy ไปยัง GitHub Pages อัตโนมัติที่:
  - `https://tithitac2022-blip.github.io/digital-health-link-center/`
- ตรวจสอบที่ **Settings** → **Pages** ว่า Source ตั้งค่าเป็น **GitHub Actions**

---

## ส่วนที่ 5: ขั้นตอนตรวจสอบหลัง Deploy จริง

1. **ผู้ใช้ทั่วไป:** เปิดหน้าเว็บโดยไม่เข้าสู่ระบบ — ต้องเห็นลิงก์ทั้งหมด ค้นหา และสลับมุมมองได้ปกติ โดยไม่เห็นปุ่มเพิ่ม/แก้ไข/ลบ/จัดการสิทธิ์
2. **เข้าสู่ระบบ Super Admin:** กดปุ่ม **เข้าสู่ระบบผู้ดูแล** มุมขวาบน และลงชื่อเข้าใช้ด้วย `digitalhealthnayok@gmail.com` — ต้องเห็นแถบสถานะ Super Admin และปุ่ม `จัดการ Admin`, `ประวัติการแก้ไข`, `กู้คืนรายการที่ลบ`
3. **เพิ่ม/เพิกถอนสิทธิ์ Admin:** กด `จัดการ Admin` → ใส่อีเมล Google ของผู้ดูแล → กดเพิ่มสิทธิ์ → ทดสอบให้บัญชีนั้นเข้าสู่ระบบและแก้ไขข้อมูล จากนั้นกดเพิกถอนสิทธิ์ แล้วทดสอบว่าคำขอแก้ไขของบัญชีนั้นถูก Backend ปฏิเสธทันที
4. **ตรวจสอบ Audit Log และการกู้คืน:** เปิด `ประวัติการแก้ไข` เพื่อตรวจสอบเวลา อีเมลผู้ดำเนินการ และข้อมูลก่อน/หลังแก้ไข และทดสอบกู้คืนรายการที่ถูกลบจาก `กู้คืนรายการที่ลบ`
