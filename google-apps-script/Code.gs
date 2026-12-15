/**
 * ============================================================================
 * Digital Health Link Center — Google Apps Script Backend (Google Sheets DB)
 * พร้อมระบบ Google ID Token Authentication, RBAC และ Audit Log (Before/After)
 * กลุ่มงานสุขภาพดิจิทัล สำนักงานสาธารณสุขจังหวัดนครนายก
 * ============================================================================
 *
 * วิธีติดตั้งและอัปเกรด (ไม่รีเซ็ตฐานข้อมูลเดิม):
 * 1. เปิด Google Sheets ฐานข้อมูลเดิม "Digital Health Link Center DB"
 * 2. ไปที่เมนู ส่วนขยาย (Extensions) -> Apps Script
 * 3. วางโค้ดทั้งหมดในไฟล์นี้ลงใน Code.gs แล้วกดบันทึก
 * 4. ไปที่ การตั้งค่าโปรเจกต์ (Project Settings) -> คุณสมบัติของสคริปต์ (Script Properties)
 *    เพิ่ม Property:
 *      - ชื่อ (Property): GOOGLE_CLIENT_ID
 *      - ค่า (Value):    <OAuth 2.0 Web Client ID ของคุณจาก Google Cloud Console>
 *    (ไม่ต้องใช้และห้ามเก็บ Client Secret)
 * 5. เรียกใช้ฟังก์ชัน `setupDatabase` 1 ครั้ง (อนุญาตสิทธิ์ Google Sheets และ UrlFetchApp)
 *    - คงข้อมูลเดิมใน Links, Topics, Organizations, AuditLog ไว้ทั้งหมด
 *    - เพิ่มชีต `Admins` และกำหนด Super Admin เริ่มต้น 2 บัญชี:
 *        1) digitalhealthnayok@gmail.com (บัญชีหลักของหน่วยงาน — ถาวร ห้ามเพิกถอน)
 *        2) tithita.c.2022@gmail.com (ผู้พัฒนาระบบ — สามารถปรับเปลี่ยน/ถอดถอนหลังส่งมอบได้)
 *    - เพิ่มคอลัมน์ before_json และ after_json ใน AuditLog โดยไม่ลบประวัติเดิม
 * 6. กด "ทำให้ใช้งานได้" (Deploy) -> "จัดการการทำให้ใช้งานได้" (Manage deployments)
 *    เลือกเวอร์ชันใหม่ (New version) แล้วกด Deploy
 *    - ดำเนินการในชื่อ (Execute as): ฉัน (Me)
 *    - ผู้ที่มีสิทธิ์เข้าถึง (Who has access): ทุกคน (Anyone)
 */

const PRIMARY_SUPER_ADMIN_EMAIL = 'digitalhealthnayok@gmail.com';
const INITIAL_DEVELOPER_SUPER_ADMIN_EMAIL = 'tithita.c.2022@gmail.com';
const DEV_SUPER_ADMIN_SEEDED_PROP = 'DEV_SUPER_ADMIN_SEEDED';

const SHEET_NAMES = {
  LINKS: 'Links',
  TOPICS: 'Topics',
  ORGS: 'Organizations',
  AUDIT: 'AuditLog',
  ADMINS: 'Admins',
};

const ROLES = {
  SUPER_ADMIN: 'super_admin',
  ADMIN: 'admin',
  NONE: 'none',
};

const ADMIN_STATUS = {
  ACTIVE: 'Active',
  REVOKED: 'Revoked',
};

const RATE_LIMIT = {
  MAX_PER_CLIENT_PER_MIN: 25,
  MAX_GLOBAL_PER_MIN: 120,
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

const ADMINS_HEADERS = [
  'email',
  'role',
  'status',
  'granted_at',
  'granted_by',
  'revoked_at',
  'revoked_by',
  'updated_at',
];

/**
 * เรียกใช้ฟังก์ชันนี้ 1 ครั้งหลังวางโค้ดเพื่อสร้าง/อัปเกรดโครงสร้างชีตโดยไม่ลบข้อมูลเดิม
 */
function setupDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  ensureSheet_(ss, SHEET_NAMES.LINKS, LINKS_HEADERS);
  ensureSheet_(ss, SHEET_NAMES.TOPICS, GROUP_HEADERS);
  ensureSheet_(ss, SHEET_NAMES.ORGS, GROUP_HEADERS);
  ensureSheet_(ss, SHEET_NAMES.AUDIT, AUDIT_HEADERS);
  ensureSheet_(ss, SHEET_NAMES.ADMINS, ADMINS_HEADERS);
  ensureInitialSuperAdmins_(ss);

  Logger.log('Digital Health Link Center database & RBAC sheets are ready (non-destructive).');
}

/**
 * ฟังก์ชันตรวจสอบความพร้อมฝั่ง Backend (รันได้จาก Apps Script Editor โดยไม่แก้ไขข้อมูลเดิม)
 */
