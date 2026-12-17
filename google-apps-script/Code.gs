/**
 * Digital Health Link Center — Google Apps Script Backend API
 * ระบบยืนยันตัวตนด้วย Username (Email) & Password + First-Time Setup + RBAC + Session Management + Audit Log
 * (ยกเลิก Google OAuth ทั้งหมด — ฟรี 100% ไม่ต้องตั้งค่า Google Cloud OAuth และไม่เปิด Billing)
 *
 * โครงสร้างสิทธิ์ผู้ดูแล:
 * - Super Admin หลักเพียงบัญชีเดียว: digitalhealthnayok@gmail.com (ไม่ฝังรหัสผ่านเริ่มต้นในโค้ด)
 * - Admin เพิ่มเติม: สร้างและจัดการโดย Super Admin หลักผ่านระบบหลังบ้านเท่านั้น
 *
 * ขั้นตอนติดตั้ง / เปิดใช้งานครั้งแรกบน Google Sheets เดิม (ไม่ลบข้อมูลเดิม):
 * 1. เปิด Google Sheets ฐานข้อมูลเดิม "Digital Health Link Center DB"
 * 2. ไปที่เมนู ส่วนขยาย (Extensions) -> Apps Script
 * 3. วางโค้ดทั้งหมดในไฟล์นี้ลงใน Code.gs แล้วกดบันทึก
 * 4. เรียกใช้ฟังก์ชัน `setupDatabase` 1 ครั้ง (สร้างชีต Users, Sessions และอัปเกรด AuditLog โดยไม่ลบข้อมูลเดิม)
 * 5. เรียกใช้ฟังก์ชัน `generateFirstTimeActivationCode` 1 ครั้ง เพื่อสร้างรหัสเปิดใช้งานแบบใช้ครั้งเดียว (อายุ 24 ชั่วโมง)
 *    - ระบบเก็บเฉพาะค่า SHA-256 Hash ของรหัสเปิดใช้งานไว้ใน Script Properties (ไม่เก็บเป็นข้อความธรรมดาในโค้ดหรือ Google Sheets)
 * 6. กด "ทำให้ใช้งานได้" (Deploy) -> "จัดการการทำให้ใช้งานได้" (Manage deployments)
 *    เลือกเวอร์ชันใหม่ (New version) แล้วกด Deploy
 *    - ดำเนินการในชื่อ (Execute as): ฉัน (Me)
 *    - ผู้ที่มีสิทธิ์เข้าถึง (Who has access): ทุกคน (Anyone)
 * 7. เปิดหน้าเว็บไซต์ -> กด "เข้าสู่ระบบผู้ดูแล" -> เข้าสู่หน้า "ตั้งรหัสผ่านครั้งแรก (First-Time Setup)"
 *    กรอกรหัสเปิดใช้งานและตั้งรหัสผ่านด้วยตนเอง (>= 12 ตัวอักษร: A-Z, a-z, 0-9, อักขระพิเศษ)
 *    เมื่อตั้งรหัสผ่านสำเร็จ ระบบจะปิดหน้าตั้งค่าครั้งแรกถาวรและยกเลิกรหัสเปิดใช้งานทันทีโดยอัตโนมัติ
 */

const PRIMARY_SUPER_ADMIN_EMAIL = 'digitalhealthnayok@gmail.com';
const FIRST_TIME_ACTIVATION_PROP = 'FIRST_TIME_SETUP_ACTIVATION_JSON';
const FIRST_TIME_COMPLETED_PROP = 'FIRST_TIME_SETUP_COMPLETED';
const EMERGENCY_RECOVERY_PASS_PROP = 'EMERGENCY_RECOVERY_PASS_PRIMARY';

const SHEET_NAMES = {
  LINKS: 'Links',
  TOPICS: 'Topics',
  ORGS: 'Organizations',
  AUDIT: 'AuditLog',
  USERS: 'Users',
  SESSIONS: 'Sessions',
};

const ROLES = {
  SUPER_ADMIN: 'super_admin',
  ADMIN: 'admin',
  NONE: 'none',
};

const USER_STATUS = {
  ACTIVE: 'Active',
  SUSPENDED: 'Suspended',
  REVOKED: 'Revoked',
};

const AUTH_SECURITY = {
  PBKDF2_ITERATIONS: 100000,
  SALT_BYTES: 16,
  KEY_BYTES: 32,
  MIN_PASSWORD_LENGTH: 12,
  MAX_PASSWORD_LENGTH: 128,
  MAX_FAILED_LOGINS: 5,
  LOCKOUT_MINUTES: 15,
  SESSION_TTL_HOURS: 8,
  MAX_LOGIN_ATTEMPTS_PER_CLIENT_PER_MIN: 12,
  ACTIVATION_TTL_HOURS: 24,
  MAX_ACTIVATION_FAILS_LOCK: 5,
  MAX_ACTIVATION_FAILS_INVALIDATE: 10,
};

const RATE_LIMIT = {
  MAX_PER_CLIENT_PER_MIN: 30,
  MAX_GLOBAL_PER_MIN: 150,
  WINDOW_SECONDS: 60,
  MAX_PAYLOAD_BYTES: 16000,
  MAX_SEED_PAYLOAD_BYTES: 150000,
};

const MAX_LENGTHS = {
  name: 150,
  url: 500,
  description: 320,
  ownerOrg: 150,
  orgLevel: 80,
  title: 140,
  subtitle: 220,
  email: 160,
  displayName: 120,
  actor: 160,
};

const LINKS_HEADERS = [
  'id',
  'name',
  'url',
  'description',
  'topics_json',
  'orgs_json',
  'owner_org',
  'org_level',
  'visible',
  'sort_order',
  'is_deleted',
  'created_at',
  'updated_at',
  'deleted_at',
];

const GROUP_HEADERS = [
  'id',
  'title',
  'subtitle',
  'icon',
  'keywords',
  'sort_order',
  'is_deleted',
  'updated_at',
  'deleted_at',
];

const AUDIT_HEADERS = [
  'id',
  'timestamp',
  'action',
  'entity_type',
  'entity_id',
  'entity_name',
  'detail',
  'actor',
  'before_json',
  'after_json',
];

const USERS_HEADERS = [
  'username',
  'display_name',
  'role',
  'status',
  'password_hash',
  'must_change_password',
  'failed_login_count',
  'locked_until',
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
  'last_login_at',
];

const SESSIONS_HEADERS = [
  'session_id',
  'token_hash',
  'username',
  'role',
  'created_at',
  'expires_at',
  'last_seen_at',
  'revoked',
  'revoked_at',
  'revoke_reason',
];

/* ============================================================================
 * Setup, First-Time Setup Activation Code & Backend Diagnostics
 * ========================================================================== */

/**
 * สร้างหรืออัปเกรดโครงสร้างชีตโดยไม่ลบข้อมูลเดิมใน Links, Topics, Organizations, AuditLog
 */
function setupDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  ensureSheet_(ss, SHEET_NAMES.LINKS, LINKS_HEADERS);
  ensureSheet_(ss, SHEET_NAMES.TOPICS, GROUP_HEADERS);
  ensureSheet_(ss, SHEET_NAMES.ORGS, GROUP_HEADERS);
  ensureSheet_(ss, SHEET_NAMES.AUDIT, AUDIT_HEADERS);
  ensureSheet_(ss, SHEET_NAMES.USERS, USERS_HEADERS);
  ensureSheet_(ss, SHEET_NAMES.SESSIONS, SESSIONS_HEADERS);
  ensurePrimarySuperAdminAccount_(ss);

  Logger.log('Digital Health Link Center database & Auth tables are ready (non-destructive).');
}

/**
 * สร้างรหัสเปิดใช้งานแบบใช้ครั้งเดียว (One-Time Activation Code) สำหรับหน้าตั้งรหัสผ่านครั้งแรก
 * - รันจาก Google Apps Script Editor โดยเจ้าของฐานข้อมูลเท่านั้น
 * - ใช้งานได้เฉพาะบัญชี Super Admin หลัก (digitalhealthnayok@gmail.com) และใช้ได้ครั้งเดียวเท่านั้น
 * - เก็บเฉพาะค่า SHA-256 Hash และวันหมดอายุ (24 ชม.) ใน Script Properties (ไม่เก็บในโค้ดหรือ Google Sheets)
 * - เมื่อตั้งรหัสผ่านครั้งแรกสำเร็จ ระบบจะปิดหน้า First-Time Setup ถาวรและลบรหัสเปิดใช้งานทันที
 */
function generateFirstTimeActivationCode() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  setupDatabase();

  const status = getFirstTimeSetupStatus_(ss);
  if (!status.firstTimeSetupOpen) {
    throw new Error(
      'การตั้งรหัสผ่านครั้งแรกถูกปิดถาวรแล้ว เนื่องจากบัญชี ' +
        PRIMARY_SUPER_ADMIN_EMAIL +
        ' ได้ตั้งรหัสผ่านเรียบร้อยแล้ว (หากลืมรหัสผ่านในภายหลัง ให้เรียกใช้ resetPrimarySuperAdminPassword)'
    );
  }

  const rawCode = generateActivationCode_();
  const normalizedCode = normalizeActivationCode_(rawCode);
  const nowMs = Date.now();
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + AUTH_SECURITY.ACTIVATION_TTL_HOURS * 3600000).toISOString();

  const record = {
    codeHash: sha256Hex_(normalizedCode),
    createdAt: createdAt,
    expiresAt: expiresAt,
    failedAttempts: 0,
    totalFailedAttempts: 0,
    lockedUntil: '',
  };

  const props = PropertiesService.getScriptProperties();
  props.setProperty(FIRST_TIME_ACTIVATION_PROP, JSON.stringify(record));

  appendAudit_(
    ss,
    'สร้างรหัสเปิดใช้งานครั้งแรก',
    'auth',
    PRIMARY_SUPER_ADMIN_EMAIL,
    PRIMARY_SUPER_ADMIN_EMAIL,
    'สร้างรหัสเปิดใช้งานแบบใช้ครั้งเดียวสำหรับตั้งรหัสผ่านครั้งแรก (หมดอายุใน ' +
      AUTH_SECURITY.ACTIVATION_TTL_HOURS +
      ' ชั่วโมง)',
    'system_init',
    null,
    { username: PRIMARY_SUPER_ADMIN_EMAIL, expiresAt: expiresAt }
  );

  const output = {
    username: PRIMARY_SUPER_ADMIN_EMAIL,
    activationCode: rawCode,
    expiresAt: expiresAt,
    ttlHours: AUTH_SECURITY.ACTIVATION_TTL_HOURS,
    note: 'นำรหัสเปิดใช้งานนี้ไปกรอกที่หน้า "ตั้งรหัสผ่านครั้งแรก (First-Time Setup)" บนเว็บไซต์ รหัสนี้ใช้ได้ครั้งเดียวและจะถูกยกเลิกอัตโนมัติทันทีหลังตั้งรหัสผ่านสำเร็จ (ห้ามเผยแพร่สาธารณะ)',
  };

  Logger.log('=== ONE-TIME FIRST-TIME SETUP ACTIVATION CODE (DO NOT SHARE PUBLICLY) ===');
  Logger.log(JSON.stringify(output, null, 2));
  return output;
}

/**
 * ฟังก์ชันฉุกเฉินสำหรับรีเซ็ตรหัสผ่านบัญชี Super Admin หลัก (digitalhealthnayok@gmail.com)
 * ใช้เฉพาะกรณีลืมรหัสผ่านหลังจากเปิดใช้งานระบบไปแล้ว (รันจาก Apps Script Editor โดยเจ้าของไฟล์เท่านั้น)
 * - ไม่เปิดหน้า First-Time Setup ซ้ำ (ยังคงปิดถาวร)
 * - สุ่มรหัสผ่านชั่วคราว 16 ตัวอักษร และบังคับเปลี่ยนรหัสผ่านทันทีเมื่อเข้าสู่ระบบ
 */
function resetPrimarySuperAdminPassword() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  setupDatabase();

  const found = findUserRecord_(ss, PRIMARY_SUPER_ADMIN_EMAIL);
  if (!found) {
    throw new Error('ไม่พบบัญชี ' + PRIMARY_SUPER_ADMIN_EMAIL + ' ในชีต Users');
  }

  const props = PropertiesService.getScriptProperties();
  let customPassword = '';
  if (typeof props.getProperty === 'function') {
    customPassword = String(props.getProperty(EMERGENCY_RECOVERY_PASS_PROP) || '');
  }

  let tempPassword = '';
  let sourceMode = 'auto_generated';
  if (customPassword) {
    validateNewPasswordStrength_(customPassword);
    tempPassword = customPassword;
    sourceMode = 'script_property';
  } else {
    tempPassword = generateStrongTempPassword_(16);
  }

  const hash = hashPassword_(tempPassword);
  const now = nowIso_();
  found.sheet.getRange(found.rowNum, 3, 1, 6).setValues([[ROLES.SUPER_ADMIN, USER_STATUS.ACTIVE, hash, true, 0, '']]);
  found.sheet.getRange(found.rowNum, 11, 1, 2).setValues([[now, 'system_recovery']]);

  if (typeof props.deleteProperty === 'function') {
    if (sourceMode === 'script_property') props.deleteProperty(EMERGENCY_RECOVERY_PASS_PROP);
    props.deleteProperty(FIRST_TIME_ACTIVATION_PROP);
  }
  if (typeof props.setProperty === 'function') {
    props.setProperty(FIRST_TIME_COMPLETED_PROP, 'true');
  }

  revokeAllUserSessions_(ss, PRIMARY_SUPER_ADMIN_EMAIL, 'primary_emergency_reset');

  appendAudit_(
    ss,
    'รีเซ็ตรหัสผ่านฉุกเฉิน',
    'user',
    PRIMARY_SUPER_ADMIN_EMAIL,
    PRIMARY_SUPER_ADMIN_EMAIL,
    'รีเซ็ตรหัสผ่านบัญชี Super Admin หลักจาก Apps Script Editor และยกเลิกเซสชันเดิมทั้งหมด',
    'system_recovery',
    null,
    { username: PRIMARY_SUPER_ADMIN_EMAIL, role: ROLES.SUPER_ADMIN, status: USER_STATUS.ACTIVE, mustChangePassword: true }
  );

  if (sourceMode === 'script_property') {
    const out = {
      username: PRIMARY_SUPER_ADMIN_EMAIL,
      role: ROLES.SUPER_ADMIN,
      mode: 'custom_script_property_wiped',
      mustChangePassword: true,
      note: 'แฮชรหัสผ่านกู้คืนและลบค่าจาก Script Properties เรียบร้อยแล้ว กรุณาเข้าสู่ระบบและเปลี่ยนรหัสผ่านใหม่ทันที',
    };
    Logger.log('=== EMERGENCY PASSWORD RESET COMPLETE (CUSTOM PROPERTY WIPED) ===');
    Logger.log(JSON.stringify(out, null, 2));
    return out;
  }

  const output = {
    username: PRIMARY_SUPER_ADMIN_EMAIL,
    role: ROLES.SUPER_ADMIN,
    mode: 'emergency_temp_password_one_time',
    temporaryPassword: tempPassword,
    mustChangePassword: true,
    note: 'กรุณาคัดลอกรหัสผ่านชั่วคราวนี้แล้วเข้าสู่ระบบเพื่อเปลี่ยนรหัสผ่านใหม่ทันที (>= 12 ตัวอักษร — จะไม่แสดงซ้ำ)',
  };
  Logger.log('=== EMERGENCY ONE-TIME PASSWORD FOR ' + PRIMARY_SUPER_ADMIN_EMAIL + ' (DO NOT SHARE PUBLICLY) ===');
  Logger.log(JSON.stringify(output, null, 2));
  return output;
}

