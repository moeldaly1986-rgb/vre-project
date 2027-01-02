import { initializeApp, getApps, getApp } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  updateProfile,
  signOut as fbSignOut,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  getFirestore,
  doc,
  collection,
  query,
  limit,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  updateDoc,
  onSnapshot,
  serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';

const FIREBASE_CONFIG = {
  projectId: 'rational-tube-hc43l',
  appId: '1:596848571172:web:85a52967797c420ac1f9b1',
  apiKey: 'AIzaSyA6Zq0mi212nXflEYyCJKsGeZf-NQNuV1U',
  authDomain: 'rational-tube-hc43l.firebaseapp.com',
  firestoreDatabaseId: 'ai-studio-vredevelopments-e5922648-9c73-405b-bfe8-078872254bcc',
  storageBucket: 'rational-tube-hc43l.firebasestorage.app',
  messagingSenderId: '596848571172',
};
const BOOTSTRAP_ADMIN_EMAIL = 'mo.eldaly1986@gmail.com';

const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
};

const STATUS_AR_TO_EN = {
  'متاحة': 'Available',
  'محجوزة': 'Reserved',
  'مباعة': 'Sold',
  'موقفة': 'Hold',
  'غير متاحة': 'Unavailable',
};
const STATUS_EN_TO_AR = {
  Available: 'متاحة',
  Reserved: 'محجوزة',
  Sold: 'مباعة',
  Hold: 'موقفة',
  Unavailable: 'غير متاحة',
};

function sanitizeId(raw) {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  let id = cleaned;
  if (!id) {
    // Stable ASCII hash for pure-Arabic names so Firestore ID regex always passes
    let h = 5381;
    const s = String(raw || '');
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h) ^ s.charCodeAt(i);
    id = 'id_' + (h >>> 0).toString(36);
  }
  return id.slice(0, 120);
}

function makeUnitId(projectName, unitCode) {
  const raw = String(projectName || '') + '__' + String(unitCode || '');
  let h = 5381;
  for (let i = 0; i < raw.length; i++) h = ((h << 5) + h) ^ raw.charCodeAt(i);
  const prefix = sanitizeId(unitCode).slice(0, 40) || 'u';
  return (prefix + '_' + (h >>> 0).toString(36)).slice(0, 120);
}

const app = getApps().length ? getApp() : initializeApp(FIREBASE_CONFIG);
const auth = getAuth(app);
// CRITICAL: Explicitly pass firestoreDatabaseId from firebase-applet-config.json
const db = getFirestore(app, FIREBASE_CONFIG.firestoreDatabaseId);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

function handleFirestoreError(error, operationType, path) {
  const user = auth.currentUser;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: user ? user.uid : null,
      email: user ? user.email : null,
      emailVerified: user ? user.emailVerified : null,
      isAnonymous: user ? user.isAnonymous : null,
      tenantId: user ? user.tenantId : null,
      providerInfo: user && Array.isArray(user.providerData)
        ? user.providerData.map((p) => ({ providerId: p.providerId, email: p.email }))
        : [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Startup connection check
(async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (err) {
    if (err && err.message && err.message.includes('the client is offline')) {
      console.warn('Firebase offline or unreachable — running on local data.');
    }
  }
})();

// State
let currentUser = null;
let currentProfile = null;
let requireVisitorLogin = false;
const unitOverridesMap = new Map();
const projectOverridesMap = new Map();
const paymentPlansMap = new Map();
const operatorsMap = new Map();
const combinationsMap = new Map();
const brainRulesMap = new Map();
const brainQaMap = new Map();
const brainSynonymsMap = new Map();

function stableHash(raw) {
  const s = String(raw || '').trim().toLowerCase();
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h) ^ s.charCodeAt(i);
  return (h >>> 0).toString(36);
}

function makePlanId(planObj) {
  const pid = String((planObj && (planObj.__fbId || planObj.Plan_ID)) || '').trim();
  if (pid) return ('plan_' + sanitizeId(pid)).slice(0, 120);
  return ('plan_' + stableHash((planObj && planObj.Project_Name) + '|' + (planObj && planObj.Applicable_Floors_Activity))).slice(0, 120);
}

function makeOperatorId(company, facility) {
  return ('op_' + stableHash(String(company || '') + '||' + String(facility || ''))).slice(0, 120);
}

function makeComboId(comboId, proj, codes) {
  const cid = String(comboId || '').trim();
  if (cid) return ('cmb_' + sanitizeId(cid)).slice(0, 120);
  return ('cmb_' + stableHash(String(proj || '') + '||' + String(codes || ''))).slice(0, 120);
}

function makeBrainId(prefix, rawId) {
  const cleaned = sanitizeId(rawId);
  return (prefix + '_' + cleaned).slice(0, 120);
}

function stripMetaKeys(obj) {
  const clean = {};
  if (!obj || typeof obj !== 'object') return clean;
  Object.keys(obj).forEach((k) => {
    if (!k.startsWith('__fb')) clean[k] = obj[k];
  });
  return clean;
}

function safeJsonParse(str) {
  try { return str ? JSON.parse(str) : null; } catch (_) { return null; }
}

// DOM helpers
const $ = (id) => document.getElementById(id);
const setFbAuthMsg = (okText, errText) => {
  const okEl = $('fb-auth-status');
  const errEl = $('fb-auth-error');
  if (okEl) {
    okEl.style.display = okText ? 'block' : 'none';
    okEl.textContent = okText || '';
  }
  if (errEl) {
    errEl.classList.toggle('visible', Boolean(errText));
    errEl.textContent = errText || '';
  }
};

const roleLabelAr = (role) => {
  if (role === 'admin') return 'مطور (Admin)';
  if (role === 'inventory') return 'موظف وحدات (Inventory)';
  return 'زائر (Viewer)';
};

function updateVisitorGate() {
  const gate = $('vre-visitor-gate');
  if (!gate) return;
  const deactivated = Boolean(currentUser && currentProfile && currentProfile.active === false);
  const localAdminBypass = Boolean(window.__VRE_HTML_ADMIN_TOKEN__ || window.__VRE_DIRECT_ADMIN_MODE__);
  const shouldLock = !localAdminBypass && ((requireVisitorLogin && !currentUser) || deactivated);
  gate.style.display = shouldLock ? 'flex' : 'none';
  const sub = $('vre-gate-sub');
  if (sub) {
    sub.textContent = deactivated
      ? 'تم إيقاف هذا الحساب مؤقتاً من قِبل المطور. تواصل معه لإعادة التفعيل.'
      : 'سجّل الدخول لعرض الخريطة التفاعلية والوحدات وإصدار عروض الأسعار.';
  }
}

