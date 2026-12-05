/**
 * ============================================================================
 * Digital Health Link Center — Google Apps Script Backend (Google Sheets DB)
 * กลุ่มงานสุขภาพดิจิทัล สำนักงานสาธารณสุขจังหวัดนครนายก
 * ============================================================================
 *
 * วิธีติดตั้ง:
 * 1. สร้าง Google Sheets ใหม่ ตั้งชื่อ "Digital Health Link Center DB"
 * 2. ไปที่เมนู ส่วนขยาย (Extensions) -> Apps Script
 * 3. วางโค้ดทั้งหมดในไฟล์นี้ลงใน Code.gs แล้วกดบันทึก
 * 4. กดเรียกใช้ฟังก์ชัน `setupDatabase` 1 ครั้ง (อนุญาตสิทธิ์เข้าถึง Google Sheets)
 *    เพื่อสร้างชีต Links, Topics, Organizations, AuditLog พร้อมข้อมูลตั้งต้น
 * 5. กด "ทำให้ใช้งานได้" (Deploy) -> "การทำให้ใช้งานได้รายการใหม่" (New deployment)
 *    - ประเภท: เว็บแอป (Web app)
 *    - ดำเนินการในชื่อ: ฉัน (Me)
 *    - ผู้ที่มีสิทธิ์เข้าถึง: ทุกคน (Anyone)
 * 6. คัดลอก Web App URL (ลงท้ายด้วย /exec) ไปใส่ในตัวแปร APPS_SCRIPT_API_URL ใน index.html
 */

const SHEET_NAMES = {
  LINKS: 'Links',
  TOPICS: 'Topics',
  ORGS: 'Organizations',
  AUDIT: 'AuditLog',
};

const RATE_LIMIT = {
  MAX_PER_CLIENT_PER_MIN: 15,
  MAX_GLOBAL_PER_MIN: 80,
  WINDOW_SECONDS: 60,
  MAX_PAYLOAD_BYTES: 12000,
  MAX_SEED_PAYLOAD_BYTES: 80000,
};

const MAX_LENGTHS = {
  name: 150,
  url: 500,
  description: 320,
  ownerOrg: 150,
  orgLevel: 80,
  title: 140,
  subtitle: 220,
  actor: 80,
};

/**
 * เรียกใช้ฟังก์ชันนี้ 1 ครั้งหลังวางโค้ด เพื่อสร้างโครงสร้าง 4 ชีตอัตโนมัติ
 */
function setupDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  ensureSheet_(ss, SHEET_NAMES.LINKS, [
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
  ]);

  ensureSheet_(ss, SHEET_NAMES.TOPICS, [
    'id',
    'title',
    'subtitle',
    'icon',
    'keywords',
    'sort_order',
    'is_deleted',
    'updated_at',
    'deleted_at',
  ]);

  ensureSheet_(ss, SHEET_NAMES.ORGS, [
    'id',
    'title',
    'subtitle',
    'icon',
    'keywords',
    'sort_order',
    'is_deleted',
    'updated_at',
    'deleted_at',
  ]);

  ensureSheet_(ss, SHEET_NAMES.AUDIT, [
    'id',
    'timestamp',
    'action',
    'entity_type',
    'entity_id',
    'entity_name',
    'detail',
    'actor',
  ]);

  Logger.log('Digital Health Link Center database sheets are ready.');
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
  }
  return sheet;
}

/**
 * GET Endpoint — อ่านข้อมูลทั้งหมดจาก Google Sheets
 */
function doGet(e) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    setupIfNeeded_(ss);
    const data = readAllData_(ss);
    return jsonResponse_({ ok: true, data: data });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: 'ไม่สามารถอ่านข้อมูลจากฐานข้อมูลได้: ' + String(err && err.message ? err.message : err),
    });
  }
}