/**
 * ตรวจสอบความพร้อมฝั่ง Backend (รันได้จาก Apps Script Editor โดยไม่แก้ไขข้อมูลเดิม)
 */
function verifyBackendSetup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const usersSheet = ss.getSheetByName(SHEET_NAMES.USERS);
  const users = usersSheet ? sheetToObjects_(usersSheet) : [];
  const primaryUser = users.find(function (u) {
    return normalizeEmail_(u.username) === PRIMARY_SUPER_ADMIN_EMAIL;
  });
  const setupStatus = getFirstTimeSetupStatus_(ss);

  const summary = {
    authMode: 'username_password_pbkdf2_sha256_first_time_setup',
    pbkdf2Iterations: AUTH_SECURITY.PBKDF2_ITERATIONS,
    minPasswordLength: AUTH_SECURITY.MIN_PASSWORD_LENGTH,
    sessionTtlHours: AUTH_SECURITY.SESSION_TTL_HOURS,
    singlePrimarySuperAdmin: {
      username: PRIMARY_SUPER_ADMIN_EMAIL,
      exists: Boolean(primaryUser),
      role: primaryUser ? String(primaryUser.role || '') : 'missing',
      status: primaryUser ? String(primaryUser.status || '') : 'missing',
      passwordInitialized: Boolean(primaryUser && String(primaryUser.password_hash || '').indexOf('pbkdf2_sha256$') === 0),
      mustChangePassword: primaryUser ? toBool_(primaryUser.must_change_password, false) : false,
    },
    firstTimeSetup: {
      firstTimeSetupOpen: setupStatus.firstTimeSetupOpen,
      activationCodeIssued: setupStatus.activationCodeIssued,
      permanentlyClosed: !setupStatus.firstTimeSetupOpen,
    },
    sheets: {
      Links: ss.getSheetByName(SHEET_NAMES.LINKS) ? Math.max(0, ss.getSheetByName(SHEET_NAMES.LINKS).getLastRow() - 1) : -1,
      Topics: ss.getSheetByName(SHEET_NAMES.TOPICS) ? Math.max(0, ss.getSheetByName(SHEET_NAMES.TOPICS).getLastRow() - 1) : -1,
      Organizations: ss.getSheetByName(SHEET_NAMES.ORGS) ? Math.max(0, ss.getSheetByName(SHEET_NAMES.ORGS).getLastRow() - 1) : -1,
      AuditLog: ss.getSheetByName(SHEET_NAMES.AUDIT) ? Math.max(0, ss.getSheetByName(SHEET_NAMES.AUDIT).getLastRow() - 1) : -1,
      Users: users.length,
      Sessions: ss.getSheetByName(SHEET_NAMES.SESSIONS) ? Math.max(0, ss.getSheetByName(SHEET_NAMES.SESSIONS).getLastRow() - 1) : -1,
    },
  };

  Logger.log(JSON.stringify(summary, null, 2));
  return summary;
}

function getFirstTimeSetupStatus_(ss) {
  const props = PropertiesService.getScriptProperties();
  const completedFlag = String(props.getProperty(FIRST_TIME_COMPLETED_PROP) || '') === 'true';
  const found = findUserRecord_(ss, PRIMARY_SUPER_ADMIN_EMAIL);
  const hasPassword = Boolean(found && String(found.raw.password_hash || '').trim().indexOf('pbkdf2_sha256$') === 0);

  // If password is already initialized in Users sheet, ensure First-Time Setup is permanently marked closed
  if (hasPassword && !completedFlag) {
    if (typeof props.setProperty === 'function') {
      props.setProperty(FIRST_TIME_COMPLETED_PROP, 'true');
    }
    if (typeof props.deleteProperty === 'function') {
      props.deleteProperty(FIRST_TIME_ACTIVATION_PROP);
    }
  }

  const firstTimeSetupOpen = !hasPassword && !completedFlag;
  let activationCodeIssued = false;

  if (firstTimeSetupOpen) {
    const rawRec = String(props.getProperty(FIRST_TIME_ACTIVATION_PROP) || '').trim();
    if (rawRec) {
      try {
        const rec = JSON.parse(rawRec);
        const expiresMs = Date.parse(String(rec.expiresAt || ''));
        if (rec && rec.codeHash && !isNaN(expiresMs) && expiresMs > Date.now()) {
          activationCodeIssued = true;
        }
      } catch (_) {
        activationCodeIssued = false;
      }
    }
  }

  return {
    firstTimeSetupOpen: firstTimeSetupOpen,
    activationCodeIssued: activationCodeIssued,
    primaryUsername: PRIMARY_SUPER_ADMIN_EMAIL,
  };
}

function ensureSheet_(ss, sheetName, headers) {
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    return sheet;
  }

  // Non-destructive header upgrade: append any missing trailing columns without modifying existing data
  const lastCol = sheet.getLastColumn();
  if (lastCol < headers.length) {
    const existingHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
      return String(h || '').trim();
    });
    for (let c = lastCol; c < headers.length; c++) {
      if (existingHeaders.indexOf(headers[c]) === -1) {
        const cell = sheet.getRange(1, c + 1);
        cell.setValue(headers[c]);
        cell.setFontWeight('bold');
      }
    }
  }
  return sheet;
}

function ensurePrimarySuperAdminAccount_(ss) {
  const sheet = ss.getSheetByName(SHEET_NAMES.USERS);
  if (!sheet) return;
  const rows = sheetToObjects_(sheet);
  const now = nowIso_();

  let hasPrimary = false;
  for (let i = 0; i < rows.length; i++) {
    const uname = normalizeEmail_(rows[i].username);
    if (uname === PRIMARY_SUPER_ADMIN_EMAIL) {
      hasPrimary = true;
      const rowNum = i + 2;
      if (String(rows[i].role || '') !== ROLES.SUPER_ADMIN || String(rows[i].status || '') !== USER_STATUS.ACTIVE) {
        sheet.getRange(rowNum, 3, 1, 2).setValues([[ROLES.SUPER_ADMIN, USER_STATUS.ACTIVE]]);
        sheet.getRange(rowNum, 11, 1, 2).setValues([[now, 'system_guard']]);
      }
      break;
    }
  }

  if (!hasPrimary) {
    sheet.appendRow([
      PRIMARY_SUPER_ADMIN_EMAIL,
      'กลุ่มงานสุขภาพดิจิทัล สสจ.นครนายก (Super Admin หลัก)',
      ROLES.SUPER_ADMIN,
      USER_STATUS.ACTIVE,
      '', // password_hash ตั้งผ่านหน้า First-Time Setup ด้วย Activation Code จาก Backend เท่านั้น (ไม่ฝังในโค้ด)
      false,
      0,
      '',
      now,
      'system',
      now,
      'system',
      '',
    ]);
  }
}

function setupIfNeeded_(ss) {
  const links = ss.getSheetByName(SHEET_NAMES.LINKS);
  const topics = ss.getSheetByName(SHEET_NAMES.TOPICS);
  const orgs = ss.getSheetByName(SHEET_NAMES.ORGS);
  const audit = ss.getSheetByName(SHEET_NAMES.AUDIT);
  const users = ss.getSheetByName(SHEET_NAMES.USERS);
  const sessions = ss.getSheetByName(SHEET_NAMES.SESSIONS);

  if (
    !links ||
    !topics ||
    !orgs ||
    !audit ||
    !users ||
    !sessions ||
    audit.getLastColumn() < AUDIT_HEADERS.length
  ) {
    setupDatabase();
  } else {
    ensurePrimarySuperAdminAccount_(ss);
  }
}

/* ============================================================================
 * HTTP Endpoints
 * ========================================================================== */

/**
 * GET Endpoint — อ่านข้อมูลสาธารณะและสถานะ First-Time Setup (เฉพาะค่า boolean ปลอดภัย)
 * ไม่เปิดเผยลิงก์ที่ซ่อน, รายการที่ถูกลบ, Users, Sessions, Activation Code หรือ AuditLog
 */
function doGet(e) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    setupIfNeeded_(ss);
    const data = readPublicData_(ss);
    const setupStatus = getFirstTimeSetupStatus_(ss);
    return jsonResponse_({ ok: true, data: data, setupStatus: setupStatus });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: 'ไม่สามารถอ่านข้อมูลจากฐานข้อมูลได้: ' + String(err && err.message ? err.message : err),
    });
  }
}