function applyUnitOverridesToMemory() {
  const units = Array.isArray(window.VRE_MASTER_UNITS) ? window.VRE_MASTER_UNITS : [];
  if (!units.length || !unitOverridesMap.size) return;
  let changed = false;
  const existingIds = new Set();
  for (let i = units.length - 1; i >= 0; i--) {
    const u = units[i];
    const key = makeUnitId(u.Project_Name, u.Unit_Code);
    existingIds.add(key);
    const ov = unitOverridesMap.get(key);
    if (!ov) continue;
    if (ov.deleted === true) {
      units.splice(i, 1);
      changed = true;
      continue;
    }
    const arStatus = STATUS_EN_TO_AR[ov.status] || ov.status;
    if (arStatus && u.Availability_Status !== arStatus) { u.Availability_Status = arStatus; changed = true; }
    if (typeof ov.price === 'number' && ov.price > 0 && u.Total_Price_With_Parking_EGP !== ov.price) { u.Total_Price_With_Parking_EGP = ov.price; changed = true; }
    if (typeof ov.cashPrice === 'number' && ov.cashPrice > 0 && u.Cash_Price_With_Parking_EGP !== ov.cashPrice) { u.Cash_Price_With_Parking_EGP = ov.cashPrice; changed = true; }
    if (typeof ov.area === 'number' && ov.area > 0 && u.Indoor_Area_sqm !== ov.area) { u.Indoor_Area_sqm = ov.area; changed = true; }
    if (typeof ov.outdoor === 'number' && ov.outdoor >= 0 && u.Outdoor_Area_sqm !== ov.outdoor) { u.Outdoor_Area_sqm = ov.outdoor; changed = true; }
    if (typeof ov.floor === 'string' && ov.floor && u.Floor !== ov.floor) { u.Floor = ov.floor; changed = true; }
    if (typeof ov.activity === 'string' && ov.activity && u.Activity !== ov.activity) { u.Activity = ov.activity; changed = true; }
    if (typeof ov.delivery === 'string' && u.Delivery_Date !== ov.delivery) { u.Delivery_Date = ov.delivery; changed = true; }
    if (typeof ov.customPlan === 'string' && u.Custom_Payment_Plan !== ov.customPlan) { u.Custom_Payment_Plan = ov.customPlan; changed = true; }
    if (typeof ov.note === 'string' && u.Notes !== ov.note) { u.Notes = ov.note; changed = true; }
  }
  // Inject newly added custom units stored in Firebase
  unitOverridesMap.forEach((ov, key) => {
    if (!ov || ov.deleted === true || !ov.isCustom || existingIds.has(key)) return;
    units.unshift({
      Project_ID: 'FB-' + sanitizeId(ov.projectName).slice(0, 20),
      Project_Name: ov.projectName || '',
      City: ov.city || '',
      Unit_Code: ov.unitCode || '',
      Floor: ov.floor || 'الأرضي',
      Activity: ov.activity || 'تجاري',
      Custom_Payment_Plan: ov.customPlan || '',
      Indoor_Area_sqm: Number(ov.area) || 0,
      Outdoor_Area_sqm: Number(ov.outdoor) || 0,
      Price_Per_Meter_EGP: (ov.area > 0 && ov.price > 0) ? Math.round(ov.price / ov.area) : 0,
      Total_Price_With_Parking_EGP: Number(ov.price) || 0,
      Cash_Price_With_Parking_EGP: Number(ov.cashPrice) || '',
      Availability_Status: STATUS_EN_TO_AR[ov.status] || ov.status || 'متاحة',
      Delivery_Date: ov.delivery || '',
      Notes: ov.note || '',
    });
    changed = true;
  });
  if (changed) {
    const badge = document.getElementById('master-units-count-badge');
    if (badge) badge.textContent = String(units.length);
    if (typeof window.__VRE_SYNC_CLOUD_UI__ === 'function') window.__VRE_SYNC_CLOUD_UI__();
  }
}

function applyProjectOverridesToMemory() {
  const list = Array.isArray(window.OFFLINE_VRE_CATALOG) ? window.OFFLINE_VRE_CATALOG : [];
  const liveList = typeof window.__VRE_GET_LIVE_PROJECTS__ === 'function' ? (window.__VRE_GET_LIVE_PROJECTS__() || []) : [];
  if (!projectOverridesMap.size) return;
  let changed = false;
  list.forEach((p) => {
    const pid = sanitizeId(p.id || p.nameEn || p.nameAr);
    const ov = projectOverridesMap.get(pid);
    if (!ov) return;
    if (typeof ov.nameAr === 'string' && ov.nameAr && p.nameAr !== ov.nameAr) { p.nameAr = ov.nameAr; changed = true; }
    if (typeof ov.nameEn === 'string' && ov.nameEn && p.nameEn !== ov.nameEn) { p.nameEn = ov.nameEn; changed = true; }
    if (typeof ov.note === 'string' && p.note !== ov.note) { p.note = ov.note; changed = true; }
    if (typeof ov.managementCompany === 'string' && p.facilityOperator !== ov.managementCompany) { p.facilityOperator = ov.managementCompany; changed = true; }
    if (typeof ov.brochureUrl === 'string' && p.brochureUrl !== ov.brochureUrl) { p.brochureUrl = ov.brochureUrl; changed = true; }
  });
  liveList.forEach((lp) => {
    if (!lp) return;
    const pid = sanitizeId(lp.id || lp.nameEn || lp.nameAr);
    const ov = projectOverridesMap.get(pid);
    if (!ov) return;
    if (typeof ov.nameAr === 'string' && ov.nameAr && lp.nameAr !== ov.nameAr) { lp.nameAr = ov.nameAr; changed = true; }
    if (typeof ov.nameEn === 'string' && ov.nameEn && lp.nameEn !== ov.nameEn) { lp.nameEn = ov.nameEn; changed = true; }
    if (typeof ov.managementCompany === 'string' && lp.managementCompany !== ov.managementCompany) { lp.managementCompany = ov.managementCompany; changed = true; }
    if (typeof ov.brochureUrl === 'string' && lp.brochureUrl !== ov.brochureUrl) { lp.brochureUrl = ov.brochureUrl; changed = true; }
    if (typeof ov.brochureFileName === 'string' && lp.brochureFileName !== ov.brochureFileName) { lp.brochureFileName = ov.brochureFileName; changed = true; }
  });
  if (changed && typeof window.__VRE_SYNC_CLOUD_UI__ === 'function') {
    window.__VRE_SYNC_CLOUD_UI__();
  }
  if (changed && typeof window.__VRE_REFRESH_DETAIL_BROCHURE_BTN__ === 'function') {
    window.__VRE_REFRESH_DETAIL_BROCHURE_BTN__();
  }
  if (changed && typeof window.__VRE_REFRESH_UB_BROCHURE_BTN__ === 'function') {
    window.__VRE_REFRESH_UB_BROCHURE_BTN__();
  }
}

function applyPaymentPlansToMemory() {
  const plans = Array.isArray(window.VRE_MASTER_PLANS) ? window.VRE_MASTER_PLANS : [];
  if (!plans.length || !paymentPlansMap.size) return;
  let changed = false;
  const seenIds = new Set();
  for (let i = plans.length - 1; i >= 0; i--) {
    const p = plans[i];
    const key = makePlanId(p);
    seenIds.add(key);
    const ov = paymentPlansMap.get(key);
    if (!ov) continue;
    if (ov.deleted === true) {
      plans.splice(i, 1);
      changed = true;
      continue;
    }
    const parsed = safeJsonParse(ov.dataJson);
    if (parsed && typeof parsed === 'object') {
      const nextObj = Object.assign({}, parsed, { __fbId: p.__fbId || p.Plan_ID || parsed.Plan_ID });
      if (ov.isCustom) nextObj.__fbCustom = true;
      if (JSON.stringify(stripMetaKeys(p)) !== JSON.stringify(parsed)) {
        plans[i] = nextObj;
        changed = true;
      }
    }
  }
  paymentPlansMap.forEach((ov, key) => {
    if (!ov || ov.deleted === true || !ov.isCustom || seenIds.has(key)) return;
    const parsed = safeJsonParse(ov.dataJson);
    if (parsed && typeof parsed === 'object') {
      plans.push(Object.assign({}, parsed, { __fbId: parsed.Plan_ID || key, __fbCustom: true }));
      changed = true;
    }
  });
  if (changed && typeof window.__VRE_REFRESH_MASTER_DB_UI__ === 'function') {
    window.__VRE_REFRESH_MASTER_DB_UI__();
  }
}