function verifyBackendSetup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const clientId = getConfiguredClientId_();
  const clientIdValid = Boolean(clientId && /\.apps\.googleusercontent\.com$/i.test(clientId));
  const primaryRole = resolveUserRole_(ss, PRIMARY_SUPER_ADMIN_EMAIL);
  const devRole = resolveUserRole_(ss, INITIAL_DEVELOPER_SUPER_ADMIN_EMAIL);

  const summary = {
    primaryAgencySuperAdmin: PRIMARY_SUPER_ADMIN_EMAIL,
    primaryAgencyRoleResolved: primaryRole,
    initialDeveloperSuperAdmin: INITIAL_DEVELOPER_SUPER_ADMIN_EMAIL,
    initialDeveloperRoleResolved: devRole,
    googleClientIdConfigured: Boolean(clientId),
    googleClientIdFormatValid: clientIdValid,
    sheets: {
      Links: ss.getSheetByName(SHEET_NAMES.LINKS) ? Math.max(0, ss.getSheetByName(SHEET_NAMES.LINKS).getLastRow() - 1) : -1,
      Topics: ss.getSheetByName(SHEET_NAMES.TOPICS) ? Math.max(0, ss.getSheetByName(SHEET_NAMES.TOPICS).getLastRow() - 1) : -1,
      Organizations: ss.getSheetByName(SHEET_NAMES.ORGS) ? Math.max(0, ss.getSheetByName(SHEET_NAMES.ORGS).getLastRow() - 1) : -1,
      AuditLog: ss.getSheetByName(SHEET_NAMES.AUDIT) ? Math.max(0, ss.getSheetByName(SHEET_NAMES.AUDIT).getLastRow() - 1) : -1,
      Admins: ss.getSheetByName(SHEET_NAMES.ADMINS) ? Math.max(0, ss.getSheetByName(SHEET_NAMES.ADMINS).getLastRow() - 1) : -1,
    },
    tokeninfoReachable: false,
  };

  try {
    const probe = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=probe', {
      method: 'get',
      muteHttpExceptions: true,
    });
    summary.tokeninfoReachable = probe.getResponseCode() === 400 || probe.getResponseCode() === 200;
  } catch (err) {
    summary.tokeninfoError = String(err && err.message ? err.message : err);
  }

  Logger.log(JSON.stringify(summary, null, 2));
  return summary;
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

function ensureInitialSuperAdmins_(ss) {
  const sheet = ss.getSheetByName(SHEET_NAMES.ADMINS);
  if (!sheet) return;
  const rows = sheetToObjects_(sheet);
  const now = nowIso_();

  let hasPrimary = false;
  let hasDev = false;

  for (let i = 0; i < rows.length; i++) {
    const rowEmail = normalizeEmail_(rows[i].email);
    if (rowEmail === PRIMARY_SUPER_ADMIN_EMAIL) {
      hasPrimary = true;
      const rowNum = i + 2;
      if (String(rows[i].role || '') !== ROLES.SUPER_ADMIN || String(rows[i].status || '') !== ADMIN_STATUS.ACTIVE) {
        sheet.getRange(rowNum, 2, 1, 2).setValues([[ROLES.SUPER_ADMIN, ADMIN_STATUS.ACTIVE]]);
        sheet.getRange(rowNum, 6, 1, 3).setValues([['', '', now]]);
      }
    } else if (rowEmail === INITIAL_DEVELOPER_SUPER_ADMIN_EMAIL) {
      hasDev = true;
    }
  }

  if (!hasPrimary) {
    sheet.appendRow([
      PRIMARY_SUPER_ADMIN_EMAIL,
      ROLES.SUPER_ADMIN,
      ADMIN_STATUS.ACTIVE,
      now,
      'system',
      '',
      '',
      now,
    ]);
  }

  // Seed initial developer Super Admin ONCE only; if the agency later revokes or removes
  // the developer row during/after handover, never resurrect it automatically.
  const props = PropertiesService.getScriptProperties();
  const alreadySeededDev = String(props.getProperty(DEV_SUPER_ADMIN_SEEDED_PROP) || '') === 'true';

  if (hasDev) {
    if (!alreadySeededDev && typeof props.setProperty === 'function') {
      props.setProperty(DEV_SUPER_ADMIN_SEEDED_PROP, 'true');
    }
  } else if (!alreadySeededDev) {
    sheet.appendRow([
      INITIAL_DEVELOPER_SUPER_ADMIN_EMAIL,
      ROLES.SUPER_ADMIN,
      ADMIN_STATUS.ACTIVE,
      now,
      'system',
      '',
      '',
      now,
    ]);
    if (typeof props.setProperty === 'function') {
      props.setProperty(DEV_SUPER_ADMIN_SEEDED_PROP, 'true');
    }
  }
}