/**
 * POST Endpoint — จัดการ Login, Session, Password Change, User Management และ CRUD
 * ใช้ text/plain JSON body เพื่อรองรับ CORS จาก GitHub Pages โดยไม่ติด Preflight
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const rawBody = e && e.postData && e.postData.contents ? String(e.postData.contents) : '';
    if (!rawBody || rawBody.length > RATE_LIMIT.MAX_SEED_PAYLOAD_BYTES) {
      return jsonResponse_({ ok: false, status: 400, error: 'ขนาดคำขอไม่ถูกต้องหรือใหญ่เกินกำหนด' });
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch (_) {
      return jsonResponse_({ ok: false, status: 400, error: 'รูปแบบข้อมูล JSON ไม่ถูกต้อง' });
    }

    const action = String(payload.action || '').trim();
    if (!action) {
      return jsonResponse_({ ok: false, status: 400, error: 'ไม่ระบุประเภทคำสั่ง (action)' });
    }

    if (action !== 'bootstrap_seed' && rawBody.length > RATE_LIMIT.MAX_PAYLOAD_BYTES) {
      return jsonResponse_({ ok: false, status: 400, error: 'ขนาดข้อมูลเกินขีดจำกัดที่อนุญาต' });
    }

    // 1. Honeypot anti-spam check
    if (payload.honeypot && String(payload.honeypot).trim() !== '') {
      return jsonResponse_({ ok: false, status: 400, error: 'คำขอถูกปฏิเสธโดยระบบป้องกันสแปม' });
    }

    // 2. Rate limiting (stricter bucket on login and first-time setup attempts)
    const clientToken = sanitizeId_(payload.clientToken || 'anon');
    if (!checkRateLimit_(clientToken, action === 'login' || action === 'complete_first_time_setup')) {
      return jsonResponse_({
        ok: false,
        status: 429,
        error: 'มีการส่งคำขอถี่เกินไป กรุณารอสักครู่แล้วลองใหม่อีกครั้ง',
      });
    }

    // 3. Acquire script lock to prevent concurrent corruption and race conditions
    const locked = lock.tryLock(10000);
    if (!locked) {
      return jsonResponse_({
        ok: false,
        status: 503,
        error: 'ระบบกำลังประมวลผลคำขออื่น กรุณาลองใหม่อีกครั้ง',
      });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    setupIfNeeded_(ss);

    // 4a. First-Time Setup endpoint (one-time activation code verified strictly at Backend)
    if (action === 'complete_first_time_setup') {
      return handleCompleteFirstTimeSetup_(ss, payload);
    }

    // 4b. Public Login endpoint (Username + Password verified strictly at Backend)
    if (action === 'login') {
      return handleLogin_(ss, payload.username, payload.password);
    }

    // 5. All other POST actions require a valid, non-expired, non-revoked Backend Session
    const sessionCtx = verifySessionToken_(ss, payload.sessionToken);
    const authUser = sessionCtx.user;
    const role = authUser.role;
    const authInfo = buildAuthInfo_(authUser, sessionCtx.expiresAt);

    // 5a. Logout endpoint (allowed even when mustChangePassword is true)
    if (action === 'logout') {
      revokeSessionById_(ss, sessionCtx.sessionId, 'user_logout');
      appendAudit_(ss, 'ออกจากระบบ', 'auth', authUser.username, authUser.username, 'ผู้ใช้ออกจากระบบ', authUser.username, null, null);
      return jsonResponse_({ ok: true, message: 'ออกจากระบบเรียบร้อยแล้ว' });
    }

    // 5b. Session inspection endpoint
    if (action === 'auth_me') {
      const dataForRole = authUser.mustChangePassword ? readPublicData_(ss) : readDataForRole_(ss, role);
      return jsonResponse_({
        ok: true,
        auth: authInfo,
        data: dataForRole,
        message: authUser.mustChangePassword
          ? 'กรุณาเปลี่ยนรหัสผ่านใหม่ก่อนเริ่มใช้งานระบบ'
          : 'ตรวจสอบเซสชันสำเร็จ',
      });
    }

    // 5c. Change own password endpoint (allowed & required when mustChangePassword is true)
    if (action === 'change_password') {
      return handleChangeOwnPassword_(ss, sessionCtx, payload.currentPassword, payload.newPassword);
    }

    // 5d. Enforce mandatory password change before ANY privileged operation
    if (authUser.mustChangePassword) {
      return jsonResponse_({
        ok: false,
        status: 403,
        code: 'MUST_CHANGE_PASSWORD',
        auth: authInfo,
        error: 'กรุณาเปลี่ยนรหัสผ่านเริ่มต้นก่อนดำเนินการอื่นในระบบ',
      });
    }

    // 5e. Super Admin-only actions enforcement
    const SUPER_ADMIN_ONLY_ACTIONS = {
      bootstrap_seed: true,
      list_users: true,
      create_user: true,
      update_user_role: true,
      suspend_user: true,
      activate_user: true,
      revoke_user: true,
      reset_user_password: true,
      restore_link: true,
      restore_topic: true,
      restore_org: true,
      list_audit_logs: true,
      create_topic: true,
      update_topic: true,
      soft_delete_topic: true,
      reorder_topics: true,
      create_org: true,
      update_org: true,
      soft_delete_org: true,
      reorder_orgs: true,
    };

    if (SUPER_ADMIN_ONLY_ACTIONS[action] && role !== ROLES.SUPER_ADMIN) {
      return jsonResponse_({
        ok: false,
        status: 403,
        auth: authInfo,
        error: 'คำสั่งนี้สงวนสิทธิ์เฉพาะ Super Admin เท่านั้น',
      });
    }

    // Actor is ALWAYS the authenticated session username from Backend
    const actorEmail = authUser.username;
    let message = 'บันทึกข้อมูลเรียบร้อยแล้ว';
    let extra = {};

    switch (action) {
      case 'list_users':
      case 'list_audit_logs':
        message = 'โหลดข้อมูลสำเร็จ';
        break;
      case 'bootstrap_seed':
        message = handleBootstrapSeed_(ss, payload, actorEmail);
        break;
      case 'create_user': {
        const res = handleCreateUser_(ss, payload, actorEmail);
        message = res.message;
        extra = { temporaryPassword: res.temporaryPassword, targetUsername: res.username };
        break;
      }
      case 'update_user_role':
        message = handleUpdateUserRole_(ss, payload.username, payload.role, actorEmail);
        break;
      case 'suspend_user':
        message = handleSetUserStatus_(ss, payload.username, USER_STATUS.SUSPENDED, actorEmail);
        break;
      case 'activate_user':
        message = handleSetUserStatus_(ss, payload.username, USER_STATUS.ACTIVE, actorEmail);
        break;
      case 'revoke_user':
        message = handleSetUserStatus_(ss, payload.username, USER_STATUS.REVOKED, actorEmail);
        break;
      case 'reset_user_password': {
        const res = handleResetUserPassword_(ss, payload.username, actorEmail);
        message = res.message;
        extra = { temporaryPassword: res.temporaryPassword, targetUsername: res.username };
        break;
      }
      case 'create_link':
        message = handleCreateLink_(ss, payload.item || {}, actorEmail);
        break;
      case 'update_link':
        message = handleUpdateLink_(ss, payload.item || {}, actorEmail);
        break;
      case 'toggle_link_visibility':
        message = handleToggleLinkVisibility_(ss, payload.id, payload.visible, actorEmail);
        break;
      case 'soft_delete_link':
        message = handleSoftDeleteEntity_(ss, SHEET_NAMES.LINKS, 'link', payload.id, actorEmail);
        break;
      case 'restore_link':
        message = handleRestoreEntity_(ss, SHEET_NAMES.LINKS, 'link', payload.id, actorEmail);
        break;
      case 'reorder_links':
        message = handleReorderEntities_(ss, SHEET_NAMES.LINKS, 'link', payload.order || [], actorEmail);
        break;
      case 'create_topic':
        message = handleCreateGroup_(ss, SHEET_NAMES.TOPICS, 'topic', payload.item || {}, actorEmail);
        break;
      case 'update_topic':
        message = handleUpdateGroup_(ss, SHEET_NAMES.TOPICS, 'topic', payload.item || {}, actorEmail);
        break;
      case 'soft_delete_topic':
        message = handleSoftDeleteEntity_(ss, SHEET_NAMES.TOPICS, 'topic', payload.id, actorEmail);
        break;
      case 'restore_topic':
        message = handleRestoreEntity_(ss, SHEET_NAMES.TOPICS, 'topic', payload.id, actorEmail);
        break;
      case 'reorder_topics':
        message = handleReorderEntities_(ss, SHEET_NAMES.TOPICS, 'topic', payload.order || [], actorEmail);
        break;
      case 'create_org':
        message = handleCreateGroup_(ss, SHEET_NAMES.ORGS, 'org', payload.item || {}, actorEmail);
        break;
      case 'update_org':
        message = handleUpdateGroup_(ss, SHEET_NAMES.ORGS, 'org', payload.item || {}, actorEmail);
        break;
      case 'soft_delete_org':
        message = handleSoftDeleteEntity_(ss, SHEET_NAMES.ORGS, 'org', payload.id, actorEmail);
        break;
      case 'restore_org':
        message = handleRestoreEntity_(ss, SHEET_NAMES.ORGS, 'org', payload.id, actorEmail);
        break;
      case 'reorder_orgs':
        message = handleReorderEntities_(ss, SHEET_NAMES.ORGS, 'org', payload.order || [], actorEmail);
        break;
      default:
        return jsonResponse_({ ok: false, status: 400, error: 'ไม่รองรับคำสั่ง: ' + action });
    }

    const updatedData = readDataForRole_(ss, role);
    return jsonResponse_(
      Object.assign({ ok: true, message: message, auth: authInfo, data: updatedData }, extra)
    );
  } catch (err) {
    const statusCode = err && err.statusCode ? err.statusCode : 400;
    return jsonResponse_({
      ok: false,
      status: statusCode,
      error: String(err && err.message ? err.message : err),
    });
  } finally {
    try {
      lock.releaseLock();
    } catch (_) {
      // ignore
    }
  }
}

/* ============================================================================
 * Authentication, Session Management & Password Hashing (PBKDF2-HMAC-SHA256)
 * ========================================================================== */

function createAuthError_(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode || 401;
  return err;
}

function buildAuthInfo_(user, expiresAt) {
  return {
    authenticated: true,
    username: user.username,
    displayName: user.displayName || user.username,
    role: user.role,
    isPrimaryAgencyAdmin: user.username === PRIMARY_SUPER_ADMIN_EMAIL,
    mustChangePassword: Boolean(user.mustChangePassword),
    expiresAt: String(expiresAt || ''),
  };
}

function findUserRecord_(ss, rawUsername) {
  const username = normalizeEmail_(rawUsername);
  if (!username) return null;
  const sheet = ss.getSheetByName(SHEET_NAMES.USERS);
  if (!sheet) return null;
  const rows = sheetToObjects_(sheet);
  for (let i = 0; i < rows.length; i++) {
    if (normalizeEmail_(rows[i].username) === username) {
      return {
        rowNum: i + 2,
        sheet: sheet,
        raw: rows[i],
        user: serializeUserRow_(rows[i]),
      };
    }
  }
  return null;
}

function handleLogin_(ss, rawUsername, rawPassword) {
  const username = normalizeEmail_(rawUsername);
  const password = String(rawPassword || '');

  if (!isValidEmail_(username) || !password || password.length > AUTH_SECURITY.MAX_PASSWORD_LENGTH) {
    return jsonResponse_({
      ok: false,
      status: 401,
      error: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง',
    });
  }

  const found = findUserRecord_(ss, username);
  if (!found) {
    // Perform dummy hash work to mitigate timing-based user enumeration
    verifyPassword_(password, 'pbkdf2_sha256$1000$00112233445566778899aabbccddeeff$' + '0'.repeat(64));
    return jsonResponse_({
      ok: false,
      status: 401,
      error: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง',
    });
  }

  const u = found.user;
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();

  // Check active status (primary agency Super Admin is always Active)
  if (u.status !== USER_STATUS.ACTIVE) {
    appendAudit_(
      ss,
      'เข้าสู่ระบบไม่สำเร็จ',
      'auth',
      u.username,
      u.username,
      'บัญชีอยู่ในสถานะ ' + u.status,
      u.username,
      null,
      null
    );
    return jsonResponse_({
      ok: false,
      status: 403,
      error: 'บัญชีนี้ถูกระงับหรือเพิกถอนสิทธิ์แล้ว กรุณาติดต่อ Super Admin หลักของหน่วยงาน',
    });
  }

  // Check brute-force lockout window
  if (u.lockedUntil) {
    const lockedUntilMs = Date.parse(u.lockedUntil);
    if (!isNaN(lockedUntilMs) && lockedUntilMs > nowMs) {
      const remainMin = Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 60000));
      return jsonResponse_({
        ok: false,
        status: 429,
        error: 'บัญชีถูกล็อกชั่วคราวเนื่องจากใส่รหัสผ่านผิดหลายครั้ง กรุณารอ ' + remainMin + ' นาทีแล้วลองใหม่',
      });
    }
  }

  const storedHash = String(found.raw.password_hash || '').trim();
  if (!storedHash) {
    const setupMsg =
      u.username === PRIMARY_SUPER_ADMIN_EMAIL
        ? 'บัญชีนี้ยังไม่ได้ตั้งรหัสผ่านครั้งแรก กรุณาใช้หน้า "ตั้งรหัสผ่านครั้งแรก (First-Time Setup)" พร้อมรหัสเปิดใช้งานจาก Backend'
        : 'บัญชีนี้ยังไม่ได้ตั้งค่ารหัสผ่าน กรุณาติดต่อ Super Admin หลักของหน่วยงาน';
    return jsonResponse_({
      ok: false,
      status: 403,
      code: u.username === PRIMARY_SUPER_ADMIN_EMAIL ? 'FIRST_TIME_SETUP_REQUIRED' : 'PASSWORD_NOT_SET',
      setupStatus: getFirstTimeSetupStatus_(ss),
      error: setupMsg,
    });
  }

  const passwordOk = verifyPassword_(password, storedHash);
  if (!passwordOk) {
    const nextFails = (Number(found.raw.failed_login_count) || 0) + 1;
    let nextLockedUntil = '';
    if (nextFails >= AUTH_SECURITY.MAX_FAILED_LOGINS) {
      nextLockedUntil = new Date(nowMs + AUTH_SECURITY.LOCKOUT_MINUTES * 60000).toISOString();
    }
    found.sheet.getRange(found.rowNum, 7, 1, 2).setValues([[nextFails, nextLockedUntil]]);
    found.sheet.getRange(found.rowNum, 11).setValue(now);

    appendAudit_(
      ss,
      'เข้าสู่ระบบไม่สำเร็จ',
      'auth',
      u.username,
      u.username,
      nextLockedUntil
        ? 'รหัสผ่านไม่ถูกต้องครบ ' + nextFails + ' ครั้ง (ล็อกบัญชี ' + AUTH_SECURITY.LOCKOUT_MINUTES + ' นาที)'
        : 'รหัสผ่านไม่ถูกต้อง (ครั้งที่ ' + nextFails + '/' + AUTH_SECURITY.MAX_FAILED_LOGINS + ')',
      u.username,
      null,
      null
    );

    if (nextLockedUntil) {
      return jsonResponse_({
        ok: false,
        status: 429,
        error:
          'ใส่รหัสผ่านผิดเกิน ' +
          AUTH_SECURITY.MAX_FAILED_LOGINS +
          ' ครั้ง บัญชีถูกล็อกชั่วคราว ' +
          AUTH_SECURITY.LOCKOUT_MINUTES +
          ' นาที',
      });
    }
    return jsonResponse_({
      ok: false,
      status: 401,
      error: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง',
    });
  }

  // Successful login: reset failed count & lockout, record last_login_at, issue new session
  found.sheet.getRange(found.rowNum, 7, 1, 2).setValues([[0, '']]);
  found.sheet.getRange(found.rowNum, 11).setValue(now);
  found.sheet.getRange(found.rowNum, 13).setValue(now);

  const session = createSession_(ss, u.username, u.role);
  const authInfo = buildAuthInfo_(u, session.expiresAt);

  appendAudit_(
    ss,
    'เข้าสู่ระบบสำเร็จ',
    'auth',
    u.username,
    u.username,
    u.mustChangePassword ? 'เข้าสู่ระบบด้วยรหัสผ่านชั่วคราว (รอเปลี่ยนรหัสผ่าน)' : 'เข้าสู่ระบบผู้ดูแล (' + u.role + ')',
    u.username,
    null,
    { role: u.role, mustChangePassword: u.mustChangePassword }
  );

  const data = u.mustChangePassword ? readPublicData_(ss) : readDataForRole_(ss, u.role);
  return jsonResponse_({
    ok: true,
    sessionToken: session.rawToken,
    auth: authInfo,
    data: data,
    message: u.mustChangePassword
      ? 'เข้าสู่ระบบสำเร็จ กรุณาตั้งรหัสผ่านใหม่ก่อนเริ่มใช้งาน'
      : 'เข้าสู่ระบบสำเร็จ: ' + u.username,
  });
}