function applyOperatorsToMemory() {
  const ops = Array.isArray(window.VRE_MASTER_OPERATORS) ? window.VRE_MASTER_OPERATORS : [];
  if (!ops.length || !operatorsMap.size) return;
  let changed = false;
  const seenIds = new Set();
  for (let i = ops.length - 1; i >= 0; i--) {
    const op = ops[i];
    const mComp = op.__fbMatchCompany || op.Operator_Company || '';
    const mFac = op.__fbMatchFacility || op['Hospital_or_Facility_اسم_المنشأة'] || '';
    const key = makeOperatorId(mComp, mFac);
    seenIds.add(key);
    const ov = operatorsMap.get(key);
    if (!ov) continue;
    if (ov.deleted === true) {
      ops.splice(i, 1);
      changed = true;
      continue;
    }
    const parsed = safeJsonParse(ov.dataJson);
    if (parsed && typeof parsed === 'object') {
      const nextObj = Object.assign({}, parsed, {
        __fbMatchCompany: ov.matchCompany || mComp,
        __fbMatchFacility: ov.matchFacility || mFac,
      });
      if (ov.isCustom) nextObj.__fbCustom = true;
      if (JSON.stringify(stripMetaKeys(op)) !== JSON.stringify(parsed)) {
        ops[i] = nextObj;
        changed = true;
      }
    }
  }
  operatorsMap.forEach((ov, key) => {
    if (!ov || ov.deleted === true || !ov.isCustom || seenIds.has(key)) return;
    const parsed = safeJsonParse(ov.dataJson);
    if (parsed && typeof parsed === 'object') {
      ops.unshift(Object.assign({}, parsed, {
        __fbCustom: true,
        __fbMatchCompany: ov.matchCompany || parsed.Operator_Company || '',
        __fbMatchFacility: ov.matchFacility || parsed['Hospital_or_Facility_اسم_المنشأة'] || '',
      }));
      changed = true;
    }
  });
  if (changed && typeof window.__VRE_REFRESH_MASTER_DB_UI__ === 'function') {
    window.__VRE_REFRESH_MASTER_DB_UI__();
  }
}

function applyCombinationsToMemory() {
  const combos = Array.isArray(window.VRE_MASTER_COMBINATIONS) ? window.VRE_MASTER_COMBINATIONS : [];
  if (!combos.length || !combinationsMap.size) return;
  let changed = false;
  const seenIds = new Set();
  for (let i = combos.length - 1; i >= 0; i--) {
    const c = combos[i];
    const mId = c.__fbId || c.Combo_ID || '';
    const mProj = c.__fbMatchProject || c.Project_Name || c.proj || '';
    const mCodes = c.__fbMatchCodes || c.Unit_Codes || c.codes || '';
    const key = makeComboId(mId, mProj, mCodes);
    seenIds.add(key);
    const ov = combinationsMap.get(key);
    if (!ov) continue;
    if (ov.deleted === true) {
      combos.splice(i, 1);
      changed = true;
      continue;
    }
    const parsed = safeJsonParse(ov.dataJson);
    if (parsed && typeof parsed === 'object') {
      const nextObj = Object.assign({}, parsed, {
        __fbId: mId,
        __fbMatchProject: ov.matchProject || mProj,
        __fbMatchCodes: ov.matchCodes || mCodes,
      });
      if (ov.isCustom) nextObj.__fbCustom = true;
      if (JSON.stringify(stripMetaKeys(c)) !== JSON.stringify(parsed)) {
        combos[i] = nextObj;
        changed = true;
      }
    }
  }
  combinationsMap.forEach((ov, key) => {
    if (!ov || ov.deleted === true || !ov.isCustom || seenIds.has(key)) return;
    const parsed = safeJsonParse(ov.dataJson);
    if (parsed && typeof parsed === 'object') {
      combos.unshift(Object.assign({}, parsed, {
        __fbCustom: true,
        __fbId: parsed.Combo_ID || '',
        __fbMatchProject: ov.matchProject || parsed.Project_Name || parsed.proj || '',
        __fbMatchCodes: ov.matchCodes || parsed.Unit_Codes || parsed.codes || '',
      }));
      changed = true;
    }
  });
  if (changed && typeof window.__VRE_REFRESH_MASTER_DB_UI__ === 'function') {
    window.__VRE_REFRESH_MASTER_DB_UI__();
  }
}