/**
 * POST Endpoint — จัดการ Create / Update / Soft Delete / Restore / Reorder / Seed
 * ใช้ text/plain JSON body เพื่อรองรับ CORS จาก GitHub Pages โดยไม่ติด Preflight
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const rawBody = e && e.postData && e.postData.contents ? String(e.postData.contents) : '';
    if (!rawBody || rawBody.length > RATE_LIMIT.MAX_SEED_PAYLOAD_BYTES) {
      return jsonResponse_({ ok: false, error: 'ขนาดคำขอไม่ถูกต้องหรือใหญ่เกินกำหนด' });
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch (_) {
      return jsonResponse_({ ok: false, error: 'รูปแบบข้อมูล JSON ไม่ถูกต้อง' });
    }

    if (String(payload.action || '') !== 'bootstrap_seed' && rawBody.length > RATE_LIMIT.MAX_PAYLOAD_BYTES) {
      return jsonResponse_({ ok: false, error: 'ขนาดข้อมูลเกินขีดจำกัดที่อนุญาต' });
    }

    // 1. Honeypot anti-spam check
    if (payload.honeypot && String(payload.honeypot).trim() !== '') {
      return jsonResponse_({ ok: false, error: 'คำขอถูกปฏิเสธโดยระบบป้องกันสแปม' });
    }

    // 2. Rate limiting (per client token + global)
    const clientToken = sanitizeId_(payload.clientToken || 'anon');
    if (!checkRateLimit_(clientToken)) {
      return jsonResponse_({
        ok: false,
        error: 'มีการส่งคำขอถี่เกินไป กรุณารอสักครู่แล้วลองใหม่อีกครั้ง',
      });
    }

    // 3. Acquire write lock to prevent concurrent corruption
    const locked = lock.tryLock(10000);
    if (!locked) {
      return jsonResponse_({
        ok: false,
        error: 'ระบบกำลังบันทึกข้อมูลจากผู้ใช้อื่น กรุณาลองใหม่อีกครั้ง',
      });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    setupIfNeeded_(ss);

    const action = String(payload.action || '').trim();
    const actor = sanitizePlainText_(payload.actor || 'เจ้าหน้าที่สาธารณสุข', MAX_LENGTHS.actor) || 'เจ้าหน้าที่สาธารณสุข';

    let message = 'บันทึกข้อมูลเรียบร้อยแล้ว';

    switch (action) {
      case 'bootstrap_seed':
        message = handleBootstrapSeed_(ss, payload, actor);
        break;
      case 'create_link':
        message = handleCreateLink_(ss, payload.item || {}, actor);
        break;
      case 'update_link':
        message = handleUpdateLink_(ss, payload.item || {}, actor);
        break;
      case 'toggle_link_visibility':
        message = handleToggleLinkVisibility_(ss, payload.id, payload.visible, actor);
        break;
      case 'soft_delete_link':
        message = handleSoftDeleteEntity_(ss, SHEET_NAMES.LINKS, 'link', payload.id, actor);
        break;
      case 'restore_link':
        message = handleRestoreEntity_(ss, SHEET_NAMES.LINKS, 'link', payload.id, actor);
        break;
      case 'reorder_links':
        message = handleReorderEntities_(ss, SHEET_NAMES.LINKS, 'link', payload.order || [], actor);
        break;
      case 'create_topic':
        message = handleCreateGroup_(ss, SHEET_NAMES.TOPICS, 'topic', payload.item || {}, actor);
        break;
      case 'update_topic':
        message = handleUpdateGroup_(ss, SHEET_NAMES.TOPICS, 'topic', payload.item || {}, actor);
        break;
      case 'soft_delete_topic':
        message = handleSoftDeleteEntity_(ss, SHEET_NAMES.TOPICS, 'topic', payload.id, actor);
        break;
      case 'restore_topic':
        message = handleRestoreEntity_(ss, SHEET_NAMES.TOPICS, 'topic', payload.id, actor);
        break;
      case 'reorder_topics':
        message = handleReorderEntities_(ss, SHEET_NAMES.TOPICS, 'topic', payload.order || [], actor);
        break;
      case 'create_org':
        message = handleCreateGroup_(ss, SHEET_NAMES.ORGS, 'org', payload.item || {}, actor);
        break;
      case 'update_org':
        message = handleUpdateGroup_(ss, SHEET_NAMES.ORGS, 'org', payload.item || {}, actor);
        break;
      case 'soft_delete_org':
        message = handleSoftDeleteEntity_(ss, SHEET_NAMES.ORGS, 'org', payload.id, actor);
        break;
      case 'restore_org':
        message = handleRestoreEntity_(ss, SHEET_NAMES.ORGS, 'org', payload.id, actor);
        break;
      case 'reorder_orgs':
        message = handleReorderEntities_(ss, SHEET_NAMES.ORGS, 'org', payload.order || [], actor);
        break;
      default:
        return jsonResponse_({ ok: false, error: 'ไม่รองรับคำสั่ง: ' + action });
    }

    const updatedData = readAllData_(ss);
    return jsonResponse_({ ok: true, message: message, data: updatedData });
  } catch (err) {
    return jsonResponse_({
      ok: false,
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

/**
 * ป้องกัน XSS และ Google Sheets Formula Injection (=, +, -, @)
 */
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
  const str = String(value === null || value === undefined ? '' : value);
  return str;
}

