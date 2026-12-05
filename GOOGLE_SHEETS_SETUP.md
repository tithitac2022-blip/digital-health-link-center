# คู่มือการติดตั้ง Digital Health Link Center (GitHub Pages + Google Sheets + Google Apps Script)

## ส่วนที่ 1: ตั้งค่าฐานข้อมูล Google Sheets และ Backend (Google Apps Script)

1. สร้างไฟล์ **Google Sheets** ใหม่ใน Google Drive ตั้งชื่อว่า `Digital Health Link Center DB`
2. ไปที่เมนู **ส่วนขยาย (Extensions)** → **Apps Script**
3. ลบโค้ดเดิมในไฟล์ `Code.gs` แล้วคัดลอกโค้ดทั้งหมดจากไฟล์ `google-apps-script/Code.gs` ในโปรเจกต์นี้ไปวาง และกด **บันทึก (Save)**
4. ที่แถบด้านบนของ Apps Script เลือกฟังก์ชัน `setupDatabase` แล้วกด **เรียกใช้ (Run)**
   - กดอนุญาตสิทธิ์การเข้าถึง Google Sheets 1 ครั้ง
   - ระบบจะสร้างชีต 4 แท็บอัตโนมัติ ได้แก่ `Links`, `Topics`, `Organizations` และ `AuditLog`
5. กดปุ่ม **ทำให้ใช้งานได้ (Deploy)** → **การทำให้ใช้งานได้รายการใหม่ (New deployment)**
   - เลือกประเภท: **เว็บแอป (Web app)**
   - **ดำเนินการในชื่อ (Execute as):** ฉัน (Me)
   - **ผู้ที่มีสิทธิ์เข้าถึง (Who has access):** ทุกคน (Anyone)
   - กด **ทำให้ใช้งานได้ (Deploy)** แล้วคัดลอก **Web App URL** (ลงท้ายด้วย `/exec`)

## ส่วนที่ 2: เชื่อมต่อ Frontend (`index.html`) กับ Google Apps Script

1. เปิดไฟล์ `index.html` ค้นหาบรรทัด:
   ```js
   const APPS_SCRIPT_API_URL = '';
   ```
2. วาง Web App URL ที่คัดลอกมาลงไป เช่น:
   ```js
   const APPS_SCRIPT_API_URL = 'https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec';
   ```
3. เมื่อเปิดหน้าเว็บครั้งแรกและ Google Sheets ยังว่างอยู่ ระบบจะนำเข้าข้อมูลตั้งต้นทั้ง 72 ลิงก์ 10 หมวดภารกิจ และ 11 กลุ่มหน่วยงานลง Google Sheets ให้อัตโนมัติ

## ส่วนที่ 3: เผยแพร่บน GitHub Pages

1. สร้าง Repository ใหม่บน GitHub แบบ **Public** (เช่น `digital-health-link-center`)
2. อัปโหลดไฟล์ `index.html` และ `.nojekyll` ขึ้นไปยัง Branch `main`
3. ไปที่ **Settings** → **Pages** → เลือก Source เป็น **Deploy from a branch** → Branch `main` โฟลเดอร์ `/ (root)` → กด **Save**
4. รอประมาณ 1–2 นาที จะได้รับ Public URL ในรูปแบบ `https://<ชื่อบัญชี>.github.io/<ชื่อ-Repository>/` ที่ทุกคนสามารถเปิดใช้งานและร่วมจัดการลิงก์ได้ทันทีโดยไม่ต้อง Login