function applyBrainOverridesToMemory() {
  if ((!brainRulesMap.size && !brainQaMap.size)) return;
  const ai = window.__VRE_OFFLINE_AI__;
  if (!ai || typeof ai.getBrain !== 'function' || typeof ai.applyBrain !== 'function') return;
  const current = ai.getBrain() || { rules: [], qaPairs: [], unitOverrides: [] };
  const nextRules = Array.isArray(current.rules) ? current.rules.slice() : [];
  const nextQa = Array.isArray(current.qaPairs) ? current.qaPairs.slice() : [];
  let changed = false;

  if (brainRulesMap.size > 0) {
    brainRulesMap.forEach((ov, key) => {
      if (!ov) return;
      const idx = nextRules.findIndex((r) => makeBrainId('rule', r.id) === key || String(r.id || '') === key);
      if (ov.deleted === true) {
        if (idx >= 0) { nextRules.splice(idx, 1); changed = true; }
        return;
      }
      if (!ov.rule) return;
      const item = {
        id: idx >= 0 ? nextRules[idx].id : key,
        category: ov.category || 'توجيه مطور',
        rule: ov.rule,
        active: ov.active !== false,
        createdAt: (idx >= 0 && nextRules[idx].createdAt) || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      if (idx >= 0) {
        if (nextRules[idx].rule !== item.rule || nextRules[idx].category !== item.category || nextRules[idx].active !== item.active) {
          nextRules[idx] = item;
          changed = true;
        }
      } else {
        nextRules.unshift(item);
        changed = true;
      }
    });
  }

  if (brainQaMap.size > 0) {
    brainQaMap.forEach((ov, key) => {
      if (!ov) return;
      const idx = nextQa.findIndex((q) => makeBrainId('qa', q.id) === key || String(q.id || '') === key);
      if (ov.deleted === true) {
        if (idx >= 0) { nextQa.splice(idx, 1); changed = true; }
        return;
      }
      if (!ov.question || !ov.answer) return;
      const item = {
        id: idx >= 0 ? nextQa[idx].id : key,
        question: ov.question,
        answer: ov.answer,
        projectHint: ov.projectHint || undefined,
        active: ov.active !== false,
        createdAt: (idx >= 0 && nextQa[idx].createdAt) || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      if (idx >= 0) {
        if (nextQa[idx].question !== item.question || nextQa[idx].answer !== item.answer || nextQa[idx].active !== item.active) {
          nextQa[idx] = item;
          changed = true;
        }
      } else {
        nextQa.unshift(item);
        changed = true;
      }
    });
  }

  if (changed) {
    ai.applyBrain({
      version: current.version || 4,
      updatedAt: new Date().toISOString(),
      rules: nextRules,
      qaPairs: nextQa,
      unitOverrides: Array.isArray(current.unitOverrides) ? current.unitOverrides : [],
    });
    if (typeof ai.applyProjectMetaOverrides === 'function') ai.applyProjectMetaOverrides();
    if (typeof window.__VRE_REFRESH_BRAIN_UI__ === 'function') window.__VRE_REFRESH_BRAIN_UI__();
  }
}

// Real-time listeners (public non-PII catalog availability & global settings)
let firebaseSyncReady = false;
onSnapshot(
  query(collection(db, 'unit_overrides'), limit(500)),
  (snap) => {
    firebaseSyncReady = true;
    unitOverridesMap.clear();
    snap.forEach((d) => unitOverridesMap.set(d.id, d.data()));
    applyUnitOverridesToMemory();
    if (typeof window.__VRE_SET_FIREBASE_SYNC_UI__ === 'function') {
      window.__VRE_SET_FIREBASE_SYNC_UI__(true, Array.isArray(window.VRE_MASTER_UNITS) ? window.VRE_MASTER_UNITS.length : undefined);
    }
  },
  (err) => {
    firebaseSyncReady = false;
    console.warn('unit_overrides listener error:', err && err.message);
    if (typeof window.__VRE_SET_FIREBASE_SYNC_UI__ === 'function') {
      window.__VRE_SET_FIREBASE_SYNC_UI__(false);
    }
  }
);

onSnapshot(
  query(collection(db, 'project_overrides'), limit(100)),
  (snap) => {
    projectOverridesMap.clear();
    snap.forEach((d) => projectOverridesMap.set(d.id, d.data()));
    applyProjectOverridesToMemory();
  },
  (err) => console.warn('project_overrides listener error:', err && err.message)
);

onSnapshot(
  query(collection(db, 'payment_plans'), limit(500)),
  (snap) => {
    paymentPlansMap.clear();
    snap.forEach((d) => paymentPlansMap.set(d.id, d.data()));
    applyPaymentPlansToMemory();
  },
  (err) => console.warn('payment_plans listener error:', err && err.message)
);

onSnapshot(
  query(collection(db, 'operators'), limit(500)),
  (snap) => {
    operatorsMap.clear();
    snap.forEach((d) => operatorsMap.set(d.id, d.data()));
    applyOperatorsToMemory();
  },
  (err) => console.warn('operators listener error:', err && err.message)
);

onSnapshot(
  query(collection(db, 'unit_combinations'), limit(500)),
  (snap) => {
    combinationsMap.clear();
    snap.forEach((d) => combinationsMap.set(d.id, d.data()));
    applyCombinationsToMemory();
  },
  (err) => console.warn('unit_combinations listener error:', err && err.message)
);

onSnapshot(
  query(collection(db, 'ai_brain_rules'), limit(500)),
  (snap) => {
    brainRulesMap.clear();
    snap.forEach((d) => brainRulesMap.set(d.id, d.data()));
    applyBrainOverridesToMemory();
  },
  (err) => console.warn('ai_brain_rules listener error:', err && err.message)
);

onSnapshot(
  query(collection(db, 'ai_brain_qa'), limit(500)),
  (snap) => {
    brainQaMap.clear();
    snap.forEach((d) => brainQaMap.set(d.id, d.data()));
    applyBrainOverridesToMemory();
  },
  (err) => console.warn('ai_brain_qa listener error:', err && err.message)
);

onSnapshot(
  query(collection(db, 'ai_brain_synonyms'), limit(500)),
  (snap) => {
    brainSynonymsMap.clear();
    const list = [];
    snap.forEach((d) => {
      const data = d.data();
      brainSynonymsMap.set(d.id, data);
      if (data && data.deleted !== true && data.active !== false && data.phrase && data.canonical) {
        list.push({ id: d.id, phrase: data.phrase, canonical: data.canonical, active: true });
      }
    });
    window.__VRE_BRAIN_SYNONYMS__ = list;
    if (typeof window.__VRE_REFRESH_BRAIN_UI__ === 'function') window.__VRE_REFRESH_BRAIN_UI__();
  },
  (err) => console.warn('ai_brain_synonyms listener error:', err && err.message)
);

onSnapshot(
  doc(db, 'app_settings', 'global'),
  (snap) => {
    const data = snap.exists() ? snap.data() : null;
    requireVisitorLogin = Boolean(data && data.requireVisitorLogin === true);
    const tgl = $('vre-require-login-toggle');
    const lbl = $('vre-require-login-lbl');
    if (tgl) tgl.checked = requireVisitorLogin;
    if (lbl) lbl.textContent = requireVisitorLogin ? 'مغلق (يتطلب دخول)' : 'مفتوح للزوار';
    updateVisitorGate();
  },
  (err) => console.warn('app_settings listener error:', err && err.message)
);

// Re-apply overrides shortly after boot when master.json finishes populating memory (fallback preserved when Firebase is empty)
let reapplyCount = 0;
const reapplyTimer = setInterval(() => {
  reapplyCount++;
  applyUnitOverridesToMemory();
  applyProjectOverridesToMemory();
  applyPaymentPlansToMemory();
  applyOperatorsToMemory();
  applyCombinationsToMemory();
  applyBrainOverridesToMemory();
  if (firebaseSyncReady && Array.isArray(window.VRE_MASTER_UNITS) && window.VRE_MASTER_UNITS.length > 0 && typeof window.__VRE_SET_FIREBASE_SYNC_UI__ === 'function') {
    window.__VRE_SET_FIREBASE_SYNC_UI__(true, window.VRE_MASTER_UNITS.length);
  }
  if (reapplyCount >= 12) {
    if (!firebaseSyncReady && typeof window.__VRE_SET_FIREBASE_SYNC_UI__ === 'function') {
      window.__VRE_SET_FIREBASE_SYNC_UI__(false);
    }
    clearInterval(reapplyTimer);
  }
}, 1000);

async function ensureUserProfile(user) {
  const ref = doc(db, 'users', user.uid);
  const isBootstrap = Boolean(user.emailVerified && String(user.email || '').toLowerCase() === BOOTSTRAP_ADMIN_EMAIL);
  let snap;
  try {
    snap = await getDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'users/' + user.uid);
  }
  if (snap && snap.exists()) {
    const data = snap.data();
    if (isBootstrap && data.role !== 'admin') {
      try {
        await updateDoc(ref, { role: 'admin', active: true, updatedAt: serverTimestamp() });
        return Object.assign({}, data, { role: 'admin', active: true });
      } catch (_) {}
    }
    return data;
  }
  if (!user.emailVerified) {
    return {
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || user.email || 'User',
      role: 'viewer',
      active: true,
    };
  }
  const profile = {
    uid: user.uid,
    email: String(user.email || '').trim().toLowerCase(),
    displayName: String(user.displayName || user.email || 'User').trim().slice(0, 120),
    role: isBootstrap ? 'admin' : 'viewer',
    active: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(ref, profile);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'users/' + user.uid);
  }
  return Object.assign({}, profile, { createdAt: new Date(), updatedAt: new Date() });
}

onAuthStateChanged(auth, async (user) => {
  currentUser = user || null;
  const verifyBtn = $('fb-verify-resend-btn');
  if (!user) {
    currentProfile = null;
    if (verifyBtn) verifyBtn.style.display = 'none';
    setFbAuthMsg('', '');
    if (typeof window.__VRE_APPLY_CLOUD_AUTH__ === 'function') {
      window.__VRE_APPLY_CLOUD_AUTH__({ signedIn: false, role: '', preserveLocalAdmin: true });
    }
    updateVisitorGate();
    return;
  }
  if (verifyBtn) verifyBtn.style.display = user.emailVerified ? 'none' : 'inline-block';
  try {
    currentProfile = await ensureUserProfile(user);
    const effRole = currentProfile && currentProfile.active ? currentProfile.role : 'viewer';
    const msg = 'متصل: ' + (user.email || '') + ' — الصلاحية: ' + roleLabelAr(effRole) +
      (currentProfile && currentProfile.active === false ? ' (الحساب موقوف)' : '') +
      (!user.emailVerified ? ' · ⚠️ يرجى تفعيل البريد الإلكتروني لحفظ التعديلات' : '');
    setFbAuthMsg(msg, '');
    if (typeof window.__VRE_APPLY_CLOUD_AUTH__ === 'function') {
      window.__VRE_APPLY_CLOUD_AUTH__({
        signedIn: true,
        role: currentProfile && currentProfile.active === false ? '' : effRole,
        displayName: (currentProfile && currentProfile.displayName) || user.displayName || user.email || '',
        email: user.email || '',
        preserveLocalAdmin: false,
      });
    }
  } catch (err) {
    console.error('Auth profile error:', err);
    setFbAuthMsg('', 'تم تسجيل الدخول ولكن تعذر قراءة الصلاحية. تأكد من تفعيل البريد الإلكتروني.');
  }
  updateVisitorGate();
});

// Firebase Auth UI handlers
const resolveLoginEmail = (raw) => {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  if (clean.includes('@')) return clean;
  if (clean.toLowerCase() === 'mo.eldaly1986') return BOOTSTRAP_ADMIN_EMAIL;
  return clean;
};