function sanitizeId_(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 64);
}

/**
 * ตรวจสอบความปลอดภัย URL — อนุญาตเฉพาะ http/https และบล็อกสคีมอันตราย/IP ภายใน
 */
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
 * CRUD Handlers
 * ========================================================================== */

function setupIfNeeded_(ss) {
  if (
    !ss.getSheetByName(SHEET_NAMES.LINKS) ||
    !ss.getSheetByName(SHEET_NAMES.TOPICS) ||
    !ss.getSheetByName(SHEET_NAMES.ORGS) ||
    !ss.getSheetByName(SHEET_NAMES.AUDIT)
  ) {
    setupDatabase();
  }
}

function handleBootstrapSeed_(ss, payload, actor) {
  const linksSheet = ss.getSheetByName(SHEET_NAMES.LINKS);
  const topicsSheet = ss.getSheetByName(SHEET_NAMES.TOPICS);
  const orgsSheet = ss.getSheetByName(SHEET_NAMES.ORGS);

  // ป้องกันการเขียนทับหากมีข้อมูลในฐานข้อมูลแล้ว
  if (linksSheet.getLastRow() > 1 || topicsSheet.getLastRow() > 1 || orgsSheet.getLastRow() > 1) {
    return 'ฐานข้อมูลมีข้อมูลอยู่แล้ว';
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

  appendAudit_(ss, 'ตั้งค่าฐานข้อมูลตั้งต้น', 'system', 'seed', 'นำเข้าข้อมูลตั้งต้น', 'นำเข้าข้อมูล ' + links.length + ' ระบบ', actor);
  return 'นำเข้าข้อมูลตั้งต้นลง Google Sheets เรียบร้อยแล้ว';
}

function handleCreateLink_(ss, item, actor) {
  const name = sanitizePlainText_(item.name, MAX_LENGTHS.name);
  if (!name) throw new Error('กรุณาระบุชื่อระบบ');

  const url = validateAndNormalizeUrl_(item.url);
  const urlKey = canonicalUrlKey_(url);

  const sheet = ss.getSheetByName(SHEET_NAMES.LINKS);
  const existing = sheetToObjects_(sheet);

  for (let i = 0; i < existing.length; i++) {
    if (!toBool_(existing[i].is_deleted) && canonicalUrlKey_(existing[i].url) === urlKey) {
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

  appendAudit_(ss, 'เพิ่มลิงก์', 'link', id, name, 'เพิ่มระบบใหม่ (' + ownerOrg + ')', actor);
  return 'เพิ่มลิงก์เรียบร้อยแล้ว';
}

function handleUpdateLink_(ss, item, actor) {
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
  let targetRowIndex = -1;

  for (let i = 0; i < rows.length; i++) {
    if (rows[i].id === id) {
      targetRowIndex = i + 2;
    } else if (!toBool_(rows[i].is_deleted) && canonicalUrlKey_(rows[i].url) === urlKey) {
      throw new Error('URL ซ้ำกับรายการที่มีอยู่แล้ว (' + rows[i].name + ')');
    }
  }

  if (targetRowIndex === -1) throw new Error('ไม่พบรายการที่ต้องการแก้ไข');

  const description = sanitizePlainText_(item.description || '', MAX_LENGTHS.description);
  const ownerOrg = sanitizePlainText_(item.ownerOrg || '', MAX_LENGTHS.ownerOrg) || 'หน่วยงานราชการ';
  const orgLevel = sanitizePlainText_(item.orgLevel || '', MAX_LENGTHS.orgLevel) || 'สำนัก/กอง/ศูนย์';
  const visible = item.visible !== false;
  const sortOrder = Number(item.sortOrder) > 0 ? Math.floor(Number(item.sortOrder)) : rows[targetRowIndex - 2].sort_order || 1;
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

  appendAudit_(ss, 'แก้ไขลิงก์', 'link', id, name, 'ปรับปรุงข้อมูลระบบงาน', actor);
  return 'บันทึกการแก้ไขเรียบร้อยแล้ว';
}

function handleToggleLinkVisibility_(ss, rawId, visible, actor) {
  const id = sanitizeId_(rawId);
  const sheet = ss.getSheetByName(SHEET_NAMES.LINKS);
  const rows = sheetToObjects_(sheet);
  const idx = rows.findIndex(function (r) {
    return r.id === id;
  });
  if (idx === -1) throw new Error('ไม่พบรายการลิงก์');

  const nextVisible = Boolean(visible);
  const rowNum = idx + 2;
  sheet.getRange(rowNum, 9).setValue(nextVisible);
  sheet.getRange(rowNum, 13).setValue(nowIso_());

  appendAudit_(
    ss,
    nextVisible ? 'เปิดการแสดงลิงก์' : 'ปิดการแสดงลิงก์',
    'link',
    id,
    rows[idx].name,
    nextVisible ? 'เปลี่ยนสถานะเป็นแสดงผล' : 'เปลี่ยนสถานะเป็นซ่อนชั่วคราว',
    actor
  );
  return nextVisible ? 'เปิดการแสดงลิงก์แล้ว' : 'ปิดการแสดงลิงก์แล้ว';
}

function handleCreateGroup_(ss, sheetName, entityType, item, actor) {
  const title = sanitizePlainText_(item.title, MAX_LENGTHS.title);
  if (!title) throw new Error('กรุณาระบุชื่อหมวดหมู่หรือหน่วยงาน');

  const subtitle = sanitizePlainText_(item.subtitle || '', MAX_LENGTHS.subtitle);
  const sheet = ss.getSheetByName(sheetName);
  const rows = sheetToObjects_(sheet);

  for (let i = 0; i < rows.length; i++) {
    if (!toBool_(rows[i].is_deleted) && String(rows[i].title).trim().toLowerCase() === title.toLowerCase()) {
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

  appendAudit_(
    ss,
    entityType === 'topic' ? 'เพิ่มหมวดภารกิจ' : 'เพิ่มหน่วยงาน',
    entityType,
    id,
    title,
    subtitle || 'สร้างรายการใหม่',
    actor
  );
  return entityType === 'topic' ? 'เพิ่มหมวดภารกิจเรียบร้อยแล้ว' : 'เพิ่มหน่วยงานเรียบร้อยแล้ว';
}

function handleUpdateGroup_(ss, sheetName, entityType, item, actor) {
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

  const rowNum = idx + 2;
  sheet.getRange(rowNum, 2, 1, 2).setValues([[escapeForSheetCell_(title), escapeForSheetCell_(subtitle)]]);
  sheet.getRange(rowNum, 8).setValue(nowIso_());

  appendAudit_(
    ss,
    entityType === 'topic' ? 'แก้ไขหมวดภารกิจ' : 'แก้ไขหน่วยงาน',
    entityType,
    id,
    title,
    'ปรับปรุงชื่อหรือคำอธิบาย',
    actor
  );
  return 'บันทึกการแก้ไขเรียบร้อยแล้ว';
}

function handleSoftDeleteEntity_(ss, sheetName, entityType, rawId, actor) {
  const id = sanitizeId_(rawId);
  const sheet = ss.getSheetByName(sheetName);
  const rows = sheetToObjects_(sheet);
  const idx = rows.findIndex(function (r) {
    return r.id === id;
  });
  if (idx === -1) throw new Error('ไม่พบรายการที่ต้องการลบ');

  const rowNum = idx + 2;
  const now = nowIso_();
  const isLink = entityType === 'link';

  sheet.getRange(rowNum, isLink ? 11 : 7).setValue(true);
  sheet.getRange(rowNum, isLink ? 13 : 8).setValue(now);
  sheet.getRange(rowNum, isLink ? 14 : 9).setValue(now);

  const label = isLink ? rows[idx].name : rows[idx].title;
  appendAudit_(ss, 'ย้ายลงถังขยะ', entityType, id, label, 'Soft Delete (สามารถกู้คืนได้)', actor);
  return 'ย้ายรายการลงถังขยะเรียบร้อยแล้ว';
}

function handleRestoreEntity_(ss, sheetName, entityType, rawId, actor) {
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
      if (i !== idx && !toBool_(rows[i].is_deleted) && canonicalUrlKey_(rows[i].url) === restoreKey) {
        throw new Error('ไม่สามารถกู้คืนได้ เนื่องจากมี URL นี้อยู่ในรายการปัจจุบันแล้ว');
      }
    }
  }

  const rowNum = idx + 2;
  const now = nowIso_();
  sheet.getRange(rowNum, isLink ? 11 : 7).setValue(false);
  sheet.getRange(rowNum, isLink ? 13 : 8).setValue(now);
  sheet.getRange(rowNum, isLink ? 14 : 9).setValue('');

  const label = isLink ? rows[idx].name : rows[idx].title;
  appendAudit_(ss, 'กู้คืนรายการ', entityType, id, label, 'กู้คืนจากถังขยะ', actor);
  return 'กู้คืนรายการเรียบร้อยแล้ว';
}

function handleReorderEntities_(ss, sheetName, entityType, orderIds, actor) {
  if (!Array.isArray(orderIds) || orderIds.length === 0) {
    throw new Error('ไม่พบข้อมูลลำดับที่ต้องการจัดเรียง');
  }
  const sheet = ss.getSheetByName(sheetName);
  const rows = sheetToObjects_(sheet);
  const orderMap = {};
  for (let i = 0; i < orderIds.length; i++) {
    const cleanId = sanitizeId_(orderIds[i]);
    if (cleanId) orderMap[cleanId] = i + 1;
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

  appendAudit_(ss, 'จัดลำดับการแสดงผล', entityType, 'reorder', entityType, 'ปรับลำดับการแสดงผลใหม่', actor);
  return 'บันทึกลำดับการแสดงผลเรียบร้อยแล้ว';
}

function appendAudit_(ss, action, entityType, entityId, entityName, detail, actor) {
  const sheet = ss.getSheetByName(SHEET_NAMES.AUDIT);
  sheet.appendRow([
    generateId_('log'),
    nowIso_(),
    escapeForSheetCell_(action),
    escapeForSheetCell_(entityType),
    escapeForSheetCell_(entityId),
    escapeForSheetCell_(sanitizePlainText_(entityName, 160)),
    escapeForSheetCell_(sanitizePlainText_(detail, 260)),
    escapeForSheetCell_(actor),
  ]);
}

/* ============================================================================
 * Read & Serialization Helpers
 * ========================================================================== */

function readAllData_(ss) {
  const linksRaw = sheetToObjects_(ss.getSheetByName(SHEET_NAMES.LINKS));
  const topicsRaw = sheetToObjects_(ss.getSheetByName(SHEET_NAMES.TOPICS));
  const orgsRaw = sheetToObjects_(ss.getSheetByName(SHEET_NAMES.ORGS));
  const auditRaw = sheetToObjects_(ss.getSheetByName(SHEET_NAMES.AUDIT));

  const links = linksRaw
    .map(function (r, idx) {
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
    })
    .sort(function (a, b) {
      return a.sortOrder - b.sortOrder;
    });

  const topics = topicsRaw
    .map(function (r, idx) {
      return {
        id: String(r.id || ''),
        title: unescapeFromSheetCell_(r.title),
        subtitle: unescapeFromSheetCell_(r.subtitle),
        icon: String(r.icon || 'topic-hospital'),
        keywords: unescapeFromSheetCell_(r.keywords),
        sortOrder: Number(r.sort_order) || idx + 1,
        isDeleted: toBool_(r.is_deleted, false),
        updatedAt: String(r.updated_at || ''),
        deletedAt: String(r.deleted_at || ''),
      };
    })
    .sort(function (a, b) {
      return a.sortOrder - b.sortOrder;
    });

  const orgs = orgsRaw
    .map(function (r, idx) {
      return {
        id: String(r.id || ''),
        title: unescapeFromSheetCell_(r.title),
        subtitle: unescapeFromSheetCell_(r.subtitle),
        icon: String(r.icon || 'org-external'),
        keywords: unescapeFromSheetCell_(r.keywords),
        sortOrder: Number(r.sort_order) || idx + 1,
        isDeleted: toBool_(r.is_deleted, false),
        updatedAt: String(r.updated_at || ''),
        deletedAt: String(r.deleted_at || ''),
      };
    })
    .sort(function (a, b) {
      return a.sortOrder - b.sortOrder;
    });

  const auditLogs = auditRaw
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
      };
    })
    .reverse()
    .slice(0, 150);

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
      }),
      auditLogs.map(function (x) {
        return x.timestamp;
      })
    )
    .filter(Boolean)
    .sort();
  if (allDates.length > 0) {
    lastUpdated = allDates[allDates.length - 1];
  }

  return {
    links: links,
    topics: topics,
    orgs: orgs,
    auditLogs: auditLogs,
    lastUpdated: lastUpdated,
  };
}

function sheetToObjects_(sheet) {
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