function handleChangeOwnPassword_(ss, sessionCtx, rawCurrentPassword, rawNewPassword) {
  const currentPassword = String(rawCurrentPassword || '');
  const newPassword = String(rawNewPassword || '');
  const username = sessionCtx.user.username;

  const found = findUserRecord_(ss, username);
  if (!found || found.user.status !== USER_STATUS.ACTIVE) {
    throw createAuthError_('บัญชีผู้ใช้งานไม่พร้อมใช้งาน', 403);
  }

  const storedHash = String(found.raw.password_hash || '').trim();
  if (!verifyPassword_(currentPassword, storedHash)) {
    throw createAuthError_('รหัสผ่านปัจจุบันไม่ถูกต้อง', 400);
  }

  validateNewPasswordStrength_(newPassword);
  if (currentPassword === newPassword) {
    throw createAuthError_('รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม', 400);
  }

  const now = nowIso_();
  const newHash = hashPassword_(newPassword);
  found.sheet.getRange(found.rowNum, 5, 1, 4).setValues([[newHash, false, 0, '']]);
  found.sheet.getRange(found.rowNum, 11, 1, 2).setValues([[now, escapeForSheetCell_(username)]]);

  // Revoke ALL existing sessions on password change, then issue a fresh rotated session
  revokeAllUserSessions_(ss, username, 'password_changed');
  const freshSession = createSession_(ss, username, found.user.role);

  const refreshedUser = Object.assign({}, found.user, { mustChangePassword: false });
  const authInfo = buildAuthInfo_(refreshedUser, freshSession.expiresAt);

  appendAudit_(
    ss,
    'เปลี่ยนรหัสผ่านตนเอง',
    'user',
    username,
    username,
    'เปลี่ยนรหัสผ่านสำเร็จและยกเลิกเซสชันเดิมทั้งหมด',
    username,
    { mustChangePassword: found.user.mustChangePassword },
    { mustChangePassword: false }
  );

  const data = readDataForRole_(ss, refreshedUser.role);
  return jsonResponse_({
    ok: true,
    sessionToken: freshSession.rawToken,
    auth: authInfo,
    data: data,
    message: 'เปลี่ยนรหัสผ่านเรียบร้อยแล้ว',
  });
}

function handleCompleteFirstTimeSetup_(ss, payload) {
  const status = getFirstTimeSetupStatus_(ss);
  if (!status.firstTimeSetupOpen) {
    return jsonResponse_({
      ok: false,
      status: 403,
      code: 'FIRST_TIME_SETUP_CLOSED',
      setupStatus: status,
      error: 'การตั้งรหัสผ่านครั้งแรกถูกปิดถาวรแล้ว กรุณาเข้าสู่ระบบด้วยอีเมลและรหัสผ่านตามปกติ',
    });
  }

  const username = normalizeEmail_(payload && payload.username);
  if (username !== PRIMARY_SUPER_ADMIN_EMAIL) {
    appendAudit_(
      ss,
      'ตั้งรหัสผ่านครั้งแรกไม่สำเร็จ',
      'auth',
      username || 'unknown',
      username || 'unknown',
      'พยายามตั้งรหัสผ่านครั้งแรกด้วยชื่อผู้ใช้ที่ไม่ใช่ Super Admin หลัก',
      username || 'anonymous',
      null,
      null
    );
    return jsonResponse_({
      ok: false,
      status: 403,
      error: 'การตั้งรหัสผ่านครั้งแรกอนุญาตเฉพาะบัญชี Super Admin หลัก (' + PRIMARY_SUPER_ADMIN_EMAIL + ') เท่านั้น',
    });
  }

  const props = PropertiesService.getScriptProperties();
  const rawRec = String(props.getProperty(FIRST_TIME_ACTIVATION_PROP) || '').trim();
  if (!rawRec) {
    return jsonResponse_({
      ok: false,
      status: 403,
      code: 'ACTIVATION_CODE_MISSING',
      setupStatus: status,
      error: 'ยังไม่ได้สร้างรหัสเปิดใช้งานครั้งแรก หรือรหัสถูกยกเลิกแล้ว กรุณารันฟังก์ชัน generateFirstTimeActivationCode ใน Apps Script Editor',
    });
  }

  let rec;
  try {
    rec = JSON.parse(rawRec);
  } catch (_) {
    if (typeof props.deleteProperty === 'function') props.deleteProperty(FIRST_TIME_ACTIVATION_PROP);
    return jsonResponse_({
      ok: false,
      status: 403,
      code: 'ACTIVATION_CODE_INVALID_STATE',
      setupStatus: getFirstTimeSetupStatus_(ss),
      error: 'ข้อมูลรหัสเปิดใช้งานไม่สมบูรณ์ กรุณารันฟังก์ชัน generateFirstTimeActivationCode ใหม่ใน Apps Script Editor',
    });
  }

  const nowMs = Date.now();
  const expiresMs = Date.parse(String(rec.expiresAt || ''));
  if (!rec || !rec.codeHash || isNaN(expiresMs) || expiresMs <= nowMs) {
    if (typeof props.deleteProperty === 'function') props.deleteProperty(FIRST_TIME_ACTIVATION_PROP);
    return jsonResponse_({
      ok: false,
      status: 403,
      code: 'ACTIVATION_CODE_EXPIRED',
      setupStatus: getFirstTimeSetupStatus_(ss),
      error: 'รหัสเปิดใช้งานครั้งแรกหมดอายุแล้ว กรุณารันฟังก์ชัน generateFirstTimeActivationCode ใหม่ใน Apps Script Editor',
    });
  }

  if (rec.lockedUntil) {
    const lockedUntilMs = Date.parse(String(rec.lockedUntil));
    if (!isNaN(lockedUntilMs) && lockedUntilMs > nowMs) {
      const remainMin = Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 60000));
      return jsonResponse_({
        ok: false,
        status: 429,
        error: 'ระงับการยืนยันรหัสเปิดใช้งานชั่วคราวเนื่องจากกรอกผิดหลายครั้ง กรุณารอ ' + remainMin + ' นาทีแล้วลองใหม่',
      });
    }
    rec.lockedUntil = '';
  }

  const normalizedInputCode = normalizeActivationCode_(payload && payload.activationCode);
  const inputHash = normalizedInputCode ? sha256Hex_(normalizedInputCode) : '';
  if (!normalizedInputCode || !constantTimeEqual_(inputHash, String(rec.codeHash || ''))) {
    rec.failedAttempts = (Number(rec.failedAttempts) || 0) + 1;
    rec.totalFailedAttempts = (Number(rec.totalFailedAttempts) || 0) + 1;

    if (rec.totalFailedAttempts >= AUTH_SECURITY.MAX_ACTIVATION_FAILS_INVALIDATE) {
      if (typeof props.deleteProperty === 'function') props.deleteProperty(FIRST_TIME_ACTIVATION_PROP);
      appendAudit_(
        ss,
        'ยกเลิกรหัสเปิดใช้งานอัตโนมัติ',
        'auth',
        PRIMARY_SUPER_ADMIN_EMAIL,
        PRIMARY_SUPER_ADMIN_EMAIL,
        'กรอกรหัสเปิดใช้งานครั้งแรกผิดสะสมครบ ' + rec.totalFailedAttempts + ' ครั้ง ระบบยกเลิกรหัสเดิมเพื่อความปลอดภัย',
        'anonymous',
        null,
        null
      );
      return jsonResponse_({
        ok: false,
        status: 403,
        code: 'ACTIVATION_CODE_REVOKED',
        setupStatus: getFirstTimeSetupStatus_(ss),
        error: 'กรอกรหัสเปิดใช้งานผิดหลายครั้ง ระบบยกเลิกรหัสเปิดใช้งานเดิมอัตโนมัติ กรุณาสร้างรหัสใหม่จาก Apps Script Editor',
      });
    }

    if (rec.failedAttempts >= AUTH_SECURITY.MAX_ACTIVATION_FAILS_LOCK) {
      rec.failedAttempts = 0;
      rec.lockedUntil = new Date(nowMs + AUTH_SECURITY.LOCKOUT_MINUTES * 60000).toISOString();
      props.setProperty(FIRST_TIME_ACTIVATION_PROP, JSON.stringify(rec));
      appendAudit_(
        ss,
        'ตั้งรหัสผ่านครั้งแรกไม่สำเร็จ',
        'auth',
        PRIMARY_SUPER_ADMIN_EMAIL,
        PRIMARY_SUPER_ADMIN_EMAIL,
        'กรอกรหัสเปิดใช้งานผิดครบ ' + AUTH_SECURITY.MAX_ACTIVATION_FAILS_LOCK + ' ครั้ง (ล็อกชั่วคราว ' + AUTH_SECURITY.LOCKOUT_MINUTES + ' นาที)',
        'anonymous',
        null,
        null
      );
      return jsonResponse_({
        ok: false,
        status: 429,
        error: 'กรอกรหัสเปิดใช้งานผิดหลายครั้ง ระงับการยืนยันชั่วคราว ' + AUTH_SECURITY.LOCKOUT_MINUTES + ' นาที',
      });
    }

    props.setProperty(FIRST_TIME_ACTIVATION_PROP, JSON.stringify(rec));
    appendAudit_(
      ss,
      'ตั้งรหัสผ่านครั้งแรกไม่สำเร็จ',
      'auth',
      PRIMARY_SUPER_ADMIN_EMAIL,
      PRIMARY_SUPER_ADMIN_EMAIL,
      'รหัสเปิดใช้งานไม่ถูกต้อง (ครั้งที่ ' + rec.failedAttempts + '/' + AUTH_SECURITY.MAX_ACTIVATION_FAILS_LOCK + ')',
      'anonymous',
      null,
      null
    );
    return jsonResponse_({
      ok: false,
      status: 401,
      error: 'รหัสเปิดใช้งานไม่ถูกต้อง กรุณาตรวจสอบและลองใหม่อีกครั้ง',
    });
  }

  const newPassword = String((payload && payload.newPassword) || '');
  const confirmPassword = String((payload && payload.confirmPassword) || '');
  validateNewPasswordStrength_(newPassword);
  if (newPassword !== confirmPassword) {
    throw createAuthError_('รหัสผ่านและยืนยันรหัสผ่านไม่ตรงกัน', 400);
  }

  const found = findUserRecord_(ss, PRIMARY_SUPER_ADMIN_EMAIL);
  if (!found) {
    throw createAuthError_('ไม่พบบัญชี Super Admin หลักในฐานข้อมูล', 500);
  }

  const now = new Date(nowMs).toISOString();
  const passwordHash = hashPassword_(newPassword);
  found.sheet.getRange(found.rowNum, 3, 1, 6).setValues([[ROLES.SUPER_ADMIN, USER_STATUS.ACTIVE, passwordHash, false, 0, '']]);
  found.sheet.getRange(found.rowNum, 11, 1, 3).setValues([[now, escapeForSheetCell_(PRIMARY_SUPER_ADMIN_EMAIL), now]]);

  // Permanently close First-Time Setup & destroy the one-time activation code immediately
  if (typeof props.deleteProperty === 'function') {
    props.deleteProperty(FIRST_TIME_ACTIVATION_PROP);
  }
  if (typeof props.setProperty === 'function') {
    props.setProperty(FIRST_TIME_COMPLETED_PROP, 'true');
  }

  revokeAllUserSessions_(ss, PRIMARY_SUPER_ADMIN_EMAIL, 'first_time_setup_completed');
  const session = createSession_(ss, PRIMARY_SUPER_ADMIN_EMAIL, ROLES.SUPER_ADMIN);
  const refreshedUser = Object.assign({}, found.user, {
    role: ROLES.SUPER_ADMIN,
    status: USER_STATUS.ACTIVE,
    mustChangePassword: false,
  });
  const authInfo = buildAuthInfo_(refreshedUser, session.expiresAt);

  appendAudit_(
    ss,
    'ตั้งรหัสผ่านครั้งแรกสำเร็จ',
    'auth',
    PRIMARY_SUPER_ADMIN_EMAIL,
    PRIMARY_SUPER_ADMIN_EMAIL,
    'Super Admin หลักตั้งรหัสผ่านครั้งแรกสำเร็จ ปิดหน้าตั้งค่าครั้งแรกถาวรและยกเลิกรหัสเปิดใช้งานทันที',
    PRIMARY_SUPER_ADMIN_EMAIL,
    null,
    { username: PRIMARY_SUPER_ADMIN_EMAIL, role: ROLES.SUPER_ADMIN, firstTimeSetupClosed: true }
  );

  const data = readDataForRole_(ss, ROLES.SUPER_ADMIN);
  return jsonResponse_({
    ok: true,
    sessionToken: session.rawToken,
    auth: authInfo,
    data: data,
    setupStatus: getFirstTimeSetupStatus_(ss),
    message: 'ตั้งรหัสผ่านครั้งแรกสำเร็จ ระบบปิดหน้าตั้งค่าครั้งแรกถาวรและเข้าสู่ระบบเรียบร้อยแล้ว',
  });
}

function createSession_(ss, username, role) {
  const sheet = ss.getSheetByName(SHEET_NAMES.SESSIONS);
  const nowMs = Date.now();
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + AUTH_SECURITY.SESSION_TTL_HOURS * 3600000).toISOString();
  const sessionId = generateId_('sess');
  const rawToken = generateRandomHex_(32); // 256-bit random token
  const tokenHash = sha256Hex_(rawToken);

  sheet.appendRow([
    sessionId,
    tokenHash,
    escapeForSheetCell_(username),
    role,
    createdAt,
    expiresAt,
    createdAt,
    false,
    '',
    '',
  ]);

  return {
    sessionId: sessionId,
    rawToken: rawToken,
    expiresAt: expiresAt,
  };
}