const friendlyAuthError = (err) => {
  const code = String((err && err.code) || '');
  const host = (typeof window !== 'undefined' && window.location && window.location.hostname) ? window.location.hostname : 'هذا النطاق';
  if (code === 'auth/popup-closed-by-user') return 'تم إغلاق نافذة تسجيل الدخول قبل إكمال العملية.';
  if (code === 'auth/popup-blocked') return 'المتصفح أو نافذة المعاينة حظرت النافذة المنبثقة. افتح الصفحة في تبويب جديد وجرّب زر Google، أو استخدم الدخول باليوزر والباسورد بالأسفل.';
  if (code === 'auth/cancelled-popup-request') return 'تم إلغاء الطلب السابق — اضغط على الزر مرة أخرى.';
  if (code === 'auth/operation-not-supported-in-this-environment') return 'تسجيل الدخول عبر نافذة Google غير مدعوم داخل هذا الإطار — افتح الصفحة في تبويب جديد أو ادخل باليوزر والباسورد.';
  if (code === 'auth/unauthorized-domain') return 'الدومين (' + host + ') غير مضاف في Firebase Authorized Domains. أضفه من لوحة Firebase ← Authentication ← Settings.';
  if (code === 'auth/operation-not-allowed') return 'طريقة الدخول بالإيميل/الباسورد غير مفعلة بعد في Firebase Console — فعّلها من Authentication → Sign-in method.';
  if (code === 'auth/invalid-email') return 'صيغة البريد الإلكتروني غير صحيحة (اكتب mo.eldaly1986 أو الإيميل كاملاً).';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') return 'اسم المستخدم أو كلمة المرور غير صحيحة (تأكد إن الحساب مضاف في Firebase Authentication).';
  if (code === 'auth/email-already-in-use') return 'هذا البريد الإلكتروني مسجل بالفعل — اضغط دخول بالإيميل.';
  if (code === 'auth/weak-password') return 'كلمة المرور ضعيفة (6 أحرف على الأقل).';
  if (code === 'auth/network-request-failed') return 'تعذر الاتصال بخادم Firebase — تأكد من الإنترنت وجرب مرة أخرى.';
  if (code === 'auth/too-many-requests') return 'محاولات كثيرة متتالية — انتظر لحظات وجرب مرة أخرى.';
  return (err && err.message) || 'تعذر تسجيل الدخول.';
};

getRedirectResult(auth).catch((err) => {
  const errEl = $('fb-auth-error');
  if (errEl && err && err.code) {
    errEl.textContent = friendlyAuthError(err);
    errEl.classList.add('visible');
  }
});

const doGoogleSignIn = async (errTargetId, btnEl) => {
  const errEl = $(errTargetId || 'fb-auth-error');
  if (errEl) { errEl.classList.remove('visible'); errEl.textContent = ''; }
  const origHtml = btnEl ? btnEl.innerHTML : '';
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.innerHTML = '<span>⏳ جاري فتح نافذة Google...</span>';
  }
  if (errTargetId === 'fb-auth-error') {
    setFbAuthMsg('جاري فتح نافذة تسجيل الدخول بحساب Google...', '');
  }
  try {
    if (typeof window.open !== 'function') {
      const noOpenErr = new Error('window.open is not a function');
      noOpenErr.code = 'auth/popup-blocked-iframe';
      throw noOpenErr;
    }
    await signInWithPopup(auth, googleProvider);
    const modal = $('admin-auth-modal');
    if (modal) modal.classList.remove('open');
  } catch (err) {
    const code = String((err && err.code) || '');
    const msg = String((err && err.message) || '');
    const isWindowOpenMissing = code === 'auth/popup-blocked-iframe' || /window\.open is not a function/i.test(msg);
    const inIframe = (() => { try { return window.self !== window.top; } catch (_) { return true; } })();
    if (!inIframe && (isWindowOpenMissing || code === 'auth/popup-blocked' || code === 'auth/web-storage-unsupported' || code === 'auth/operation-not-supported-in-this-environment')) {
      try {
        await signInWithRedirect(auth, googleProvider);
        return;
      } catch (redErr) {
        if (errEl) { errEl.textContent = friendlyAuthError(redErr); errEl.classList.add('visible'); }
      }
    } else if (errEl) {
      if (isWindowOpenMissing || (inIframe && (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment'))) {
        errEl.textContent = 'نافذة المعاينة الحالية تمنع فتح نافذة تسجيل الدخول بحساب Google. افتح الموقع في تاب مستقل أو على رابط GitHub / Vercel لتسجيل الدخول بحساب جوجل المعتمد (mo.eldaly1986@gmail.com) بكامل صلاحيات المطور.';
      } else {
        errEl.textContent = friendlyAuthError(err);
      }
      errEl.classList.add('visible');
    }
    const st = $('fb-auth-status');
    if (st && errTargetId === 'fb-auth-error') st.style.display = 'none';
  } finally {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.innerHTML = origHtml;
    }
  }
};

const googleBtn = $('fb-google-login-btn');
if (googleBtn) googleBtn.addEventListener('click', () => doGoogleSignIn('fb-auth-error', googleBtn));
const gateGoogleBtn = $('vre-gate-google-btn');
if (gateGoogleBtn) gateGoogleBtn.addEventListener('click', () => doGoogleSignIn('vre-gate-err', gateGoogleBtn));
const gateEmailBtn = $('vre-gate-email-btn');
if (gateEmailBtn) gateEmailBtn.addEventListener('click', () => {
  const modal = $('admin-auth-modal');
  const sec = $('fb-email-section');
  if (sec) sec.style.display = 'block';
  if (modal) modal.classList.add('open');
});

const emailToggle = $('fb-email-toggle-btn');
if (emailToggle) emailToggle.addEventListener('click', () => {
  const sec = $('fb-email-section');
  if (!sec) return;
  sec.style.display = sec.style.display === 'none' ? 'block' : 'none';
});

const verifyResendBtn = $('fb-verify-resend-btn');
if (verifyResendBtn) verifyResendBtn.addEventListener('click', async () => {
  if (!auth.currentUser) return;
  try {
    await sendEmailVerification(auth.currentUser);
    setFbAuthMsg('تم إرسال رابط التفعيل لبريدك الإلكتروني — افتحه ثم أعد تسجيل الدخول.', '');
  } catch (err) {
    setFbAuthMsg('', friendlyAuthError(err));
  }
});

const signInWithEmailHelper = async (rawUserOrEmail, pass) => {
  const email = resolveLoginEmail(rawUserOrEmail);
  if (!email || !pass) return { ok: false, error: 'أدخل اسم المستخدم أو البريد الإلكتروني وكلمة المرور.' };
  if (!email.includes('@')) return { ok: false, error: 'اكتب البريد الإلكتروني كاملاً (أو اسم المستخدم mo.eldaly1986).' };
  try {
    await signInWithEmailAndPassword(auth, email, pass);
    return { ok: true, email };
  } catch (err) {
    return { ok: false, error: friendlyAuthError(err) };
  }
};

const emailSignInBtn = $('fb-email-signin-btn');
if (emailSignInBtn) emailSignInBtn.addEventListener('click', async () => {
  const emailRaw = String(($('fb-email-inp') && $('fb-email-inp').value) || '').trim();
  const pass = String(($('fb-pass-inp') && $('fb-pass-inp').value) || '');
  const res = await signInWithEmailHelper(emailRaw, pass);
  if (res.ok) {
    const modal = $('admin-auth-modal');
    if (modal) modal.classList.remove('open');
  } else {
    setFbAuthMsg('', res.error);
  }
});