function setupIfNeeded_(ss) {
  const links = ss.getSheetByName(SHEET_NAMES.LINKS);
  const topics = ss.getSheetByName(SHEET_NAMES.TOPICS);
  const orgs = ss.getSheetByName(SHEET_NAMES.ORGS);
  const audit = ss.getSheetByName(SHEET_NAMES.AUDIT);
  const admins = ss.getSheetByName(SHEET_NAMES.ADMINS);

  if (!links || !topics || !orgs || !audit || !admins || audit.getLastColumn() < AUDIT_HEADERS.length) {
    setupDatabase();
  } else {
    ensureInitialSuperAdmins_(ss);
  }
}

/* ============================================================================
 * HTTP Endpoints
 * ========================================================================== */

/**
 * GET Endpoint — อ่านข้อมูลสาธารณะเท่านั้น (สำหรับ Public User โดยไม่ต้องเข้าสู่ระบบ)
 * ไม่เปิดเผยรายการที่ถูกลบ, ลิงก์ที่ซ่อน, รายชื่อ Admin หรือ AuditLog
 */
function doGet(e) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    setupIfNeeded_(ss);
    const data = readPublicData_(ss);
    return jsonResponse_({ ok: true, data: data });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: 'ไม่สามารถอ่านข้อมูลจากฐานข้อมูลได้: ' + String(err && err.message ? err.message : err),
    });
  }
}

/**
 * POST Endpoint — ทุกคำสั่งต้องยืนยัน Google ID Token และตรวจสอบสิทธิ์ RBAC ที่ Backend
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

    // 2. Rate limiting (per client token + global)
    const clientToken = sanitizeId_(payload.clientToken || 'anon');
    if (!checkRateLimit_(clientToken)) {
      return jsonResponse_({
        ok: false,
        status: 429,
        error: 'มีการส่งคำขอถี่เกินไป กรุณารอสักครู่แล้วลองใหม่อีกครั้ง',
      });
    }

    // 3. Server-side Google ID Token verification (REQUIRED for ALL POST actions)
    const authUser = verifyGoogleIdToken_(payload.idToken);

    // 4. Acquire script lock to prevent concurrent corruption and race conditions on RBAC
    const locked = lock.tryLock(10000);
    if (!locked) {
      return jsonResponse_({
        ok: false,
        status: 503,
        error: 'ระบบกำลังบันทึกข้อมูลจากผู้ใช้อื่น กรุณาลองใหม่อีกครั้ง',
      });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    setupIfNeeded_(ss);

    // 5. Server-side RBAC role resolution directly from backend Admins sheet
    const role = resolveUserRole_(ss, authUser.email);
    const authInfo = {
      authenticated: true,
      email: authUser.email,
      name: authUser.name,
      picture: authUser.picture,
      role: role,
      isPrimaryAgencyAdmin: authUser.email === PRIMARY_SUPER_ADMIN_EMAIL,
    };

    // 5a. Session inspection endpoint (returns verified identity + role-scoped data)
    if (action === 'auth_me') {
      const dataForRole = readDataForRole_(ss, role);
      return jsonResponse_({
        ok: true,
        auth: authInfo,
        data: dataForRole,
        message: role === ROLES.NONE ? 'บัญชีนี้ยังไม่ได้รับสิทธิ์ผู้ดูแลระบบ' : 'ยืนยันตัวตนสำเร็จ',
      });
    }

    // 5b. Reject unauthorized / revoked / non-admin users immediately on all other actions
    if (role === ROLES.NONE) {
      return jsonResponse_({
        ok: false,
        status: 403,
        auth: authInfo,
        error: 'ไม่มีสิทธิ์ดำเนินการ บัญชีของคุณไม่ได้รับอนุมัติหรือถูกเพิกถอนสิทธิ์แล้ว',
      });
    }

    // 5c. Super Admin-only actions enforcement
    const SUPER_ADMIN_ONLY_ACTIONS = {
      bootstrap_seed: true,
      list_admins: true,
      grant_admin: true,
      revoke_admin: true,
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

    // Actor is ALWAYS the verified Google email from ID Token (never client-supplied text)
    const actorEmail = authUser.email;
    let message = 'บันทึกข้อมูลเรียบร้อยแล้ว';

    switch (action) {
      case 'list_admins':
      case 'list_audit_logs':
        message = 'โหลดข้อมูลสำเร็จ';
        break;
      case 'bootstrap_seed':
        message = handleBootstrapSeed_(ss, payload, actorEmail);
        break;
      case 'grant_admin':
        message = handleGrantAdmin_(ss, payload.email, payload.role, actorEmail);
        break;
      case 'revoke_admin':
        message = handleRevokeAdmin_(ss, payload.email, actorEmail);
        break;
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
    return jsonResponse_({ ok: true, message: message, auth: authInfo, data: updatedData });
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
 * Authentication & RBAC Verification (Server-Side Only)
 * ========================================================================== */