function verifySessionToken_(ss, rawToken) {
  const token = String(rawToken || '').trim();
  if (!token || token.length < 32 || token.length > 256) {
    throw createAuthError_('กรุณาเข้าสู่ระบบก่อนดำเนินการ', 401);
  }

  const tokenHash = sha256Hex_(token);
  const sheet = ss.getSheetByName(SHEET_NAMES.SESSIONS);
  if (!sheet) {
    throw createAuthError_('ไม่พบข้อมูลเซสชัน กรุณาเข้าสู่ระบบใหม่', 401);
  }

  const rows = sheetToObjects_(sheet);
  let matchedRow = null;
  let matchedRowNum = -1;

  for (let i = rows.length - 1; i >= 0; i--) {
    if (constantTimeEqual_(String(rows[i].token_hash || ''), tokenHash)) {
      matchedRow = rows[i];
      matchedRowNum = i + 2;
      break;
    }
  }

  if (!matchedRow) {
    throw createAuthError_('เซสชันไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่', 401);
  }

  if (toBool_(matchedRow.revoked, false)) {
    throw createAuthError_('เซสชันถูกยกเลิกแล้ว กรุณาเข้าสู่ระบบใหม่', 401);
  }

  const nowMs = Date.now();
  const expiresMs = Date.parse(String(matchedRow.expires_at || ''));
  if (isNaN(expiresMs) || expiresMs <= nowMs) {
    sheet.getRange(matchedRowNum, 8, 1, 3).setValues([[true, new Date(nowMs).toISOString(), 'expired']]);
    throw createAuthError_('เซสชันหมดอายุแล้ว กรุณาเข้าสู่ระบบใหม่', 401);
  }

  // Live check against Users table so suspension/revocation/role change takes effect immediately
  const username = normalizeEmail_(matchedRow.username);
  const found = findUserRecord_(ss, username);
  if (!found || found.user.status !== USER_STATUS.ACTIVE) {
    sheet.getRange(matchedRowNum, 8, 1, 3).setValues([[true, new Date(nowMs).toISOString(), 'account_inactive']]);
    throw createAuthError_('บัญชีผู้ใช้งานถูกระงับหรือเพิกถอนสิทธิ์แล้ว', 401);
  }

  // Update last_seen_at
  sheet.getRange(matchedRowNum, 7).setValue(new Date(nowMs).toISOString());

  return {
    sessionId: String(matchedRow.session_id || ''),
    expiresAt: String(matchedRow.expires_at || ''),
    user: found.user,
  };
}

function revokeSessionById_(ss, sessionId, reason) {
  const sheet = ss.getSheetByName(SHEET_NAMES.SESSIONS);
  if (!sheet || !sessionId) return;
  const rows = sheetToObjects_(sheet);
  const now = nowIso_();
  for (let i = rows.length - 1; i >= 0; i--) {
    if (String(rows[i].session_id || '') === String(sessionId) && !toBool_(rows[i].revoked, false)) {
      sheet.getRange(i + 2, 8, 1, 3).setValues([[true, now, escapeForSheetCell_(reason || 'revoked')]]);
      return;
    }
  }
}

function revokeAllUserSessions_(ss, username, reason) {
  const target = normalizeEmail_(username);
  const sheet = ss.getSheetByName(SHEET_NAMES.SESSIONS);
  if (!sheet || !target) return 0;
  const rows = sheetToObjects_(sheet);
  const now = nowIso_();
  let count = 0;
  for (let i = 0; i < rows.length; i++) {
    if (normalizeEmail_(rows[i].username) === target && !toBool_(rows[i].revoked, false)) {
      sheet.getRange(i + 2, 8, 1, 3).setValues([[true, now, escapeForSheetCell_(reason || 'revoked')]]);
      count += 1;
    }
  }
  return count;
}

/* ============================================================================
 * User Management Handlers (Super Admin Only + Agency Primary Protection)
 * ========================================================================== */

function handleCreateUser_(ss, payload, actorEmail) {
  const username = normalizeEmail_(payload.username);
  if (!isValidEmail_(username)) {
    throw new Error('กรุณาระบุอีเมล (Username) ที่ถูกต้อง');
  }
  if (username === PRIMARY_SUPER_ADMIN_EMAIL) {
    throw createAuthError_('บัญชีหลักของหน่วยงานมีอยู่ในระบบแล้ว', 400);
  }

  const existing = findUserRecord_(ss, username);
  if (existing) {
    throw new Error('มีบัญชีผู้ใช้งาน ' + username + ' อยู่ในระบบแล้ว');
  }

  const requestedRole = String(payload.role || ROLES.ADMIN).trim();
  if (requestedRole === ROLES.SUPER_ADMIN) {
    throw createAuthError_(
      'ระบบกำหนดให้มี Super Admin หลักเพียงบัญชีเดียวคือ ' + PRIMARY_SUPER_ADMIN_EMAIL + ' บัญชีที่สร้างเพิ่มจะได้รับสิทธิ์ Admin เท่านั้น',
      403
    );
  }
  const targetRole = ROLES.ADMIN;

  const displayName = sanitizePlainText_(payload.displayName || username, MAX_LENGTHS.displayName);
  const tempPassword = generateStrongTempPassword_(16);
  const passwordHash = hashPassword_(tempPassword);
  const now = nowIso_();

  const sheet = ss.getSheetByName(SHEET_NAMES.USERS);
  sheet.appendRow([
    escapeForSheetCell_(username),
    escapeForSheetCell_(displayName),
    targetRole,
    USER_STATUS.ACTIVE,
    passwordHash,
    true, // บังคับเปลี่ยนรหัสผ่านเมื่อเข้าสู่ระบบครั้งแรก
    0,
    '',
    now,
    escapeForSheetCell_(actorEmail),
    now,
    escapeForSheetCell_(actorEmail),
    '',
  ]);

  const afterSnapshot = {
    username: username,
    displayName: displayName,
    role: targetRole,
    status: USER_STATUS.ACTIVE,
    mustChangePassword: true,
  };

  appendAudit_(
    ss,
    'สร้างบัญชีผู้ดูแลระบบ',
    'user',
    username,
    username,
    'สร้างบัญชีสิทธิ์ Admin พร้อมรหัสผ่านชั่วคราว',
    actorEmail,
    null,
    afterSnapshot
  );

  return {
    username: username,
    temporaryPassword: tempPassword,
    message: 'สร้างบัญชี Admin (' + username + ') เรียบร้อยแล้ว กรุณาส่งมอบรหัสผ่านชั่วคราวอย่างปลอดภัย',
  };
}

function handleUpdateUserRole_(ss, rawUsername, rawRole, actorEmail) {
  const username = normalizeEmail_(rawUsername);
  if (!isValidEmail_(username)) throw new Error('กรุณาระบุชื่อผู้ใช้งานที่ถูกต้อง');
  if (username === PRIMARY_SUPER_ADMIN_EMAIL) {
    throw createAuthError_('ไม่อนุญาตให้เปลี่ยนแปลงสิทธิ์บัญชี Super Admin หลักของหน่วยงาน', 403);
  }

  const isActorPrimary = normalizeEmail_(actorEmail) === PRIMARY_SUPER_ADMIN_EMAIL;
  if (!isActorPrimary) {
    throw createAuthError_(
      'เฉพาะบัญชี Super Admin หลัก (' + PRIMARY_SUPER_ADMIN_EMAIL + ') เท่านั้นที่สามารถปรับระดับสิทธิ์ได้',
      403
    );
  }

  const requestedRole = String(rawRole || '').trim();
  if (requestedRole === ROLES.SUPER_ADMIN) {
    throw createAuthError_(
      'ระบบกำหนดให้มี Super Admin หลักเพียงบัญชีเดียวคือ ' + PRIMARY_SUPER_ADMIN_EMAIL + ' ไม่สามารถแต่งตั้ง Super Admin เพิ่มได้',
      403
    );
  }

  const nextRole = ROLES.ADMIN;
  const found = findUserRecord_(ss, username);
  if (!found) throw new Error('ไม่พบบัญชีผู้ใช้งาน: ' + username);

  const before = stripSensitiveUserFields_(found.user);
  if (before.role === nextRole) {
    throw new Error('บัญชี ' + username + ' มีระดับสิทธิ์ Admin อยู่แล้ว');
  }

  const now = nowIso_();
  found.sheet.getRange(found.rowNum, 3).setValue(nextRole);
  found.sheet.getRange(found.rowNum, 11, 1, 2).setValues([[now, escapeForSheetCell_(actorEmail)]]);
  revokeAllUserSessions_(ss, username, 'role_changed');

  const after = Object.assign({}, before, { role: nextRole, updatedAt: now, updatedBy: actorEmail });
  appendAudit_(
    ss,
    'เปลี่ยนระดับสิทธิ์ผู้ดูแล',
    'user',
    username,
    username,
    'ปรับสิทธิ์เป็น Admin และยกเลิกเซสชันเดิม',
    actorEmail,
    before,
    after
  );

  return 'ปรับสิทธิ์ของ ' + username + ' เป็น Admin เรียบร้อยแล้ว';
}

function handleSetUserStatus_(ss, rawUsername, nextStatus, actorEmail) {
  const username = normalizeEmail_(rawUsername);
  if (!isValidEmail_(username)) throw new Error('กรุณาระบุชื่อผู้ใช้งานที่ถูกต้อง');
  if (username === PRIMARY_SUPER_ADMIN_EMAIL) {
    throw createAuthError_(
      'ไม่อนุญาตให้ลบ ระงับ หรือเพิกถอนสิทธิ์บัญชีหลักของหน่วยงาน (' + PRIMARY_SUPER_ADMIN_EMAIL + ')',
      403
    );
  }

  const found = findUserRecord_(ss, username);
  if (!found) throw new Error('ไม่พบบัญชีผู้ใช้งาน: ' + username);

  const isActorPrimary = normalizeEmail_(actorEmail) === PRIMARY_SUPER_ADMIN_EMAIL;
  if (found.user.role === ROLES.SUPER_ADMIN && !isActorPrimary) {
    throw createAuthError_(
      'ไม่สามารถระงับหรือเพิกถอนสิทธิ์ Super Admin อื่นได้ (สงวนสิทธิ์เฉพาะบัญชีหลักของหน่วยงาน)',
      403
    );
  }

  if (found.user.status === nextStatus) {
    throw new Error('บัญชี ' + username + ' อยู่ในสถานะ ' + nextStatus + ' อยู่แล้ว');
  }

  const before = stripSensitiveUserFields_(found.user);
  const now = nowIso_();
  found.sheet.getRange(found.rowNum, 4).setValue(nextStatus);
  if (nextStatus === USER_STATUS.ACTIVE) {
    found.sheet.getRange(found.rowNum, 7, 1, 2).setValues([[0, '']]);
  }
  found.sheet.getRange(found.rowNum, 11, 1, 2).setValues([[now, escapeForSheetCell_(actorEmail)]]);

  if (nextStatus !== USER_STATUS.ACTIVE) {
    revokeAllUserSessions_(ss, username, 'status_' + nextStatus.toLowerCase());
  }

  const after = Object.assign({}, before, { status: nextStatus, updatedAt: now, updatedBy: actorEmail });
  const actionLabel =
    nextStatus === USER_STATUS.SUSPENDED
      ? 'ระงับบัญชีผู้ใช้งาน'
      : nextStatus === USER_STATUS.REVOKED
        ? 'เพิกถอนสิทธิ์ผู้ใช้งาน'
        : 'เปิดใช้งานบัญชีผู้ดูแล';

  appendAudit_(
    ss,
    actionLabel,
    'user',
    username,
    username,
    'เปลี่ยนสถานะเป็น ' + nextStatus + (nextStatus !== USER_STATUS.ACTIVE ? ' และยกเลิกเซสชันทันที' : ''),
    actorEmail,
    before,
    after
  );

  return actionLabel + ' (' + username + ') เรียบร้อยแล้ว';
}

function handleResetUserPassword_(ss, rawUsername, actorEmail) {
  const username = normalizeEmail_(rawUsername);
  if (!isValidEmail_(username)) throw new Error('กรุณาระบุชื่อผู้ใช้งานที่ถูกต้อง');
  if (username === PRIMARY_SUPER_ADMIN_EMAIL && normalizeEmail_(actorEmail) !== PRIMARY_SUPER_ADMIN_EMAIL) {
    throw createAuthError_('ไม่อนุญาตให้รีเซ็ตรหัสผ่านบัญชีหลักของหน่วยงาน', 403);
  }

  const found = findUserRecord_(ss, username);
  if (!found) throw new Error('ไม่พบบัญชีผู้ใช้งาน: ' + username);

  const isActorPrimary = normalizeEmail_(actorEmail) === PRIMARY_SUPER_ADMIN_EMAIL;
  if (found.user.role === ROLES.SUPER_ADMIN && !isActorPrimary && username !== normalizeEmail_(actorEmail)) {
    throw createAuthError_('ไม่สามารถรีเซ็ตรหัสผ่านของ Super Admin อื่นได้', 403);
  }

  const tempPassword = generateStrongTempPassword_(16);
  const newHash = hashPassword_(tempPassword);
  const now = nowIso_();

  found.sheet.getRange(found.rowNum, 5, 1, 4).setValues([[newHash, true, 0, '']]);
  found.sheet.getRange(found.rowNum, 11, 1, 2).setValues([[now, escapeForSheetCell_(actorEmail)]]);
  revokeAllUserSessions_(ss, username, 'admin_password_reset');

  appendAudit_(
    ss,
    'รีเซ็ตรหัสผ่านผู้ใช้งาน',
    'user',
    username,
    username,
    'สร้างรหัสผ่านชั่วคราวใหม่ (บังคับเปลี่ยนเมื่อเข้าสู่ระบบ) และยกเลิกเซสชันเดิมทั้งหมด',
    actorEmail,
    { mustChangePassword: found.user.mustChangePassword },
    { mustChangePassword: true }
  );

  return {
    username: username,
    temporaryPassword: tempPassword,
    message: 'รีเซ็ตรหัสผ่านของ ' + username + ' เรียบร้อยแล้ว',
  };
}

function stripSensitiveUserFields_(u) {
  return {
    username: u.username,
    displayName: u.displayName,
    role: u.role,
    status: u.status,
    mustChangePassword: u.mustChangePassword,
    isPrimary: u.isPrimary,
  };
}

/* ============================================================================
 * Pure-JS FIPS 180-4 SHA-256, RFC 2104 HMAC-SHA256 & RFC 2898 PBKDF2-HMAC-SHA256
 * (Fast native V8 execution: 100,000 iterations without Java-bridge overhead)
 * ========================================================================== */

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function utf8Bytes_(str) {
  const out = [];
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c < 0x80) {
      out.push(c);
    } else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const c2 = s.charCodeAt(++i);
      const cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
      out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  return out;
}

const SHA256_IV = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];