const emailSignUpBtn = $('fb-email-signup-btn');
if (emailSignUpBtn) emailSignUpBtn.addEventListener('click', async () => {
  const nameWrap = $('fb-name-wrap');
  if (nameWrap && nameWrap.style.display === 'none') {
    nameWrap.style.display = 'block';
    setFbAuthMsg('اكتب الاسم ثم اضغط «حساب جديد» مرة أخرى.', '');
    return;
  }
  const email = String(($('fb-email-inp') && $('fb-email-inp').value) || '').trim();
  const pass = String(($('fb-pass-inp') && $('fb-pass-inp').value) || '');
  const name = String(($('fb-name-inp') && $('fb-name-inp').value) || '').trim() || email.split('@')[0];
  if (!email || pass.length < 6) return setFbAuthMsg('', 'أدخل بريداً صحيحاً وكلمة مرور من 6 أحرف على الأقل.');
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, pass);
    if (name) { try { await updateProfile(cred.user, { displayName: name }); } catch (_) {} }
    try { await sendEmailVerification(cred.user); } catch (_) {}
    setFbAuthMsg('تم إنشاء الحساب وإرسال رابط التفعيل لبريدك الإلكتروني. بعد التفعيل سيظهر حسابك للمطور لتحديد الصلاحية.', '');
  } catch (err) {
    setFbAuthMsg('', friendlyAuthError(err));
  }
});