function createAuthError_(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode || 401;
  return err;
}

function getConfiguredClientId_() {
  const props = PropertiesService.getScriptProperties();
  return String(props.getProperty('GOOGLE_CLIENT_ID') || '').trim();
}

/**
 * ตรวจสอบ Google ID Token (JWT) กับ Google Tokeninfo Endpoint ที่ฝั่ง Backend ทุกครั้ง
 */
function verifyGoogleIdToken_(rawToken) {
  const idToken = String(rawToken || '').trim();
  if (!idToken || idToken.length > 4096 || idToken.split('.').length !== 3) {
    throw createAuthError_('กรุณาเข้าสู่ระบบด้วยบัญชี Google ก่อนดำเนินการ', 401);
  }

  const expectedClientId = getConfiguredClientId_();
  if (!expectedClientId) {
    throw createAuthError_(
      'ยังไม่ได้ตั้งค่า GOOGLE_CLIENT_ID ใน Script Properties ของ Google Apps Script',
      500
    );
  }

  let resp;
  try {
    resp = UrlFetchApp.fetch(
      'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken),
      {
        method: 'get',
        muteHttpExceptions: true,
      }
    );
  } catch (_) {
    throw createAuthError_('ไม่สามารถติดต่อเซิร์ฟเวอร์ยืนยันตัวตนของ Google ได้', 503);
  }

  if (!resp || resp.getResponseCode() !== 200) {
    throw createAuthError_('Google ID Token ไม่ถูกต้องหรือหมดอายุ กรุณาเข้าสู่ระบบใหม่', 401);
  }

  let info;
  try {
    info = JSON.parse(resp.getContentText() || '{}');
  } catch (_) {
    throw createAuthError_('ไม่สามารถอ่านข้อมูลการยืนยันตัวตนจาก Google ได้', 401);
  }

  const iss = String(info.iss || '');
  if (iss !== 'https://accounts.google.com' && iss !== 'accounts.google.com') {
    throw createAuthError_('ผู้ออก Token ไม่ถูกต้อง', 401);
  }

  if (String(info.aud || '') !== expectedClientId) {
    throw createAuthError_('Google Client ID ไม่ตรงกับระบบนี้', 401);
  }

  const emailVerified = info.email_verified === true || String(info.email_verified).toLowerCase() === 'true';
  if (!emailVerified) {
    throw createAuthError_('บัญชี Google นี้ยังไม่ได้ยืนยันอีเมล', 401);
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!info.exp || Number(info.exp) <= nowSec) {
    throw createAuthError_('เซสชันการเข้าสู่ระบบหมดอายุแล้ว กรุณาเข้าสู่ระบบใหม่', 401);
  }

  const email = normalizeEmail_(info.email);
  if (!isValidEmail_(email)) {
    throw createAuthError_('ไม่พบอีเมลที่ถูกต้องใน Token', 401);
  }

  return {
    email: email,
    name: sanitizePlainText_(info.name || email, 120),
    picture: sanitizePictureUrl_(info.picture),
    sub: String(info.sub || ''),
    exp: Number(info.exp),
  };
}

function resolveUserRole_(ss, email) {
  const normalized = normalizeEmail_(email);
  if (!normalized) return ROLES.NONE;

  // บัญชีหลักของหน่วยงานเป็น Super Admin ถาวร ไม่สามารถถูกลบหรือเพิกถอนสิทธิ์ได้
  if (normalized === PRIMARY_SUPER_ADMIN_EMAIL) {
    return ROLES.SUPER_ADMIN;
  }

  const sheet = ss.getSheetByName(SHEET_NAMES.ADMINS);
  if (!sheet) return ROLES.NONE;
  const rows = sheetToObjects_(sheet);

  for (let i = 0; i < rows.length; i++) {
    if (normalizeEmail_(rows[i].email) === normalized) {
      const status = String(rows[i].status || '').trim();
      const role = String(rows[i].role || '').trim();
      if (status === ADMIN_STATUS.ACTIVE) {
        if (role === ROLES.SUPER_ADMIN) return ROLES.SUPER_ADMIN;
        if (role === ROLES.ADMIN) return ROLES.ADMIN;
      }
      return ROLES.NONE;
    }
  }
  return ROLES.NONE;
}

/* ============================================================================
 * Admin Management Handlers (Super Admin Only + Agency Sovereignty)
 * ========================================================================== */