function sha256CompressBlock_(state, block, offset, w) {
  for (let i = 0; i < 16; i++) {
    const j = offset + i * 4;
    w[i] = ((block[j] << 24) | (block[j + 1] << 16) | (block[j + 2] << 8) | block[j + 3]) | 0;
  }
  for (let i = 16; i < 64; i++) {
    const x = w[i - 15];
    const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
    const y = w[i - 2];
    const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
  }

  let a = state[0], b = state[1], c = state[2], d = state[3];
  let e = state[4], f = state[5], g = state[6], h = state[7];

  for (let i = 0; i < 64; i++) {
    const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const ch = (e & f) ^ (~e & g);
    const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) | 0;
    const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const maj = (a & b) ^ (a & c) ^ (b & c);
    const temp2 = (S0 + maj) | 0;

    h = g;
    g = f;
    f = e;
    e = (d + temp1) | 0;
    d = c;
    c = b;
    b = a;
    a = (temp1 + temp2) | 0;
  }

  state[0] = (state[0] + a) | 0;
  state[1] = (state[1] + b) | 0;
  state[2] = (state[2] + c) | 0;
  state[3] = (state[3] + d) | 0;
  state[4] = (state[4] + e) | 0;
  state[5] = (state[5] + f) | 0;
  state[6] = (state[6] + g) | 0;
  state[7] = (state[7] + h) | 0;
}

function sha256Bytes_(msgBytes) {
  const len = msgBytes.length;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const paddedLen = ((len + 9 + 63) & ~63);
  const buf = new Uint8Array(paddedLen);
  for (let i = 0; i < len; i++) buf[i] = msgBytes[i];
  buf[len] = 0x80;
  buf[paddedLen - 8] = (bitLenHi >>> 24) & 0xff;
  buf[paddedLen - 7] = (bitLenHi >>> 16) & 0xff;
  buf[paddedLen - 6] = (bitLenHi >>> 8) & 0xff;
  buf[paddedLen - 5] = bitLenHi & 0xff;
  buf[paddedLen - 4] = (bitLenLo >>> 24) & 0xff;
  buf[paddedLen - 3] = (bitLenLo >>> 16) & 0xff;
  buf[paddedLen - 2] = (bitLenLo >>> 8) & 0xff;
  buf[paddedLen - 1] = bitLenLo & 0xff;

  const state = new Int32Array(SHA256_IV);
  const w = new Int32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    sha256CompressBlock_(state, buf, offset, w);
  }

  const out = new Uint8Array(32);
  for (let i = 0; i < 8; i++) {
    out[i * 4] = (state[i] >>> 24) & 0xff;
    out[i * 4 + 1] = (state[i] >>> 16) & 0xff;
    out[i * 4 + 2] = (state[i] >>> 8) & 0xff;
    out[i * 4 + 3] = state[i] & 0xff;
  }
  return out;
}

function sha256Hex_(str) {
  return bytesToHex_(sha256Bytes_(utf8Bytes_(str)));
}

function makeHmacKeyPads_(keyBytes) {
  let k = keyBytes;
  if (k.length > 64) k = sha256Bytes_(k);
  const ipad = new Uint8Array(64);
  const opad = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    const b = i < k.length ? k[i] : 0;
    ipad[i] = b ^ 0x36;
    opad[i] = b ^ 0x5c;
  }
  const w = new Int32Array(64);
  const ipadState = new Int32Array(SHA256_IV);
  sha256CompressBlock_(ipadState, ipad, 0, w);
  const opadState = new Int32Array(SHA256_IV);
  sha256CompressBlock_(opadState, opad, 0, w);
  return { ipad: ipad, opad: opad, ipadState: ipadState, opadState: opadState };
}

function hmacSha256WithPads_(pads, msgBytes) {
  const inner = new Uint8Array(64 + msgBytes.length);
  inner.set(pads.ipad, 0);
  inner.set(msgBytes, 64);
  const innerHash = sha256Bytes_(inner);

  const outer = new Uint8Array(96);
  outer.set(pads.opad, 0);
  outer.set(innerHash, 64);
  return sha256Bytes_(outer);
}

function pbkdf2Sha256_(passwordStr, saltBytes, iterations, keyLen) {
  const pwdBytes = utf8Bytes_(passwordStr);
  const pads = makeHmacKeyPads_(pwdBytes);
  const blockCount = Math.ceil(keyLen / 32);
  const dk = new Uint8Array(blockCount * 32);

  // Reusable scratch buffers for zero-allocation 96-byte HMAC-SHA256 iterations
  const w = new Int32Array(64);
  const st = new Int32Array(8);
  const blk = new Uint8Array(64);
  blk[32] = 0x80;
  // Total message length = 64 (pad) + 32 (digest) = 96 bytes = 768 bits (0x00000300)
  blk[62] = 0x03;
  blk[63] = 0x00;
  const uWords = new Int32Array(8);
  const tWords = new Int32Array(8);

  for (let blockIdx = 1; blockIdx <= blockCount; blockIdx++) {
    const seed = new Uint8Array(saltBytes.length + 4);
    seed.set(saltBytes, 0);
    seed[saltBytes.length] = (blockIdx >>> 24) & 0xff;
    seed[saltBytes.length + 1] = (blockIdx >>> 16) & 0xff;
    seed[saltBytes.length + 2] = (blockIdx >>> 8) & 0xff;
    seed[saltBytes.length + 3] = blockIdx & 0xff;

    const u1 = hmacSha256WithPads_(pads, seed);
    for (let i = 0; i < 8; i++) {
      const word = ((u1[i * 4] << 24) | (u1[i * 4 + 1] << 16) | (u1[i * 4 + 2] << 8) | u1[i * 4 + 3]) | 0;
      uWords[i] = word;
      tWords[i] = word;
    }

    for (let iter = 1; iter < iterations; iter++) {
      // Inner: SHA256(ipad || u)
      for (let i = 0; i < 8; i++) {
        const word = uWords[i];
        blk[i * 4] = (word >>> 24) & 0xff;
        blk[i * 4 + 1] = (word >>> 16) & 0xff;
        blk[i * 4 + 2] = (word >>> 8) & 0xff;
        blk[i * 4 + 3] = word & 0xff;
        st[i] = pads.ipadState[i];
      }
      sha256CompressBlock_(st, blk, 0, w);

      // Outer: SHA256(opad || innerHash)
      for (let i = 0; i < 8; i++) {
        const word = st[i];
        blk[i * 4] = (word >>> 24) & 0xff;
        blk[i * 4 + 1] = (word >>> 16) & 0xff;
        blk[i * 4 + 2] = (word >>> 8) & 0xff;
        blk[i * 4 + 3] = word & 0xff;
        st[i] = pads.opadState[i];
      }
      sha256CompressBlock_(st, blk, 0, w);

      for (let i = 0; i < 8; i++) {
        uWords[i] = st[i];
        tWords[i] ^= st[i];
      }
    }

    const base = (blockIdx - 1) * 32;
    for (let i = 0; i < 8; i++) {
      const word = tWords[i];
      dk[base + i * 4] = (word >>> 24) & 0xff;
      dk[base + i * 4 + 1] = (word >>> 16) & 0xff;
      dk[base + i * 4 + 2] = (word >>> 8) & 0xff;
      dk[base + i * 4 + 3] = word & 0xff;
    }
  }
  return dk.slice(0, keyLen);
}

function bytesToHex_(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const h = (bytes[i] & 0xff).toString(16);
    out += h.length === 1 ? '0' + h : h;
  }
  return out;
}