// Cloud write APIs exposed to app
async function saveUnitStatus(unitObj, statusAr) {
  if (!auth.currentUser) throw new Error('يجب تسجيل الدخول أولاً.');
  if (!auth.currentUser.emailVerified) throw new Error('يجب تفعيل البريد الإلكتروني أولاً.');
  const unitId = makeUnitId(unitObj.Project_Name, unitObj.Unit_Code);
  const statusEn = STATUS_AR_TO_EN[String(statusAr || '').trim()] || 'Available';
  const ref = doc(db, 'unit_overrides', unitId);
  const path = 'unit_overrides/' + unitId;
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        status: statusEn,
        updatedBy: auth.currentUser.uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        unitId,
        projectName: String(unitObj.Project_Name || '').slice(0, 120) || 'Project',
        unitCode: String(unitObj.Unit_Code || '').slice(0, 60) || 'UNIT',
        status: statusEn,
        updatedBy: auth.currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

async function saveUnitOverride(unitObj, patch, opts) {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return;
  if (!currentProfile || currentProfile.role !== 'admin') return;
  const isNew = Boolean(opts && opts.isCustom);
  const isDel = Boolean(opts && opts.deleted);
  const unitId = makeUnitId(unitObj.Project_Name, unitObj.Unit_Code);
  const statusEn = STATUS_AR_TO_EN[String((patch && patch.Availability_Status) || unitObj.Availability_Status || 'متاحة').trim()] || 'Available';
  const ref = doc(db, 'unit_overrides', unitId);
  const path = 'unit_overrides/' + unitId;
  const payload = {
    unitId,
    projectName: String((patch && patch.Project_Name) || unitObj.Project_Name || '').slice(0, 120) || 'Project',
    unitCode: String(unitObj.Unit_Code || '').slice(0, 60) || 'UNIT',
    status: isDel ? 'Unavailable' : statusEn,
    updatedBy: auth.currentUser.uid,
    updatedAt: serverTimestamp(),
  };
  if (isDel) payload.deleted = true;
  else payload.deleted = false;
  if (isNew) payload.isCustom = true;
  const priceVal = Number((patch && patch.Total_Price_With_Parking_EGP) ?? unitObj.Total_Price_With_Parking_EGP);
  if (Number.isFinite(priceVal) && priceVal >= 0 && priceVal <= 10000000000) payload.price = priceVal;
  const cashVal = Number((patch && patch.Cash_Price_With_Parking_EGP) ?? unitObj.Cash_Price_With_Parking_EGP);
  if (Number.isFinite(cashVal) && cashVal > 0 && cashVal <= 10000000000) payload.cashPrice = cashVal;
  const areaVal = Number((patch && patch.Indoor_Area_sqm) ?? unitObj.Indoor_Area_sqm);
  if (Number.isFinite(areaVal) && areaVal >= 0 && areaVal <= 1000000) payload.area = areaVal;
  const outVal = Number((patch && patch.Outdoor_Area_sqm) ?? unitObj.Outdoor_Area_sqm);
  if (Number.isFinite(outVal) && outVal >= 0 && outVal <= 1000000) payload.outdoor = outVal;
  const floorVal = String((patch && patch.Floor) ?? unitObj.Floor ?? '').slice(0, 60);
  if (floorVal) payload.floor = floorVal;
  const actVal = String((patch && patch.Activity) ?? unitObj.Activity ?? '').slice(0, 80);
  if (actVal) payload.activity = actVal;
  const cityVal = String((patch && patch.City) ?? unitObj.City ?? '').slice(0, 80);
  if (cityVal) payload.city = cityVal;
  const delivVal = String((patch && patch.Delivery_Date) ?? unitObj.Delivery_Date ?? '').slice(0, 60);
  if (delivVal) payload.delivery = delivVal;
  const planVal = String((patch && patch.Custom_Payment_Plan) ?? unitObj.Custom_Payment_Plan ?? '').slice(0, 200);
  if (planVal) payload.customPlan = planVal;
  const noteVal = String((patch && patch.Notes) ?? unitObj.Notes ?? '').slice(0, 500);
  if (noteVal) payload.note = noteVal;
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, payload);
    } else {
      payload.createdAt = serverTimestamp();
      await setDoc(ref, payload);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

async function addUnitToCloud(unitObj) {
  return saveUnitOverride(unitObj, unitObj, { isCustom: true, deleted: false });
}

async function deleteUnitInCloud(unitObj) {
  return saveUnitOverride(unitObj, unitObj, { deleted: true });
}

// Users & Settings Admin Modal
async function loadUsersIntoModal() {
  const tbody = $('vre-users-tbody');
  const msgEl = $('vre-users-msg');
  if (!tbody) return;
  if (!auth.currentUser || !currentProfile || currentProfile.role !== 'admin') {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:20px;color:#b45309;font-weight:700;">سجّل الدخول بحساب Google كمطور أولاً لعرض وإدارة المستخدمين.</td></tr>';
    return;
  }
  tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:18px;color:#64748b;">جاري تحميل المستخدمين...</td></tr>';
  try {
    const snap = await getDocs(query(collection(db, 'users'), limit(100)));
    if (snap.empty) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:20px;color:#64748b;">لا يوجد مستخدمون مسجلون بعد.</td></tr>';
      return;
    }
    tbody.innerHTML = '';
    snap.forEach((docSnap) => {
      const u = docSnap.data();
      const isSelf = auth.currentUser && docSnap.id === auth.currentUser.uid;
      const tr = document.createElement('tr');
      tr.style.borderBottom = '1px solid #f1f5f9';
      tr.innerHTML =
        '<td style="padding:8px 10px;font-weight:700;color:#0c1f38;">' + String(u.displayName || '').replace(/[<>&"]/g, '') + (isSelf ? ' <span style="font-size:10px;color:#0f766e;">(أنت)</span>' : '') + '</td>' +
        '<td style="padding:8px 10px;direction:ltr;text-align:left;color:#334155;">' + String(u.email || '').replace(/[<>&"]/g, '') + '</td>' +
        '<td style="padding:8px 10px;"><select class="u-role" style="padding:4px 6px;border:1px solid #cbd5e1;border-radius:6px;font-size:12px;"' + (isSelf ? ' disabled' : '') + '>' +
          '<option value="viewer"' + (u.role === 'viewer' ? ' selected' : '') + '>زائر (عرض وPDF)</option>' +
          '<option value="inventory"' + (u.role === 'inventory' ? ' selected' : '') + '>موظف وحدات (قفل/فتح)</option>' +
          '<option value="admin"' + (u.role === 'admin' ? ' selected' : '') + '>مطور (صلاحية كاملة)</option>' +
        '</select></td>' +
        '<td style="padding:8px 10px;"><label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;"><input type="checkbox" class="u-active"' + (u.active ? ' checked' : '') + (isSelf ? ' disabled' : '') + ' /> مفعّل</label></td>' +
        '<td style="padding:8px 10px;text-align:center;"><button type="button" class="btn btn-dark u-save" style="font-size:11.5px;padding:4px 10px;"' + (isSelf ? ' disabled' : '') + '>حفظ</button></td>';
      const saveBtn = tr.querySelector('.u-save');
      if (saveBtn && !isSelf) {
        saveBtn.addEventListener('click', async () => {
          const roleVal = tr.querySelector('.u-role').value;
          const activeVal = tr.querySelector('.u-active').checked;
          saveBtn.disabled = true;
          try {
            await updateDoc(doc(db, 'users', docSnap.id), {
              role: roleVal,
              active: activeVal,
              updatedAt: serverTimestamp(),
            });
            if (msgEl) msgEl.textContent = '✅ تم حفظ صلاحية ' + (u.email || '') + ' بنجاح.';
          } catch (err) {
            if (msgEl) msgEl.textContent = '⚠️ تعذر الحفظ: ' + (err && err.message ? err.message : '');
            handleFirestoreError(err, OperationType.UPDATE, 'users/' + docSnap.id);
          } finally {
            saveBtn.disabled = false;
          }
        });
      }
      tbody.appendChild(tr);
    });
  } catch (err) {
    if (msgEl) msgEl.textContent = '⚠️ تعذر تحميل المستخدمين.';
    handleFirestoreError(err, OperationType.LIST, 'users');
  }
}

const usersModal = $('vre-users-modal');
const usersCloseBtn = $('vre-users-close-btn');
const usersRefreshBtn = $('vre-users-refresh-btn');
const reqLoginToggle = $('vre-require-login-toggle');
if (usersCloseBtn && usersModal) usersCloseBtn.addEventListener('click', () => usersModal.classList.remove('open'));
if (usersModal) usersModal.addEventListener('click', (e) => { if (e.target === usersModal) usersModal.classList.remove('open'); });
if (usersRefreshBtn) usersRefreshBtn.addEventListener('click', loadUsersIntoModal);
if (reqLoginToggle) {
  reqLoginToggle.addEventListener('change', async () => {
    const msgEl = $('vre-users-msg');
    if (!auth.currentUser || !currentProfile || currentProfile.role !== 'admin') {
      reqLoginToggle.checked = requireVisitorLogin;
      if (msgEl) msgEl.textContent = '⚠️ سجّل الدخول بحساب Google كمطور لتغيير هذا الإعداد.';
      return;
    }
    const nextVal = Boolean(reqLoginToggle.checked);
    try {
      await setDoc(doc(db, 'app_settings', 'global'), {
        settingId: 'global',
        requireVisitorLogin: nextVal,
        updatedBy: auth.currentUser.uid,
        updatedAt: serverTimestamp(),
      });
      if (msgEl) msgEl.textContent = nextVal ? '🔒 تم تفعيل بوابة دخول الزائرين.' : '🔓 تم فتح الموقع للزائرين بدون دخول.';
    } catch (err) {
      reqLoginToggle.checked = requireVisitorLogin;
      handleFirestoreError(err, OperationType.WRITE, 'app_settings/global');
    }
  });
}

async function requireAdminWrite() {
  if (!auth.currentUser || !auth.currentUser.emailVerified || !currentProfile || currentProfile.role !== 'admin') {
    if (typeof window.__VRE_MASTER_TOAST__ === 'function') {
      window.__VRE_MASTER_TOAST__('⚠️ يجب تسجيل الدخول بحساب Google كمطور (Admin) لحفظ هذا التعديل سحابياً.', 'err');
    }
    return false;
  }
  return true;
}

async function upsertDocSafe(collectionName, docId, payload) {
  const path = collectionName + '/' + docId;
  const ref = doc(db, collectionName, docId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, Object.assign({}, payload, { createdAt: serverTimestamp() }));
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

async function savePaymentPlanToCloud(planObj, opts) {
  if (!(await requireAdminWrite())) return;
  const planId = makePlanId(planObj);
  const payload = {
    planId,
    projectName: String((planObj && planObj.Project_Name) || '').slice(0, 120),
    dataJson: JSON.stringify(stripMetaKeys(planObj)).slice(0, 16000),
    updatedBy: auth.currentUser.uid,
    updatedAt: serverTimestamp(),
  };
  if (opts && opts.deleted === true) payload.deleted = true;
  else if (opts && opts.deleted === false) payload.deleted = false;
  if (opts && opts.isCustom === true) payload.isCustom = true;
  await upsertDocSafe('payment_plans', planId, payload);
}

async function deletePaymentPlanInCloud(planObj) {
  return savePaymentPlanToCloud(planObj, { deleted: true });
}

async function saveOperatorToCloud(opObj, origCompany, origFacility, opts) {
  if (!(await requireAdminWrite())) return;
  const mComp = String(origCompany || (opObj && (opObj.__fbMatchCompany || opObj.Operator_Company)) || '').slice(0, 200);
  const mFac = String(origFacility || (opObj && (opObj.__fbMatchFacility || opObj['Hospital_or_Facility_اسم_المنشأة'])) || '').slice(0, 200);
  const operatorId = makeOperatorId(mComp, mFac);
  const payload = {
    operatorId,
    matchCompany: mComp,
    matchFacility: mFac,
    dataJson: JSON.stringify(stripMetaKeys(opObj)).slice(0, 8000),
    updatedBy: auth.currentUser.uid,
    updatedAt: serverTimestamp(),
  };
  if (opts && opts.deleted === true) payload.deleted = true;
  else if (opts && opts.deleted === false) payload.deleted = false;
  if (opts && opts.isCustom === true) payload.isCustom = true;
  await upsertDocSafe('operators', operatorId, payload);
}

async function deleteOperatorInCloud(opObj) {
  return saveOperatorToCloud(
    opObj,
    opObj && (opObj.__fbMatchCompany || opObj.Operator_Company),
    opObj && (opObj.__fbMatchFacility || opObj['Hospital_or_Facility_اسم_المنشأة']),
    { deleted: true }
  );
}

async function saveCombinationToCloud(comboObj, origId, origProj, origCodes, opts) {
  if (!(await requireAdminWrite())) return;
  const mId = String(origId || (comboObj && (comboObj.__fbId || comboObj.Combo_ID)) || '').trim();
  const mProj = String(origProj || (comboObj && (comboObj.__fbMatchProject || comboObj.Project_Name || comboObj.proj)) || '').slice(0, 200);
  const mCodes = String(origCodes || (comboObj && (comboObj.__fbMatchCodes || comboObj.Unit_Codes || comboObj.codes)) || '').slice(0, 500);
  const comboId = makeComboId(mId, mProj, mCodes);
  const payload = {
    comboId,
    matchProject: mProj,
    matchCodes: mCodes,
    dataJson: JSON.stringify(stripMetaKeys(comboObj)).slice(0, 8000),
    updatedBy: auth.currentUser.uid,
    updatedAt: serverTimestamp(),
  };
  if (opts && opts.deleted === true) payload.deleted = true;
  else if (opts && opts.deleted === false) payload.deleted = false;
  if (opts && opts.isCustom === true) payload.isCustom = true;
  await upsertDocSafe('unit_combinations', comboId, payload);
}

async function deleteCombinationInCloud(comboObj) {
  return saveCombinationToCloud(
    comboObj,
    comboObj && (comboObj.__fbId || comboObj.Combo_ID),
    comboObj && (comboObj.__fbMatchProject || comboObj.Project_Name || comboObj.proj),
    comboObj && (comboObj.__fbMatchCodes || comboObj.Unit_Codes || comboObj.codes),
    { deleted: true }
  );
}

async function saveBrainRuleToCloud(ruleObj) {
  if (!(await requireAdminWrite())) return;
  const ruleId = makeBrainId('rule', ruleObj && ruleObj.id);
  await upsertDocSafe('ai_brain_rules', ruleId, {
    ruleId,
    category: String((ruleObj && ruleObj.category) || 'توجيه مطور').slice(0, 120),
    rule: String((ruleObj && ruleObj.rule) || '').slice(0, 4000),
    active: ruleObj ? ruleObj.active !== false : true,
    deleted: false,
    updatedBy: auth.currentUser.uid,
    updatedAt: serverTimestamp(),
  });
}

async function deleteBrainRuleInCloud(rawId) {
  if (!(await requireAdminWrite())) return;
  const ruleId = makeBrainId('rule', rawId);
  await upsertDocSafe('ai_brain_rules', ruleId, {
    ruleId,
    deleted: true,
    updatedBy: auth.currentUser.uid,
    updatedAt: serverTimestamp(),
  });
}

async function saveBrainQaToCloud(qaObj) {
  if (!(await requireAdminWrite())) return;
  const qaId = makeBrainId('qa', qaObj && qaObj.id);
  const payload = {
    qaId,
    question: String((qaObj && qaObj.question) || '').slice(0, 1000),
    answer: String((qaObj && qaObj.answer) || '').slice(0, 4000),
    active: qaObj ? qaObj.active !== false : true,
    deleted: false,
    updatedBy: auth.currentUser.uid,
    updatedAt: serverTimestamp(),
  };
  if (qaObj && qaObj.projectHint) payload.projectHint = String(qaObj.projectHint).slice(0, 160);
  await upsertDocSafe('ai_brain_qa', qaId, payload);
}

async function deleteBrainQaInCloud(rawId) {
  if (!(await requireAdminWrite())) return;
  const qaId = makeBrainId('qa', rawId);
  await upsertDocSafe('ai_brain_qa', qaId, {
    qaId,
    deleted: true,
    updatedBy: auth.currentUser.uid,
    updatedAt: serverTimestamp(),
  });
}

async function saveBrainSynonymToCloud(phrase, canonical) {
  if (!(await requireAdminWrite())) return;
  const p = String(phrase || '').trim().slice(0, 160);
  const c = String(canonical || '').trim().slice(0, 160);
  if (!p || !c) return;
  const synId = ('syn_' + stableHash(p)).slice(0, 120);
  await upsertDocSafe('ai_brain_synonyms', synId, {
    synId,
    phrase: p,
    canonical: c,
    active: true,
    deleted: false,
    updatedBy: auth.currentUser.uid,
    updatedAt: serverTimestamp(),
  });
}

async function deleteBrainSynonymInCloud(rawId) {
  if (!(await requireAdminWrite())) return;
  const synId = String(rawId || '').startsWith('syn_') ? String(rawId).slice(0, 120) : ('syn_' + sanitizeId(rawId)).slice(0, 120);
  await upsertDocSafe('ai_brain_synonyms', synId, {
    synId,
    deleted: true,
    updatedBy: auth.currentUser.uid,
    updatedAt: serverTimestamp(),
  });
}

async function saveProjectOverrideToCloud(projIdOrObj, patch) {
  if (!(await requireAdminWrite())) return;
  const rawId = typeof projIdOrObj === 'string'
    ? projIdOrObj
    : ((projIdOrObj && (projIdOrObj.id || projIdOrObj.nameEn || projIdOrObj.nameAr)) || '');
  const projectId = sanitizeId(rawId);
  if (!projectId) return;
  const payload = {
    projectId,
    updatedBy: auth.currentUser.uid,
    updatedAt: serverTimestamp(),
  };
  if (patch && typeof patch.nameAr === 'string') payload.nameAr = patch.nameAr.slice(0, 120);
  if (patch && typeof patch.nameEn === 'string') payload.nameEn = patch.nameEn.slice(0, 120);
  if (patch && typeof patch.district === 'string') payload.district = patch.district.slice(0, 120);
  if (patch && typeof patch.city === 'string') payload.city = patch.city.slice(0, 120);
  if (patch && typeof patch.note === 'string') payload.note = patch.note.slice(0, 1000);
  if (patch && typeof patch.managementCompany === 'string') payload.managementCompany = patch.managementCompany.slice(0, 200);
  if (patch && typeof patch.brochureUrl === 'string') {
    const u = patch.brochureUrl.trim();
    payload.brochureUrl = (u === '' || /^https:\/\//i.test(u)) ? u.slice(0, 1000) : '';
  }
  if (patch && typeof patch.brochureFileName === 'string') payload.brochureFileName = patch.brochureFileName.slice(0, 160);
  if (patch && typeof patch.hidden === 'boolean') payload.hidden = patch.hidden;
  await upsertDocSafe('project_overrides', projectId, payload);
}

async function logChatQuestionToCloud(question, snippet, unmatched) {
  const q = String(question || '').trim().slice(0, 500);
  if (q.length < 2) return;
  const logId = ('log_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8)).slice(0, 120);
  try {
    await setDoc(doc(db, 'ai_chat_logs', logId), {
      logId,
      question: q,
      snippet: String(snippet || '').trim().slice(0, 300),
      unmatched: Boolean(unmatched),
      resolved: false,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('ai_chat_logs write skipped:', err && err.message);
  }
}

async function listChatLogsFromCloud() {
  if (!auth.currentUser || !currentProfile || currentProfile.role !== 'admin') return [];
  try {
    const snap = await getDocs(query(collection(db, 'ai_chat_logs'), limit(120)));
    const rows = [];
    snap.forEach((d) => rows.push(Object.assign({ id: d.id }, d.data())));
    rows.sort((a, b) => {
      const ta = a.createdAt && a.createdAt.seconds ? a.createdAt.seconds : 0;
      const tb = b.createdAt && b.createdAt.seconds ? b.createdAt.seconds : 0;
      return tb - ta;
    });
    return rows;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'ai_chat_logs');
    return [];
  }
}

async function markChatLogResolvedInCloud(logId, resolved) {
  if (!(await requireAdminWrite())) return;
  const id = sanitizeId(logId);
  if (!id) return;
  try {
    await updateDoc(doc(db, 'ai_chat_logs', id), { resolved: resolved !== false });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'ai_chat_logs/' + id);
  }
}

window.__VRE_FIREBASE__ = {
  signOut: () => fbSignOut(auth),
  signInWithEmail: signInWithEmailHelper,
  setUnitStatus: saveUnitStatus,
  saveUnitOverride,
  addUnit: addUnitToCloud,
  deleteUnit: deleteUnitInCloud,
  saveProjectOverride: saveProjectOverrideToCloud,
  savePaymentPlan: savePaymentPlanToCloud,
  deletePaymentPlan: deletePaymentPlanInCloud,
  saveOperator: saveOperatorToCloud,
  deleteOperator: deleteOperatorInCloud,
  saveCombination: saveCombinationToCloud,
  deleteCombination: deleteCombinationInCloud,
  saveBrainRule: saveBrainRuleToCloud,
  deleteBrainRule: deleteBrainRuleInCloud,
  saveBrainQa: saveBrainQaToCloud,
  deleteBrainQa: deleteBrainQaInCloud,
  saveBrainSynonym: saveBrainSynonymToCloud,
  deleteBrainSynonym: deleteBrainSynonymInCloud,
  logChatQuestion: logChatQuestionToCloud,
  listChatLogs: listChatLogsFromCloud,
  markChatLogResolved: markChatLogResolvedInCloud,
  openUsersModal: () => {
    if (usersModal) usersModal.classList.add('open');
    loadUsersIntoModal();
  },
  getRole: () => (currentProfile && currentProfile.active ? currentProfile.role : ''),
  isSignedIn: () => Boolean(currentUser),
  isSyncReady: () => firebaseSyncReady,
};