function handleGrantAdmin_(ss, rawEmail, rawRole, actorEmail) {
  const email = normalizeEmail_(rawEmail);
  if (!isValidEmail_(email)) {
    throw new Error('กรุณาระบุรูปแบบอีเมล Gmail / Google ที่ถูกต้อง');
  }
  if (email === PRIMARY_SUPER_ADMIN_EMAIL) {
    throw createAuthError_('บัญชีนี้เป็น Super Admin หลักของหน่วยงานอยู่แล้ว (ถาวร)', 400);
  }

  const requestedRole = String(rawRole || ROLES.ADMIN).trim();
  const targetRole = requestedRole === ROLES.SUPER_ADMIN ? ROLES.SUPER_ADMIN : ROLES.ADMIN;
  const isActorPrimary = normalizeEmail_(actorEmail) === PRIMARY_SUPER_ADMIN_EMAIL;

  if (targetRole === ROLES.SUPER_ADMIN && !isActorPrimary) {
    throw createAuthError_(
      'เฉพาะบัญชีหลักของหน่วยงาน (' + PRIMARY_SUPER_ADMIN_EMAIL + ') เท่านั้นที่สามารถแต่งตั้ง Super Admin ได้',
      403
    );
  }

  const sheet = ss.getSheetByName(SHEET_NAMES.ADMINS);
  const rows = sheetToObjects_(sheet);
  const now = nowIso_();

  for (let i = 0; i < rows.length; i++) {
    if (normalizeEmail_(rows[i].email) === email) {
      const before = serializeAdminRow_(rows[i]);
      if (before.role === ROLES.SUPER_ADMIN && !isActorPrimary) {
        throw createAuthError_(
          'ไม่สามารถแก้ไขสิทธิ์ของ Super Admin อื่นได้ (สงวนสิทธิ์เฉพาะบัญชีหลักของหน่วยงาน)',
          403
        );
      }
      if (before.status === ADMIN_STATUS.ACTIVE && before.role === targetRole) {
        throw new Error('อีเมล ' + email + ' มีสิทธิ์นี้อยู่แล้ว (Active)');
      }
      const rowNum = i + 2;
      sheet.getRange(rowNum, 2, 1, 7).setValues([
        [targetRole, ADMIN_STATUS.ACTIVE, now, escapeForSheetCell_(actorEmail), '', '', now],
      ]);
      const after = {
        email: email,
        role: targetRole,
        status: ADMIN_STATUS.ACTIVE,
        grantedAt: now,
        grantedBy: actorEmail,
        revokedAt: '',
        revokedBy: '',
        updatedAt: now,
      };
      appendAudit_(
        ss,
        targetRole === ROLES.SUPER_ADMIN ? 'กำหนดสิทธิ์ Super Admin' : 'เพิ่มสิทธิ์ผู้ดูแลระบบ',
        'admin',
        email,
        email,
        targetRole === ROLES.SUPER_ADMIN ? 'ปรับ/คืนสิทธิ์ Super Admin (Active)' : 'คืนสิทธิ์ Admin (Active)',
        actorEmail,
        before,
        after
      );
      return (
        'อนุมัติสิทธิ์ ' +
        (targetRole === ROLES.SUPER_ADMIN ? 'Super Admin' : 'Admin') +
        ' ให้ ' +
        email +
        ' เรียบร้อยแล้ว'
      );
    }
  }

  sheet.appendRow([
    escapeForSheetCell_(email),
    targetRole,
    ADMIN_STATUS.ACTIVE,
    now,
    escapeForSheetCell_(actorEmail),
    '',
    '',
    now,
  ]);

  const afterNew = {
    email: email,
    role: targetRole,
    status: ADMIN_STATUS.ACTIVE,
    grantedAt: now,
    grantedBy: actorEmail,
    revokedAt: '',
    revokedBy: '',
    updatedAt: now,
  };

  appendAudit_(
    ss,
    targetRole === ROLES.SUPER_ADMIN ? 'กำหนดสิทธิ์ Super Admin' : 'เพิ่มสิทธิ์ผู้ดูแลระบบ',
    'admin',
    email,
    email,
    targetRole === ROLES.SUPER_ADMIN ? 'แต่งตั้ง Super Admin ให้บัญชี Google' : 'กำหนดสิทธิ์ Admin ให้บัญชี Google',
    actorEmail,
    null,
    afterNew
  );
  return (
    'เพิ่มสิทธิ์ ' +
    (targetRole === ROLES.SUPER_ADMIN ? 'Super Admin' : 'Admin') +
    ' ให้ ' +
    email +
    ' เรียบร้อยแล้ว'
  );
}