function hexToBytes_(hex) {
  const clean = String(hex || '').trim();
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function generateRandomBytes_(count) {
  const out = new Uint8Array(count);
  let filled = 0;
  let counter = 0;
  while (filled < count) {
    const entropy =
      Utilities.getUuid() +
      ':' +
      Utilities.getUuid() +
      ':' +
      Date.now() +
      ':' +
      Math.random() +
      ':' +
      (++counter);
    const digest = sha256Bytes_(utf8Bytes_(entropy));
    for (let i = 0; i < digest.length && filled < count; i++) {
      out[filled++] = digest[i];
    }
  }
  return out;
}

function generateRandomHex_(byteCount) {
  return bytesToHex_(generateRandomBytes_(byteCount));
}

function generateStrongTempPassword_(length) {
  const len = Math.max(14, length || 16);
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*?-_';
  const all = upper + lower + digits + symbols;
  const rand = generateRandomBytes_(len + 16);

  const chars = [
    upper[rand[0] % upper.length],
    lower[rand[1] % lower.length],
    digits[rand[2] % digits.length],
    symbols[rand[3] % symbols.length],
  ];
  for (let i = 4; i < len; i++) {
    chars.push(all[rand[i] % all.length]);
  }
  // Fisher-Yates shuffle using remaining entropy bytes
  for (let i = chars.length - 1; i > 0; i--) {
    const j = rand[(i + len) % rand.length] % (i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

function generateActivationCode_() {
  // 20 chars from unambiguous 32-char alphabet = 100 bits of entropy, formatted XXXX-XXXX-XXXX-XXXX-XXXX
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const rand = generateRandomBytes_(20);
  const parts = [];
  for (let g = 0; g < 5; g++) {
    let chunk = '';
    for (let j = 0; j < 4; j++) {
      chunk += alphabet[rand[g * 4 + j] % alphabet.length];
    }
    parts.push(chunk);
  }
  return parts.join('-');
}

function normalizeActivationCode_(raw) {
  return String(raw || '')
    .replace(/[\s-]+/g, '')
    .toUpperCase()
    .trim();
}

function hashPassword_(plainPassword) {
  const salt = generateRandomBytes_(AUTH_SECURITY.SALT_BYTES);
  const dk = pbkdf2Sha256_(
    plainPassword,
    salt,
    AUTH_SECURITY.PBKDF2_ITERATIONS,
    AUTH_SECURITY.KEY_BYTES
  );
  return (
    'pbkdf2_sha256$' +
    AUTH_SECURITY.PBKDF2_ITERATIONS +
    '$' +
    bytesToHex_(salt) +
    '$' +
    bytesToHex_(dk)
  );
}

function verifyPassword_(plainPassword, storedHash) {
  const parts = String(storedHash || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = Number(parts[1]);
  if (!iterations || iterations < 1000 || iterations > 500000) return false;
  const saltBytes = hexToBytes_(parts[2]);
  const expectedHex = parts[3].toLowerCase();
  if (!saltBytes || !/^[0-9a-f]{64}$/.test(expectedHex)) return false;

  const dk = pbkdf2Sha256_(plainPassword, saltBytes, iterations, 32);
  return constantTimeEqual_(bytesToHex_(dk), expectedHex);
}

function constantTimeEqual_(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

function validateNewPasswordStrength_(password) {
  const p = String(password || '');
  if (p.length < AUTH_SECURITY.MIN_PASSWORD_LENGTH || p.length > AUTH_SECURITY.MAX_PASSWORD_LENGTH) {
    throw createAuthError_(
      'รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย ' + AUTH_SECURITY.MIN_PASSWORD_LENGTH + ' ตัวอักษร (ไม่เกิน 128 ตัวอักษร)',
      400
    );
  }
  if (!/[A-Z]/.test(p) || !/[a-z]/.test(p) || !/[0-9]/.test(p) || !/[^A-Za-z0-9\s]/.test(p)) {
    throw createAuthError_(
      'รหัสผ่านใหม่ต้องประกอบด้วยตัวอักษรพิมพ์ใหญ่ (A-Z), พิมพ์เล็ก (a-z), ตัวเลข (0-9) และอักขระพิเศษ (เช่น !@#$%^&*) อย่างน้อยอย่างละ 1 ตัว',
      400
    );
  }
}

/* ============================================================================
 * Security & Validation Helpers
 * ========================================================================== */

function checkRateLimit_(clientToken, isLoginAction) {
  const cache = CacheService.getScriptCache();
  const minuteBucket = Math.floor(Date.now() / 60000);
  const clientKey = 'rl_c_' + clientToken + '_' + minuteBucket;
  const globalKey = 'rl_g_' + minuteBucket;

  const clientCount = Number(cache.get(clientKey) || '0');
  const globalCount = Number(cache.get(globalKey) || '0');
  const maxForClient = isLoginAction
    ? AUTH_SECURITY.MAX_LOGIN_ATTEMPTS_PER_CLIENT_PER_MIN
    : RATE_LIMIT.MAX_PER_CLIENT_PER_MIN;

  if (clientCount >= maxForClient || globalCount >= RATE_LIMIT.MAX_GLOBAL_PER_MIN) {
    return false;
  }

  cache.put(clientKey, String(clientCount + 1), RATE_LIMIT.WINDOW_SECONDS + 15);
  cache.put(globalKey, String(globalCount + 1), RATE_LIMIT.WINDOW_SECONDS + 15);
  return true;
}

function normalizeEmail_(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .slice(0, MAX_LENGTHS.email);
}

function isValidEmail_(email) {
  return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(String(email || ''));
}

function sanitizePlainText_(value, maxLen) {
  const clean = String(value || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.slice(0, maxLen || 200);
}

function escapeForSheetCell_(value) {
  const str = String(value === null || value === undefined ? '' : value);
  if (/^[=+\-@\t\r]/.test(str)) {
    return "'" + str;
  }
  return str;
}

function unescapeFromSheetCell_(value) {
  const str = String(value === null || value === undefined ? '' : value);
  if (str.length >= 2 && str.charAt(0) === "'" && /^[=+\-@\t\r]/.test(str.charAt(1))) {
    return str.slice(1);
  }
  return str;
}

function sanitizeId_(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 64);
}

function validateAndNormalizeUrl_(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url || url.length > MAX_LENGTHS.url) {
    throw new Error('กรุณาระบุ URL ที่ถูกต้อง (ความยาวไม่เกิน 500 ตัวอักษร)');
  }
  if (/[\s<>'"`\\]/.test(url)) {
    throw new Error('URL มีอักขระที่ไม่ได้รับอนุญาต');
  }
  const match = url.match(/^(https?):\/\/([^\/?#]+)([^\s]*)$/i);
  if (!match) {
    throw new Error('อนุญาตเฉพาะ URL ที่ขึ้นต้นด้วย https:// หรือ http:// เท่านั้น');
  }
  const hostPort = match[2].toLowerCase();
  if (hostPort.indexOf('@') !== -1) {
    throw new Error('ไม่อนุญาตให้ระบุข้อมูลยืนยันตัวตนใน URL');
  }
  const host = hostPort.replace(/:\d+$/, '');
  const blockedHosts = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[::1\]|172\.(1[6-9]|2\d|3[01])\.)/i;
  if (blockedHosts.test(host) || host.indexOf('.') === -1) {
    throw new Error('ไม่อนุญาตให้บันทึก URL ภายในหรือโดเมนที่ไม่สมบูรณ์');
  }
  return url;
}

function canonicalUrlKey_(url) {
  return String(url || '')
    .trim()
    .toLowerCase()
    .replace(/\/+$/, '');
}

function sanitizeStringArray_(arr, maxItems) {
  if (!Array.isArray(arr)) return [];
  const seen = {};
  const out = [];
  for (let i = 0; i < arr.length && out.length < (maxItems || 20); i++) {
    const id = sanitizeId_(arr[i]);
    if (id && !seen[id]) {
      seen[id] = true;
      out.push(id);
    }
  }
  return out;
}

function nowIso_() {
  return new Date().toISOString();
}

function generateId_(prefix) {
  return prefix + '-' + Utilities.getUuid().slice(0, 8);
}

/* ============================================================================
 * CRUD Handlers (All Audited with Before / After Snapshots)
 * ========================================================================== */

function handleBootstrapSeed_(ss, payload, actorEmail) {
  const linksSheet = ss.getSheetByName(SHEET_NAMES.LINKS);
  const topicsSheet = ss.getSheetByName(SHEET_NAMES.TOPICS);
  const orgsSheet = ss.getSheetByName(SHEET_NAMES.ORGS);

  // ป้องกันการเขียนทับหรือรีเซ็ตหากมีข้อมูลในฐานข้อมูลแล้ว
  if (linksSheet.getLastRow() > 1 || topicsSheet.getLastRow() > 1 || orgsSheet.getLastRow() > 1) {
    return 'ฐานข้อมูลมีข้อมูลอยู่แล้ว (ไม่เขียนทับข้อมูลเดิม)';
  }

  const now = nowIso_();
  const topics = Array.isArray(payload.topics) ? payload.topics : [];
  const orgs = Array.isArray(payload.orgs) ? payload.orgs : [];
  const links = Array.isArray(payload.links) ? payload.links : [];

  if (topics.length > 0) {
    const topicRows = topics.map(function (t, idx) {
      return [
        sanitizeId_(t.id) || generateId_('topic'),
        escapeForSheetCell_(sanitizePlainText_(t.title, MAX_LENGTHS.title)),
        escapeForSheetCell_(sanitizePlainText_(t.subtitle, MAX_LENGTHS.subtitle)),
        sanitizeId_(t.icon || 'topic-hospital'),
        escapeForSheetCell_(sanitizePlainText_(t.keywords || '', 260)),
        idx + 1,
        false,
        now,
        '',
      ];
    });
    topicsSheet.getRange(2, 1, topicRows.length, topicRows[0].length).setValues(topicRows);
  }

  if (orgs.length > 0) {
    const orgRows = orgs.map(function (o, idx) {
      return [
        sanitizeId_(o.id) || generateId_('org'),
        escapeForSheetCell_(sanitizePlainText_(o.title, MAX_LENGTHS.title)),
        escapeForSheetCell_(sanitizePlainText_(o.subtitle, MAX_LENGTHS.subtitle)),
        sanitizeId_(o.icon || 'org-external'),
        escapeForSheetCell_(sanitizePlainText_(o.keywords || '', 260)),
        idx + 1,
        false,
        now,
        '',
      ];
    });
    orgsSheet.getRange(2, 1, orgRows.length, orgRows[0].length).setValues(orgRows);
  }

  if (links.length > 0) {
    const linkRows = links.map(function (l, idx) {
      return [
        sanitizeId_(l.id) || generateId_('lnk'),
        escapeForSheetCell_(sanitizePlainText_(l.name, MAX_LENGTHS.name)),
        escapeForSheetCell_(validateAndNormalizeUrl_(l.url)),
        escapeForSheetCell_(sanitizePlainText_(l.description || '', MAX_LENGTHS.description)),
        JSON.stringify(sanitizeStringArray_(l.topics, 15)),
        JSON.stringify(sanitizeStringArray_(l.orgs, 15)),
        escapeForSheetCell_(sanitizePlainText_(l.ownerOrg || '', MAX_LENGTHS.ownerOrg)),
        escapeForSheetCell_(sanitizePlainText_(l.orgLevel || '', MAX_LENGTHS.orgLevel)),
        l.visible !== false,
        Number(l.sortOrder) || idx + 1,
        false,
        now,
        now,
        '',
      ];
    });
    linksSheet.getRange(2, 1, linkRows.length, linkRows[0].length).setValues(linkRows);
  }

  appendAudit_(
    ss,
    'ตั้งค่าฐานข้อมูลตั้งต้น',
    'system',
    'seed',
    'นำเข้าข้อมูลตั้งต้น',
    'นำเข้าข้อมูล ' + links.length + ' ระบบ',
    actorEmail,
    null,
    { topicsCount: topics.length, orgsCount: orgs.length, linksCount: links.length }
  );
  return 'นำเข้าข้อมูลตั้งต้นลง Google Sheets เรียบร้อยแล้ว';
}

function handleCreateLink_(ss, item, actorEmail) {
  const name = sanitizePlainText_(item.name, MAX_LENGTHS.name);
  if (!name) throw new Error('กรุณาระบุชื่อระบบ');

  const url = validateAndNormalizeUrl_(item.url);
  const urlKey = canonicalUrlKey_(url);

  const sheet = ss.getSheetByName(SHEET_NAMES.LINKS);
  const existing = sheetToObjects_(sheet);

  for (let i = 0; i < existing.length; i++) {
    if (!toBool_(existing[i].is_deleted, false) && canonicalUrlKey_(existing[i].url) === urlKey) {
      throw new Error('URL นี้มีอยู่ในระบบแล้ว (' + existing[i].name + ')');
    }
  }

  const topics = sanitizeStringArray_(item.topics, 15);
  const orgs = sanitizeStringArray_(item.orgs, 15);
  if (topics.length === 0) throw new Error('กรุณาเลือกหมวดภารกิจอย่างน้อย 1 หมวด');
  if (orgs.length === 0) throw new Error('กรุณาเลือกหน่วยงานอย่างน้อย 1 หน่วยงาน');

  const description = sanitizePlainText_(item.description || '', MAX_LENGTHS.description);
  const ownerOrg = sanitizePlainText_(item.ownerOrg || '', MAX_LENGTHS.ownerOrg);
  if (!ownerOrg) throw new Error('กรุณาระบุหน่วยงานเจ้าของระบบ');
  const orgLevel = sanitizePlainText_(item.orgLevel || 'สำนัก/กอง/ศูนย์', MAX_LENGTHS.orgLevel);
  const visible = item.visible !== false;
  const sortOrder = Math.max(1, Math.floor(Number(item.sortOrder) || existing.length + 1));

  const id = generateId_('lnk');
  const now = nowIso_();

  sheet.appendRow([
    id,
    escapeForSheetCell_(name),
    escapeForSheetCell_(url),
    escapeForSheetCell_(description),
    JSON.stringify(topics),
    JSON.stringify(orgs),
    escapeForSheetCell_(ownerOrg),
    escapeForSheetCell_(orgLevel),
    visible,
    sortOrder,
    false,
    now,
    now,
    '',
  ]);

  const after = {
    id: id,
    name: name,
    url: url,
    description: description,
    topics: topics,
    orgs: orgs,
    ownerOrg: ownerOrg,
    orgLevel: orgLevel,
    visible: visible,
    sortOrder: sortOrder,
    isDeleted: false,
  };

  appendAudit_(ss, 'เพิ่มลิงก์', 'link', id, name, 'เพิ่มระบบใหม่ (' + ownerOrg + ')', actorEmail, null, after);
  return 'เพิ่มลิงก์เรียบร้อยแล้ว';
}

function handleUpdateLink_(ss, item, actorEmail) {
  const id = sanitizeId_(item.id);
  if (!id) throw new Error('ไม่พบรหัสรายการที่ต้องการแก้ไข');

  const name = sanitizePlainText_(item.name, MAX_LENGTHS.name);
  if (!name) throw new Error('กรุณาระบุชื่อระบบ');

  const url = validateAndNormalizeUrl_(item.url);
  const urlKey = canonicalUrlKey_(url);

  const sheet = ss.getSheetByName(SHEET_NAMES.LINKS);
  const rows = sheetToObjects_(sheet);
  let targetRowIdx = -1;

  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i].id) === id) {
      targetRowIdx = i;
    } else if (!toBool_(rows[i].is_deleted, false) && canonicalUrlKey_(rows[i].url) === urlKey) {
      throw new Error('URL นี้ซ้ำกับรายการอื่น (' + rows[i].name + ')');
    }
  }

  if (targetRowIdx === -1) throw new Error('ไม่พบรายการลิงก์ในฐานข้อมูล');

  const topics = sanitizeStringArray_(item.topics, 15);
  const orgs = sanitizeStringArray_(item.orgs, 15);
  if (topics.length === 0) throw new Error('กรุณาเลือกหมวดภารกิจอย่างน้อย 1 หมวด');
  if (orgs.length === 0) throw new Error('กรุณาเลือกหน่วยงานอย่างน้อย 1 หน่วยงาน');

  const description = sanitizePlainText_(item.description || '', MAX_LENGTHS.description);
  const ownerOrg = sanitizePlainText_(item.ownerOrg || '', MAX_LENGTHS.ownerOrg);
  if (!ownerOrg) throw new Error('กรุณาระบุหน่วยงานเจ้าของระบบ');
  const orgLevel = sanitizePlainText_(item.orgLevel || 'สำนัก/กอง/ศูนย์', MAX_LENGTHS.orgLevel);
  const visible = item.visible !== false;
  const sortOrder = Math.max(1, Math.floor(Number(item.sortOrder) || Number(rows[targetRowIdx].sort_order) || 1));

  const before = serializeLinkRow_(rows[targetRowIdx], targetRowIdx);
  const rowNum = targetRowIdx + 2;
  const now = nowIso_();

  sheet
    .getRange(rowNum, 2, 1, 9)
    .setValues([
      [
        escapeForSheetCell_(name),
        escapeForSheetCell_(url),
        escapeForSheetCell_(description),
        JSON.stringify(topics),
        JSON.stringify(orgs),
        escapeForSheetCell_(ownerOrg),
        escapeForSheetCell_(orgLevel),
        visible,
        sortOrder,
      ],
    ]);
  sheet.getRange(rowNum, 13).setValue(now);

  const after = {
    id: id,
    name: name,
    url: url,
    description: description,
    topics: topics,
    orgs: orgs,
    ownerOrg: ownerOrg,
    orgLevel: orgLevel,
    visible: visible,
    sortOrder: sortOrder,
    isDeleted: before.isDeleted,
  };

  appendAudit_(ss, 'แก้ไขลิงก์', 'link', id, name, 'ปรับปรุงข้อมูลระบบงาน', actorEmail, before, after);
  return 'บันทึกการแก้ไขเรียบร้อยแล้ว';
}

function handleToggleLinkVisibility_(ss, rawId, visible, actorEmail) {
  const id = sanitizeId_(rawId);
  const sheet = ss.getSheetByName(SHEET_NAMES.LINKS);
  const rows = sheetToObjects_(sheet);
  const idx = rows.findIndex(function (r) {
    return String(r.id) === id;
  });
  if (idx === -1) throw new Error('ไม่พบรายการลิงก์');

  const before = serializeLinkRow_(rows[idx], idx);
  const nextVisible = Boolean(visible);
  const rowNum = idx + 2;
  sheet.getRange(rowNum, 9).setValue(nextVisible);
  sheet.getRange(rowNum, 13).setValue(nowIso_());

  const after = Object.assign({}, before, { visible: nextVisible });

  appendAudit_(
    ss,
    nextVisible ? 'เปิดการแสดงลิงก์' : 'ปิดการแสดงลิงก์',
    'link',
    id,
    before.name,
    nextVisible ? 'เปลี่ยนสถานะเป็นแสดงผล' : 'เปลี่ยนสถานะเป็นซ่อนชั่วคราว',
    actorEmail,
    before,
    after
  );
  return nextVisible ? 'เปิดการแสดงผลลิงก์แล้ว' : 'ซ่อนการแสดงผลลิงก์ชั่วคราวแล้ว';
}

function handleCreateGroup_(ss, sheetName, entityType, item, actorEmail) {
  const title = sanitizePlainText_(item.title, MAX_LENGTHS.title);
  if (!title) throw new Error('กรุณาระบุชื่อหมวดหมู่หรือหน่วยงาน');
  const subtitle = sanitizePlainText_(item.subtitle || '', MAX_LENGTHS.subtitle);

  const sheet = ss.getSheetByName(sheetName);
  const rows = sheetToObjects_(sheet);
  const dup = rows.find(function (r) {
    return !toBool_(r.is_deleted, false) && String(r.title).trim().toLowerCase() === title.toLowerCase();
  });
  if (dup) throw new Error('มีชื่อรายการนี้อยู่ในระบบแล้ว');

  const id = generateId_(entityType);
  const sortOrder = rows.length + 1;
  const now = nowIso_();
  const defaultIcon = entityType === 'topic' ? 'topic-hospital' : 'org-external';

  sheet.appendRow([
    id,
    escapeForSheetCell_(title),
    escapeForSheetCell_(subtitle),
    sanitizeId_(item.icon || defaultIcon),
    escapeForSheetCell_(title),
    sortOrder,
    false,
    now,
    '',
  ]);

  const after = { id: id, title: title, subtitle: subtitle, sortOrder: sortOrder, isDeleted: false };

  appendAudit_(
    ss,
    entityType === 'topic' ? 'เพิ่มหมวดภารกิจ' : 'เพิ่มหน่วยงาน',
    entityType,
    id,
    title,
    subtitle || 'สร้างรายการใหม่',
    actorEmail,
    null,
    after
  );
  return entityType === 'topic' ? 'เพิ่มหมวดภารกิจเรียบร้อยแล้ว' : 'เพิ่มชื่อหน่วยงานเรียบร้อยแล้ว';
}

function handleUpdateGroup_(ss, sheetName, entityType, item, actorEmail) {
  const id = sanitizeId_(item.id);
  const title = sanitizePlainText_(item.title, MAX_LENGTHS.title);
  if (!id || !title) throw new Error('ข้อมูลไม่ครบถ้วนสำหรับการแก้ไข');
  const subtitle = sanitizePlainText_(item.subtitle || '', MAX_LENGTHS.subtitle);

  const sheet = ss.getSheetByName(sheetName);
  const rows = sheetToObjects_(sheet);
  const idx = rows.findIndex(function (r) {
    return String(r.id) === id;
  });
  if (idx === -1) throw new Error('ไม่พบรายการที่ต้องการแก้ไข');

  const before = serializeGroupRow_(rows[idx], idx, entityType);
  const rowNum = idx + 2;
  sheet.getRange(rowNum, 2, 1, 2).setValues([[escapeForSheetCell_(title), escapeForSheetCell_(subtitle)]]);
  sheet.getRange(rowNum, 8).setValue(nowIso_());

  const after = { id: id, title: title, subtitle: subtitle, sortOrder: before.sortOrder, isDeleted: before.isDeleted };

  appendAudit_(
    ss,
    entityType === 'topic' ? 'แก้ไขหมวดภารกิจ' : 'แก้ไขหน่วยงาน',
    entityType,
    id,
    title,
    'ปรับปรุงชื่อหรือคำอธิบาย',
    actorEmail,
    before,
    after
  );
  return 'บันทึกการแก้ไขเรียบร้อยแล้ว';
}

function handleSoftDeleteEntity_(ss, sheetName, entityType, rawId, actorEmail) {
  const id = sanitizeId_(rawId);
  const sheet = ss.getSheetByName(sheetName);
  const rows = sheetToObjects_(sheet);
  const idx = rows.findIndex(function (r) {
    return String(r.id) === id;
  });
  if (idx === -1) throw new Error('ไม่พบรายการที่ต้องการลบ');

  const isLink = entityType === 'link';
  const before = isLink ? serializeLinkRow_(rows[idx], idx) : serializeGroupRow_(rows[idx], idx, entityType);
  const rowNum = idx + 2;
  const now = nowIso_();

  sheet.getRange(rowNum, isLink ? 11 : 7).setValue(true);
  sheet.getRange(rowNum, isLink ? 13 : 8).setValue(now);
  sheet.getRange(rowNum, isLink ? 14 : 9).setValue(now);

  const label = isLink ? before.name : before.title;
  const after = Object.assign({}, before, { isDeleted: true, deletedAt: now });

  appendAudit_(
    ss,
    'ย้ายลงถังขยะ',
    entityType,
    id,
    label,
    'Soft Delete (สามารถกู้คืนได้)',
    actorEmail,
    before,
    after
  );
  return 'ย้ายรายการลงถังขยะแล้ว (สามารถกู้คืนได้)';
}

function handleRestoreEntity_(ss, sheetName, entityType, rawId, actorEmail) {
  const id = sanitizeId_(rawId);
  const sheet = ss.getSheetByName(sheetName);
  const rows = sheetToObjects_(sheet);
  const idx = rows.findIndex(function (r) {
    return String(r.id) === id;
  });
  if (idx === -1) throw new Error('ไม่พบรายการที่ต้องการกู้คืน');

  const isLink = entityType === 'link';
  if (isLink) {
    const urlKey = canonicalUrlKey_(rows[idx].url);
    const conflict = rows.find(function (r, i) {
      return i !== idx && !toBool_(r.is_deleted, false) && canonicalUrlKey_(r.url) === urlKey;
    });
    if (conflict) {
      throw new Error('ไม่สามารถกู้คืนได้ เนื่องจากมี URL นี้อยู่ในระบบแล้ว (' + conflict.name + ')');
    }
  }

  const before = isLink ? serializeLinkRow_(rows[idx], idx) : serializeGroupRow_(rows[idx], idx, entityType);
  const rowNum = idx + 2;
  const now = nowIso_();

  sheet.getRange(rowNum, isLink ? 11 : 7).setValue(false);
  sheet.getRange(rowNum, isLink ? 13 : 8).setValue(now);
  sheet.getRange(rowNum, isLink ? 14 : 9).setValue('');

  const label = isLink ? before.name : before.title;
  const after = Object.assign({}, before, { isDeleted: false, deletedAt: '' });

  appendAudit_(ss, 'กู้คืนรายการ', entityType, id, label, 'กู้คืนจากถังขยะ', actorEmail, before, after);
  return 'กู้คืนรายการเรียบร้อยแล้ว';
}

function handleReorderEntities_(ss, sheetName, entityType, orderIds, actorEmail) {
  if (!Array.isArray(orderIds) || orderIds.length === 0) {
    throw new Error('ไม่พบข้อมูลลำดับที่ต้องการจัดเรียง');
  }

  const cleanOrder = sanitizeStringArray_(orderIds, 300);
  const rankMap = {};
  cleanOrder.forEach(function (id, index) {
    rankMap[id] = index + 1;
  });

  const sheet = ss.getSheetByName(sheetName);
  const rows = sheetToObjects_(sheet);
  const isLink = entityType === 'link';
  const sortCol = isLink ? 10 : 6;
  const updatedCol = isLink ? 13 : 8;
  const now = nowIso_();

  const beforeOrder = rows
    .filter(function (r) {
      return !toBool_(r.is_deleted, false);
    })
    .sort(function (a, b) {
      return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
    })
    .map(function (r) {
      return String(r.id);
    });

  for (let i = 0; i < rows.length; i++) {
    const id = String(rows[i].id);
    const nextOrder = rankMap[id];
    if (nextOrder) {
      sheet.getRange(i + 2, sortCol).setValue(nextOrder);
      sheet.getRange(i + 2, updatedCol).setValue(now);
    }
  }

  appendAudit_(
    ss,
    'จัดลำดับการแสดงผล',
    entityType,
    'reorder',
    entityType,
    'ปรับลำดับการแสดงผลใหม่',
    actorEmail,
    { order: beforeOrder },
    { order: cleanOrder }
  );
  return 'บันทึกลำดับการแสดงผลเรียบร้อยแล้ว';
}

function appendAudit_(ss, action, entityType, entityId, entityName, detail, actorEmail, beforeObj, afterObj) {
  const sheet = ss.getSheetByName(SHEET_NAMES.AUDIT);
  const beforeJson = beforeObj ? safeJsonStringify_(beforeObj, 1800) : '';
  const afterJson = afterObj ? safeJsonStringify_(afterObj, 1800) : '';

  sheet.appendRow([
    generateId_('log'),
    nowIso_(),
    escapeForSheetCell_(action),
    escapeForSheetCell_(entityType),
    escapeForSheetCell_(entityId),
    escapeForSheetCell_(sanitizePlainText_(entityName, 160)),
    escapeForSheetCell_(sanitizePlainText_(detail, 260)),
    escapeForSheetCell_(sanitizePlainText_(actorEmail, MAX_LENGTHS.actor)),
    escapeForSheetCell_(beforeJson),
    escapeForSheetCell_(afterJson),
  ]);
}

function safeJsonStringify_(obj, maxLen) {
  try {
    const s = JSON.stringify(obj);
    return s.length > maxLen ? s.slice(0, maxLen) + '…' : s;
  } catch (_) {
    return '';
  }
}

/* ============================================================================
 * Read & Serialization Helpers (Role-Scoped — Never Expose Password Hashes)
 * ========================================================================== */

function serializeLinkRow_(r, idx) {
  return {
    id: String(r.id || ''),
    name: unescapeFromSheetCell_(r.name),
    url: unescapeFromSheetCell_(r.url),
    description: unescapeFromSheetCell_(r.description),
    topics: parseJsonArray_(r.topics_json),
    orgs: parseJsonArray_(r.orgs_json),
    ownerOrg: unescapeFromSheetCell_(r.owner_org),
    orgLevel: unescapeFromSheetCell_(r.org_level),
    visible: toBool_(r.visible, true),
    sortOrder: Number(r.sort_order) || idx + 1,
    isDeleted: toBool_(r.is_deleted, false),
    createdAt: String(r.created_at || ''),
    updatedAt: String(r.updated_at || ''),
    deletedAt: String(r.deleted_at || ''),
  };
}

function serializeGroupRow_(r, idx, entityType) {
  return {
    id: String(r.id || ''),
    title: unescapeFromSheetCell_(r.title),
    subtitle: unescapeFromSheetCell_(r.subtitle),
    icon: String(r.icon || (entityType === 'topic' ? 'topic-hospital' : 'org-external')),
    keywords: unescapeFromSheetCell_(r.keywords),
    sortOrder: Number(r.sort_order) || idx + 1,
    isDeleted: toBool_(r.is_deleted, false),
    updatedAt: String(r.updated_at || ''),
    deletedAt: String(r.deleted_at || ''),
  };
}

function serializeUserRow_(r) {
  const username = normalizeEmail_(r.username);
  const isPrimary = username === PRIMARY_SUPER_ADMIN_EMAIL;
  return {
    username: username,
    displayName: unescapeFromSheetCell_(r.display_name) || username,
    role: isPrimary ? ROLES.SUPER_ADMIN : String(r.role || ROLES.ADMIN),
    status: isPrimary ? USER_STATUS.ACTIVE : String(r.status || USER_STATUS.REVOKED),
    mustChangePassword: toBool_(r.must_change_password, false),
    failedLoginCount: Number(r.failed_login_count) || 0,
    lockedUntil: String(r.locked_until || ''),
    createdAt: String(r.created_at || ''),
    createdBy: unescapeFromSheetCell_(r.created_by),
    updatedAt: String(r.updated_at || ''),
    updatedBy: unescapeFromSheetCell_(r.updated_by),
    lastLoginAt: String(r.last_login_at || ''),
    isPrimary: isPrimary,
  };
}

function readPublicData_(ss) {
  return readDataForRole_(ss, ROLES.NONE);
}

function readDataForRole_(ss, role) {
  const linksRaw = sheetToObjects_(ss.getSheetByName(SHEET_NAMES.LINKS));
  const topicsRaw = sheetToObjects_(ss.getSheetByName(SHEET_NAMES.TOPICS));
  const orgsRaw = sheetToObjects_(ss.getSheetByName(SHEET_NAMES.ORGS));

  let links = linksRaw
    .map(function (r, idx) {
      return serializeLinkRow_(r, idx);
    })
    .sort(function (a, b) {
      return a.sortOrder - b.sortOrder;
    });

  let topics = topicsRaw
    .map(function (r, idx) {
      return serializeGroupRow_(r, idx, 'topic');
    })
    .sort(function (a, b) {
      return a.sortOrder - b.sortOrder;
    });

  let orgs = orgsRaw
    .map(function (r, idx) {
      return serializeGroupRow_(r, idx, 'org');
    })
    .sort(function (a, b) {
      return a.sortOrder - b.sortOrder;
    });

  // Public users only receive active, visible records (never hidden, deleted, users, or auditLogs)
  if (role === ROLES.NONE) {
    links = links.filter(function (l) {
      return !l.isDeleted && l.visible;
    });
    topics = topics.filter(function (t) {
      return !t.isDeleted;
    });
    orgs = orgs.filter(function (o) {
      return !o.isDeleted;
    });
  }

  let auditLogs = [];
  let users = [];

  if (role === ROLES.SUPER_ADMIN) {
    const auditRaw = sheetToObjects_(ss.getSheetByName(SHEET_NAMES.AUDIT));
    auditLogs = auditRaw
      .map(function (r) {
        return {
          id: String(r.id || ''),
          timestamp: String(r.timestamp || ''),
          action: unescapeFromSheetCell_(r.action),
          entityType: unescapeFromSheetCell_(r.entity_type),
          entityId: String(r.entity_id || ''),
          entityName: unescapeFromSheetCell_(r.entity_name),
          detail: unescapeFromSheetCell_(r.detail),
          actor: unescapeFromSheetCell_(r.actor),
          beforeData: unescapeFromSheetCell_(r.before_json || ''),
          afterData: unescapeFromSheetCell_(r.after_json || ''),
        };
      })
      .reverse()
      .slice(0, 200);

    const usersRaw = sheetToObjects_(ss.getSheetByName(SHEET_NAMES.USERS));
    users = usersRaw.map(serializeUserRow_);
    users.sort(function (a, b) {
      if (a.isPrimary && !b.isPrimary) return -1;
      if (!a.isPrimary && b.isPrimary) return 1;
      const statusRank = function (s) {
        if (s === USER_STATUS.ACTIVE) return 0;
        if (s === USER_STATUS.SUSPENDED) return 1;
        return 2;
      };
      if (statusRank(a.status) !== statusRank(b.status)) {
        return statusRank(a.status) - statusRank(b.status);
      }
      if (a.role !== b.role) return a.role === ROLES.SUPER_ADMIN ? -1 : 1;
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
  }

  let lastUpdated = '';
  links.forEach(function (l) {
    if (l.updatedAt && l.updatedAt > lastUpdated) lastUpdated = l.updatedAt;
  });

  const payload = {
    links: links,
    topics: topics,
    orgs: orgs,
    lastUpdated: lastUpdated || nowIso_(),
  };

  if (role === ROLES.SUPER_ADMIN) {
    payload.auditLogs = auditLogs;
    payload.users = users;
  }

  return payload;
}

function sheetToObjects_(sheet) {
  if (!sheet || sheet.getLastRow() <= 1) return [];
  const values = sheet.getDataRange().getValues();
  const headers = values[0].map(function (h) {
    return String(h).trim();
  });
  const list = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row.join('').trim() === '') continue;
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = row[c];
    }
    list.push(obj);
  }
  return list;
}

function parseJsonArray_(raw) {
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function toBool_(value, defaultValue) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (v === 'true') return true;
    if (v === 'false') return false;
  }
  return defaultValue;
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