function handleRevokeAdmin_(ss, rawEmail, actorEmail) {
  const email = normalizeEmail_(rawEmail);
  if (!isValidEmail_(email)) {
    throw new Error('กรุณาระบุอีเมลที่ต้องการเพิกถอนสิทธิ์');
  }
  if (email === PRIMARY_SUPER_ADMIN_EMAIL) {
    throw createAuthError_(
      'ไม่อนุญาตให้ลบหรือเพิกถอนสิทธิ์บัญชีหลักของหน่วยงาน (' + PRIMARY_SUPER_ADMIN_EMAIL + ')',
      403
    );
  }

  const isActorPrimary = normalizeEmail_(actorEmail) === PRIMARY_SUPER_ADMIN_EMAIL;
  const sheet = ss.getSheetByName(SHEET_NAMES.ADMINS);
  const rows = sheetToObjects_(sheet);
  const now = nowIso_();

  for (let i = 0; i < rows.length; i++) {
    if (normalizeEmail_(rows[i].email) === email) {
      const before = serializeAdminRow_(rows[i]);
      if (before.role === ROLES.SUPER_ADMIN && !isActorPrimary) {
        throw createAuthError_(
          'ไม่สามารถเพิกถอนสิทธิ์ Super Admin อื่นได้ (สงวนสิทธิ์เฉพาะบัญชีหลักของหน่วยงาน)',
          403
        );
      }
      if (before.status === ADMIN_STATUS.REVOKED) {
        throw new Error('บัญชี ' + email + ' ถูกเพิกถอนสิทธิ์ไปแล้ว');
      }
      const rowNum = i + 2;
      sheet.getRange(rowNum, 3).setValue(ADMIN_STATUS.REVOKED);
      sheet.getRange(rowNum, 6, 1, 3).setValues([[now, escapeForSheetCell_(actorEmail), now]]);

      const after = {
        email: email,
        role: before.role,
        status: ADMIN_STATUS.REVOKED,
        grantedAt: before.grantedAt,
        grantedBy: before.grantedBy,
        revokedAt: now,
        revokedBy: actorEmail,
        updatedAt: now,
      };
      appendAudit_(
        ss,
        'เพิกถอนสิทธิ์ผู้ดูแลระบบ',
        'admin',
        email,
        email,
        'เปลี่ยนสถานะเป็น Revoked มีผลทันที',
        actorEmail,
        before,
        after
      );
      return 'เพิกถอนสิทธิ์ของ ' + email + ' เรียบร้อยแล้ว (มีผลทันที)';
    }
  }

  throw new Error('ไม่พบรายชื่อผู้ดูแลระบบ: ' + email);
}

/* ============================================================================
 * Security & Validation Helpers
 * ========================================================================== */

function checkRateLimit_(clientToken) {
  const cache = CacheService.getScriptCache();
  const minuteBucket = Math.floor(Date.now() / 60000);
  const clientKey = 'rl_c_' + clientToken + '_' + minuteBucket;
  const globalKey = 'rl_g_' + minuteBucket;

  const clientCount = Number(cache.get(clientKey) || '0');
  const globalCount = Number(cache.get(globalKey) || '0');

  if (clientCount >= RATE_LIMIT.MAX_PER_CLIENT_PER_MIN || globalCount >= RATE_LIMIT.MAX_GLOBAL_PER_MIN) {
    return false;
  }

  cache.put(clientKey, String(clientCount + 1), RATE_LIMIT.WINDOW_SECONDS + 5);
  cache.put(globalKey, String(globalCount + 1), RATE_LIMIT.WINDOW_SECONDS + 5);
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

function sanitizePictureUrl_(value) {
  const url = String(value || '').trim();
  if (/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}\//i.test(url) && !/[\s<>'"`\\]/.test(url)) {
    return url.slice(0, 400);
  }
  return '';
}

function sanitizePlainText_(value, maxLen) {
  if (value === null || value === undefined) return '';
  let str = String(value)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .trim();

  if (maxLen && str.length > maxLen) {
    str = str.slice(0, maxLen);
  }
  return str;
}

function escapeForSheetCell_(value) {
  const str = String(value === null || value === undefined ? '' : value);
  if (/^[=+\-@\t\r]/.test(str)) {
    return "'" + str;
  }
  return str;
}

function unescapeFromSheetCell_(value) {
  return String(value === null || value === undefined ? '' : value);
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
  const ownerOrg = sanitizePlainText_(item.ownerOrg || '', MAX_LENGTHS.ownerOrg) || 'หน่วยงานราชการ';
  const orgLevel = sanitizePlainText_(item.orgLevel || '', MAX_LENGTHS.orgLevel) || 'สำนัก/กอง/ศูนย์';
  const visible = item.visible !== false;
  const sortOrder = Number(item.sortOrder) > 0 ? Math.floor(Number(item.sortOrder)) : existing.length + 1;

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

  const topics = sanitizeStringArray_(item.topics, 15);
  const orgs = sanitizeStringArray_(item.orgs, 15);
  if (topics.length === 0) throw new Error('กรุณาเลือกหมวดภารกิจอย่างน้อย 1 หมวด');
  if (orgs.length === 0) throw new Error('กรุณาเลือกหน่วยงานอย่างน้อย 1 หน่วยงาน');

  const sheet = ss.getSheetByName(SHEET_NAMES.LINKS);
  const rows = sheetToObjects_(sheet);
  let targetIdx = -1;

  for (let i = 0; i < rows.length; i++) {
    if (rows[i].id === id) {
      targetIdx = i;
    } else if (!toBool_(rows[i].is_deleted, false) && canonicalUrlKey_(rows[i].url) === urlKey) {
      throw new Error('URL ซ้ำกับรายการที่มีอยู่แล้ว (' + rows[i].name + ')');
    }
  }

  if (targetIdx === -1) throw new Error('ไม่พบรายการที่ต้องการแก้ไข');

  const before = serializeLinkRow_(rows[targetIdx], targetIdx);
  const targetRowIndex = targetIdx + 2;
  const description = sanitizePlainText_(item.description || '', MAX_LENGTHS.description);
  const ownerOrg = sanitizePlainText_(item.ownerOrg || '', MAX_LENGTHS.ownerOrg) || 'หน่วยงานราชการ';
  const orgLevel = sanitizePlainText_(item.orgLevel || '', MAX_LENGTHS.orgLevel) || 'สำนัก/กอง/ศูนย์';
  const visible = item.visible !== false;
  const sortOrder = Number(item.sortOrder) > 0 ? Math.floor(Number(item.sortOrder)) : before.sortOrder || 1;
  const now = nowIso_();

  sheet.getRange(targetRowIndex, 2, 1, 9).setValues([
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
  sheet.getRange(targetRowIndex, 13).setValue(now);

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
    return r.id === id;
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
    { id: before.id, name: before.name, visible: before.visible },
    { id: after.id, name: after.name, visible: after.visible }
  );
  return nextVisible ? 'เปิดการแสดงลิงก์แล้ว' : 'ปิดการแสดงลิงก์แล้ว';
}

function handleCreateGroup_(ss, sheetName, entityType, item, actorEmail) {
  const title = sanitizePlainText_(item.title, MAX_LENGTHS.title);
  if (!title) throw new Error('กรุณาระบุชื่อหมวดหมู่หรือหน่วยงาน');

  const subtitle = sanitizePlainText_(item.subtitle || '', MAX_LENGTHS.subtitle);
  const sheet = ss.getSheetByName(sheetName);
  const rows = sheetToObjects_(sheet);

  for (let i = 0; i < rows.length; i++) {
    if (!toBool_(rows[i].is_deleted, false) && String(rows[i].title).trim().toLowerCase() === title.toLowerCase()) {
      throw new Error('มีชื่อนี้อยู่ในระบบแล้ว');
    }
  }

  const id = generateId_(entityType === 'topic' ? 'topic' : 'org');
  const now = nowIso_();
  const icon = entityType === 'topic' ? 'topic-hospital' : 'org-external';
  const sortOrder = rows.length + 1;

  sheet.appendRow([
    id,
    escapeForSheetCell_(title),
    escapeForSheetCell_(subtitle),
    icon,
    escapeForSheetCell_(title + ' ' + subtitle),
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
  return entityType === 'topic' ? 'เพิ่มหมวดภารกิจเรียบร้อยแล้ว' : 'เพิ่มหน่วยงานเรียบร้อยแล้ว';
}

function handleUpdateGroup_(ss, sheetName, entityType, item, actorEmail) {
  const id = sanitizeId_(item.id);
  const title = sanitizePlainText_(item.title, MAX_LENGTHS.title);
  if (!id || !title) throw new Error('กรุณาระบุข้อมูลให้ครบถ้วน');

  const subtitle = sanitizePlainText_(item.subtitle || '', MAX_LENGTHS.subtitle);
  const sheet = ss.getSheetByName(sheetName);
  const rows = sheetToObjects_(sheet);
  const idx = rows.findIndex(function (r) {
    return r.id === id;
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
    { id: before.id, title: before.title, subtitle: before.subtitle },
    { id: after.id, title: after.title, subtitle: after.subtitle }
  );
  return 'บันทึกการแก้ไขเรียบร้อยแล้ว';
}

function handleSoftDeleteEntity_(ss, sheetName, entityType, rawId, actorEmail) {
  const id = sanitizeId_(rawId);
  const sheet = ss.getSheetByName(sheetName);
  const rows = sheetToObjects_(sheet);
  const idx = rows.findIndex(function (r) {
    return r.id === id;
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
  return 'ย้ายรายการลงถังขยะเรียบร้อยแล้ว';
}

function handleRestoreEntity_(ss, sheetName, entityType, rawId, actorEmail) {
  const id = sanitizeId_(rawId);
  const sheet = ss.getSheetByName(sheetName);
  const rows = sheetToObjects_(sheet);
  const idx = rows.findIndex(function (r) {
    return r.id === id;
  });
  if (idx === -1) throw new Error('ไม่พบรายการในถังขยะ');

  const isLink = entityType === 'link';
  if (isLink) {
    const restoreKey = canonicalUrlKey_(rows[idx].url);
    for (let i = 0; i < rows.length; i++) {
      if (i !== idx && !toBool_(rows[i].is_deleted, false) && canonicalUrlKey_(rows[i].url) === restoreKey) {
        throw new Error('ไม่สามารถกู้คืนได้ เนื่องจากมี URL นี้อยู่ในรายการปัจจุบันแล้ว');
      }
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
  const sheet = ss.getSheetByName(sheetName);
  const rows = sheetToObjects_(sheet);
  const beforeOrder = rows
    .filter(function (r) {
      return !toBool_(r.is_deleted, false);
    })
    .sort(function (a, b) {
      return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
    })
    .map(function (r) {
      return r.id;
    });

  const orderMap = {};
  const cleanOrder = [];
  for (let i = 0; i < orderIds.length; i++) {
    const cleanId = sanitizeId_(orderIds[i]);
    if (cleanId && !orderMap[cleanId]) {
      orderMap[cleanId] = i + 1;
      cleanOrder.push(cleanId);
    }
  }

  const isLink = entityType === 'link';
  const sortCol = isLink ? 10 : 6;
  const updatedCol = isLink ? 13 : 8;
  const now = nowIso_();

  for (let i = 0; i < rows.length; i++) {
    const nextOrder = orderMap[rows[i].id];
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
 * Read & Serialization Helpers (Role-Scoped)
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

function serializeAdminRow_(r) {
  const email = normalizeEmail_(r.email);
  const isPrimary = email === PRIMARY_SUPER_ADMIN_EMAIL;
  return {
    email: email,
    role: isPrimary ? ROLES.SUPER_ADMIN : String(r.role || ROLES.ADMIN),
    status: isPrimary ? ADMIN_STATUS.ACTIVE : String(r.status || ADMIN_STATUS.REVOKED),
    grantedAt: String(r.granted_at || ''),
    grantedBy: unescapeFromSheetCell_(r.granted_by),
    revokedAt: isPrimary ? '' : String(r.revoked_at || ''),
    revokedBy: isPrimary ? '' : unescapeFromSheetCell_(r.revoked_by),
    updatedAt: String(r.updated_at || ''),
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

  // Public users only receive active, visible records (never hidden, deleted, admins, or auditLogs)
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
  let admins = [];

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

    const adminsRaw = sheetToObjects_(ss.getSheetByName(SHEET_NAMES.ADMINS));
    admins = adminsRaw.map(serializeAdminRow_);
    // Ensure primary agency Super Admin appears first, then other Super Admins, then Active Admins, then Revoked
    admins.sort(function (a, b) {
      if (a.isPrimary && !b.isPrimary) return -1;
      if (!a.isPrimary && b.isPrimary) return 1;
      if (a.status !== b.status) return a.status === ADMIN_STATUS.ACTIVE ? -1 : 1;
      if (a.role !== b.role) return a.role === ROLES.SUPER_ADMIN ? -1 : 1;
      return String(b.grantedAt || '').localeCompare(String(a.grantedAt || ''));
    });
  }

  let lastUpdated = '';
  const allDates = links
    .map(function (x) {
      return x.updatedAt;
    })
    .concat(
      topics.map(function (x) {
        return x.updatedAt;
      }),
      orgs.map(function (x) {
        return x.updatedAt;
      })
    )
    .filter(Boolean)
    .sort();
  if (allDates.length > 0) {
    lastUpdated = allDates[allDates.length - 1];
  }

  const out = {
    links: links,
    topics: topics,
    orgs: orgs,
    lastUpdated: lastUpdated,
  };

  if (role === ROLES.SUPER_ADMIN) {
    out.auditLogs = auditLogs;
    out.admins = admins;
  }

  return out;
}

function sheetToObjects_(sheet) {
  if (!sheet) return [];
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow <= 1 || lastCol === 0) return [];
  const values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  const headers = values[0];
  const out = [];
  for (let r = 1; r < values.length; r++) {
    const obj = {};
    let hasValue = false;
    for (let c = 0; c < headers.length; c++) {
      const val = values[r][c];
      if (val !== '' && val !== null && val !== undefined) hasValue = true;
      obj[String(headers[c])] = val;
    }
    if (hasValue) out.push(obj);
  }
  return out;
}

function parseJsonArray_(val) {
  if (Array.isArray(val)) return val;
  try {
    const parsed = JSON.parse(String(val || '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function toBool_(val, defaultVal) {
  if (typeof val === 'boolean') return val;
  if (val === '' || val === null || val === undefined) return Boolean(defaultVal);
  const str = String(val).trim().toLowerCase();
  if (str === 'true' || str === '1' || str === 'yes') return true;
  if (str === 'false' || str === '0' || str === 'no') return false;
  return Boolean(defaultVal);
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
