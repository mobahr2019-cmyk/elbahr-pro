// V2 Per-Record Firestore Sync Engine for El-Bahr Pro
// - Settings/Profile/License metadata ONLY in hesabati_users/{uid} (legacy monolithic docs preserved untouched as backup)
// - Shop records stored 1-document-per-record in shops/{uid}/{collection}/{id}
// - Collections: transactions, products, parties, vaults, batches, damages, employees
// - Soft delete (deleted: true + serverTimestamp), LWW merge by updatedAt with Conflict Log, Persistent Offline Queue, Idempotent Migration

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  writeBatch
} from 'firebase/firestore';
import { getFirebaseInstances } from './firebaseSync';
import { convertCollectionMoney, createInitialState, hasShopData, MONEY_UNIT } from '../data/accountingEngine';
import { getOrCreateDeviceCode, getStoredLicenseStatus } from './licensing';

export const SYNC_COLLECTIONS = [
  'transactions',
  'products',
  'parties',
  'vaults',
  'batches',
  'damages',
  'employees',
  'repairs'
];

const QUEUE_KEY = 'hesabati_sync_queue_v2';
const TOMBSTONES_KEY = 'hesabati_sync_tombstones_v2';
const CONFLICTS_KEY = 'hesabati_sync_conflicts_v2';
const SEQ_KEY = 'hesabati_sync_seq_v2';
const DIAG_KEY = 'hesabati_sync_diag_v2';
const FAILED_KEY = 'hesabati_sync_failed_v2';
// A write that never settles must not freeze the whole queue: Firestore's client keeps a
// write pending while it cannot reach the server, and the promise never rejects.
const WRITE_TIMEOUT_MS = 20000;
const BATCH_CHUNK_SIZE = 400; // Safe below Firestore's 500-op writeBatch limit

// An explicit upload means "this device's books win": records the cloud holds that this
// device does not have are tombstoned, so a stale copy on another phone cannot come back.
// These two are never removed that way - a device that simply does not know about a
// colleague's card, or a vault created elsewhere, must not delete it.
const UPLOAD_MERGE_ONLY_COLLECTIONS = new Set(['employees', 'vaults']);

let activeUnsubs = [];
let activeSubscribedUid = null;
let flushingPromise = null;

// --- Safe LocalStorage Helpers (never alter hesabati_pro_data_v1 schema) ---
function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch { /* ignore quota */ }
}

function nextSeq() {
  const cur = Number(localStorage.getItem(SEQ_KEY) || 0) + 1;
  try { localStorage.setItem(SEQ_KEY, String(cur)); } catch { /* ignore */ }
  return cur;
}

export function toEpochMs(val) {
  if (!val) return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'object') {
    if (typeof val.toMillis === 'function') return val.toMillis();
    if (typeof val.seconds === 'number') return val.seconds * 1000 + Math.floor((val.nanoseconds || 0) / 1e6);
  }
  const parsed = Date.parse(String(val));
  return Number.isNaN(parsed) ? 0 : parsed;
}

// Fields that describe WHEN and BY WHOM a record was written, never WHAT it says.
const TRANSIENT_FIELDS = new Set(['updatedAt', 'clientUpdatedAt', 'baseUpdatedAt', 'lastEditorDeviceId']);

// Canonical form of a record payload: keys sorted, undefined and non-finite numbers
// dropped, Firestore Timestamps turned into epoch ms. Two records with the same
// content always produce the same canonical form, whatever order their keys arrived
// in. Firestore returns document fields sorted by name while a local record keeps
// insertion order, so a raw JSON.stringify comparison reports a difference for every
// single write — that was the source of the phantom conflict entries.
function canonicalPayload(value) {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.map(canonicalPayload);
  if (typeof value === 'object') {
    if (typeof value.toMillis === 'function') return value.toMillis();
    if (typeof value.seconds === 'number') {
      return value.seconds * 1000 + Math.floor((value.nanoseconds || 0) / 1e6);
    }
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (TRANSIENT_FIELDS.has(key)) continue;
      if (value[key] === undefined) continue;
      out[key] = canonicalPayload(value[key]);
    }
    return out;
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return null;
  return value;
}

// Content signature of one record. A missing `deleted` flag and an explicit
// `deleted: false` mean the same thing, so they share a signature.
export function recordSignature(record) {
  const canonical = canonicalPayload(record || {});
  if (canonical && typeof canonical === 'object' && !Array.isArray(canonical) && !canonical.deleted) {
    delete canonical.deleted;
  }
  return JSON.stringify(canonical);
}

export function recordsDiffer(a, b) {
  return recordSignature(a) !== recordSignature(b);
}

// A conflict entry is only meaningful when the two versions really say different
// things. Entries where winner and loser carry the same payload are noise.
export function isPhantomConflict(entry) {
  if (!entry || typeof entry !== 'object') return true;
  return recordSignature(entry.winner) === recordSignature(entry.loser);
}

// Two versions of one record that were both edited from the SAME cloud copy by different
// devices is the only case the engine cannot settle for the shop: whichever one it keeps,
// the other device's work disappears, and only a person can say which is right.
// Everything else it settles itself by age, and that is not the shop's business.
export function conflictNeedsAttention(entry) {
  if (!entry || typeof entry !== 'object') return false;
  const localBase = Number(entry.winner?.baseUpdatedAt || 0);
  const remoteBase = Number(entry.loser?.baseUpdatedAt || 0);
  return localBase > 0 && remoteBase > 0 && localBase === remoteBase;
}

export function conflictsNeedingAttention(list) {
  return (Array.isArray(list) ? list : []).filter(conflictNeedsAttention);
}

// One rule for "when was this record written", used everywhere a record's age is
// compared: the client stamp wins, the server stamp is the fallback. Mixing the two
// orders made a normal edit from another device look concurrent.
function recordTimestamp(data) {
  return Number(data?.clientUpdatedAt) || toEpochMs(data?.updatedAt) || 0;
}

function cleanForFirestore(obj) {
  return JSON.parse(JSON.stringify(obj));
}

// --- Tombstones (Delete-Wins Guard) ---
// What the shop can be told about sync, in its own words.
export function readSyncDiag() {
  try {
    const raw = localStorage.getItem(DIAG_KEY);
    return raw ? JSON.parse(raw) : { lastSuccessAt: 0, lastErrorAt: 0, lastError: '', pending: 0 };
  } catch {
    return { lastSuccessAt: 0, lastErrorAt: 0, lastError: '', pending: 0 };
  }
}

function writeSyncDiag(patch) {
  try {
    const next = { ...readSyncDiag(), ...patch };
    localStorage.setItem(DIAG_KEY, JSON.stringify(next));
  } catch {
    /* storage blocked: the badge simply keeps its last text */
  }
}

// A queued record that arrives after the cloud already moved on is not an error and not a
// conflict: it is simply out of date. It is dropped quietly, with a line in the diagnostics
// so the shop can still see that it happened.
function noteStaleUpload(col, id, remoteTs, localTs) {
  try {
    const diag = readSyncDiag();
    writeSyncDiag({
      lastStaleAt: Date.now(),
      staleSkips: Number(diag.staleSkips || 0) + 1,
      lastStaleRecord: `${col}/${id}`
    });
  } catch {
    /* diagnostics are best-effort */
  }
}

// A record the server refuses outright is set aside, with its reason, instead of holding
// every later write hostage. Nothing is thrown away: the record sits here for a retry.
export function getFailedSyncItems() {
  try {
    const raw = localStorage.getItem(FAILED_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function rememberFailedItem(item, reason) {
  try {
    const list = getFailedSyncItems().filter((entry) => !(entry.col === item.col && entry.id === item.id));
    list.unshift({
      col: item.col,
      id: item.id,
      op: item.op,
      reason,
      failedAt: Date.now(),
      payload: item.payload
    });
    localStorage.setItem(FAILED_KEY, JSON.stringify(list.slice(0, 50)));
  } catch {
    /* storage blocked: the queue still moves on */
  }
}

// Once the cause is fixed, the set-aside records go back in the queue as they were.
export function retryFailedSyncItems(uid) {
  const list = getFailedSyncItems();
  if (!uid || list.length === 0) return 0;
  enqueueMutations(
    uid,
    list.map((entry) => ({ op: entry.op, col: entry.col, id: entry.id, payload: entry.payload, clientUpdatedAt: Date.now() }))
  );
  clearFailedSyncItems();
  return list.length;
}

export function clearFailedSyncItems() {
  try {
    localStorage.removeItem(FAILED_KEY);
  } catch {
    /* ignore */
  }
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error(label || 'timeout');
      err.code = 'sync-timeout';
      reject(err);
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export function getTombstones() {
  return readJson(TOMBSTONES_KEY, {});
}

export function isTombstoned(col, id) {
  const all = getTombstones();
  return Boolean(all[col]?.[id]?.deleted);
}

export function markTombstone(col, id, updatedAt = Date.now()) {
  const all = getTombstones();
  if (!all[col]) all[col] = {};
  const prev = all[col][id];
  all[col][id] = {
    id,
    deleted: true,
    updatedAt: Math.max(Number(prev?.updatedAt) || 0, Number(updatedAt) || Date.now())
  };
  writeJson(TOMBSTONES_KEY, all);
  return all;
}

// --- Conflicts Log (Archived older versions for Owner review — local + cloud mirrored) ---
// Every conflict entry written before this build first ran came out of the old
// order-sensitive comparison, which logged conflicts between two copies of the same
// content. Those entries are noise even when their values have since drifted apart,
// so the log starts clean from this cutover and only honest conflicts accumulate.
const CONFLICT_EPOCH_KEY = 'hesabati_conflicts_epoch_v3';

function conflictCutover() {
  try {
    const stored = Number(localStorage.getItem(CONFLICT_EPOCH_KEY) || 0);
    if (stored > 0) return stored;
    const now = Date.now();
    localStorage.setItem(CONFLICT_EPOCH_KEY, String(now));
    return now;
  } catch {
    return 0;
  }
}

function conflictTimestamp(entry) {
  const parsed = Date.parse(String(entry?.detectedAt || ''));
  return Number.isNaN(parsed) ? 0 : parsed;
}

// A minute of slack: the cutover is stamped at load, and a conflict logged in that
// same second is a real one from this build, not leftover noise.
const CONFLICT_CUTOVER_GRACE_MS = 60 * 1000;

export function isStaleConflict(entry, cutover = conflictCutover()) {
  return conflictTimestamp(entry) < cutover - CONFLICT_CUTOVER_GRACE_MS;
}

function conflictIsNoise(entry, cutover) {
  return isPhantomConflict(entry) || isStaleConflict(entry, cutover);
}

export function getConflicts() {
  const list = readJson(CONFLICTS_KEY, []);
  if (!Array.isArray(list) || list.length === 0) return [];
  const cutover = conflictCutover();
  const clean = list.filter((entry) => !conflictIsNoise(entry, cutover));
  if (clean.length !== list.length) writeJson(CONFLICTS_KEY, clean);
  return clean;
}

export function addConflictEntry(entry, uid = null) {
  if (isPhantomConflict(entry)) return getConflicts();
  const list = getConflicts();
  const winSig = recordSignature(entry.winner);
  const loseSig = recordSignature(entry.loser);
  const dup = list.some(
    (c) =>
      c.col === entry.col &&
      c.recordId === entry.recordId &&
      recordSignature(c.winner) === winSig &&
      recordSignature(c.loser) === loseSig
  );
  if (dup) return list;
  const next = [entry, ...list].slice(0, 50);
  writeJson(CONFLICTS_KEY, next);
  if (uid) {
    try {
      const { db } = getFirebaseInstances();
      setDoc(
        doc(db, 'shops', uid, 'conflicts', entry.id),
        { ...cleanForFirestore(entry), resolved: false, updatedAt: serverTimestamp() },
        { merge: true }
      ).catch(() => {});
    } catch { /* ignore */ }
  }
  return next;
}

export function dismissConflictEntry(conflictId, uid = null) {
  const next = getConflicts().filter((c) => c.id !== conflictId);
  writeJson(CONFLICTS_KEY, next);
  if (uid) {
    try {
      const { db } = getFirebaseInstances();
      setDoc(
        doc(db, 'shops', uid, 'conflicts', conflictId),
        { resolved: true, updatedAt: serverTimestamp() },
        { merge: true }
      ).catch(() => {});
    } catch { /* ignore */ }
  }
  return next;
}

export function mergeRemoteConflicts(remoteConflicts, uid = null) {
  const local = getConflicts();
  const map = new Map(local.map((c) => [c.id, c]));
  const phantomIds = [];
  const cutover = conflictCutover();
  for (const rc of remoteConflicts || []) {
    if (!rc || !rc.id) continue;
    const noise = !rc.resolved && conflictIsNoise(rc, cutover);
    if (noise) phantomIds.push(rc.id);
    if (rc.resolved || noise) {
      map.delete(rc.id);
    } else if (!map.has(rc.id)) {
      map.set(rc.id, rc);
    }
  }
  // Retire phantom entries in the cloud too, so they stop coming back on every load
  if (uid && phantomIds.length) {
    try {
      const { db } = getFirebaseInstances();
      for (const id of phantomIds) {
        setDoc(
          doc(db, 'shops', uid, 'conflicts', id),
          { resolved: true, updatedAt: serverTimestamp() },
          { merge: true }
        ).catch(() => {});
      }
    } catch { /* ignore */ }
  }
  const merged = Array.from(map.values())
    .sort((a, b) => String(b.detectedAt || '').localeCompare(String(a.detectedAt || '')))
    .slice(0, 50);
  writeJson(CONFLICTS_KEY, merged);
  return merged;
}

// Remove conflict documents that the old comparison produced, so a shop does not keep
// dead rows in Firestore for ever. Runs once per load and only touches entries that are
// resolved, phantom, or older than this build's cutover.
export async function purgeNoiseConflicts(uid) {
  if (!uid) return { deleted: 0 };
  try {
    const { db } = getFirebaseInstances();
    const cutover = conflictCutover();
    const snap = await getDocs(collection(db, 'shops', uid, 'conflicts'));
    let deleted = 0;
    for (const docSnap of snap.docs) {
      const data = { ...docSnap.data(), id: docSnap.id };
      const noise = Boolean(data.resolved) || conflictIsNoise(data, cutover);
      if (!noise) continue;
      await deleteDoc(doc(db, 'shops', uid, 'conflicts', docSnap.id));
      deleted += 1;
    }
    return { deleted };
  } catch {
    return { deleted: 0 };
  }
}

export function clearAllConflicts() {
  writeJson(CONFLICTS_KEY, []);
  return [];
}

// --- Persistent Offline Queue ---
export function getSyncQueue(uid = null) {
  const q = readJson(QUEUE_KEY, []);
  if (!uid) return q;
  return q.filter((item) => item.uid === uid);
}

export function enqueueMutations(uid, mutations) {
  if (!uid || !Array.isArray(mutations) || mutations.length === 0) return getSyncQueue(uid);
  const queue = readJson(QUEUE_KEY, []);
  const byKey = new Map(queue.map((item) => [item.queueKey, item]));

  for (const m of mutations) {
    const queueKey = m.op === 'meta' ? `${uid}:meta:settings` : `${uid}:${m.col}:${m.id}`;
    const existing = byKey.get(queueKey);
    const seq = existing ? existing.seq : nextSeq();
    byKey.set(queueKey, {
      queueKey,
      seq,
      uid,
      op: m.op, // 'upsert' | 'delete' | 'meta'
      col: m.col || null,
      id: m.id || null,
      payload: cleanForFirestore(m.payload),
      clientUpdatedAt: m.clientUpdatedAt || Date.now(),
      enqueuedAt: existing?.enqueuedAt || Date.now()
    });
  }

  const nextQueue = Array.from(byKey.values()).sort((a, b) => a.seq - b.seq);
  writeJson(QUEUE_KEY, nextQueue);
  return nextQueue.filter((item) => item.uid === uid);
}

export function removeQueuedItem(queueKey) {
  const queue = readJson(QUEUE_KEY, []);
  const next = queue.filter((item) => item.queueKey !== queueKey);
  writeJson(QUEUE_KEY, next);
  return next;
}

export function hasPendingQueueForRecord(uid, col, id) {
  const key = `${uid}:${col}:${id}`;
  return readJson(QUEUE_KEY, []).some((item) => item.queueKey === key);
}

// --- Per-Record Diff Extractor (Guarantees ONLY touched records are ever written!) ---
export function extractRecordMutations(prevState, nextState) {
  const deviceId = getOrCreateDeviceCode();
  const now = Date.now();
  const mutations = [];
  const stampedNext = { ...nextState };

  for (const col of SYNC_COLLECTIONS) {
    const prevArr = Array.isArray(prevState?.[col]) ? prevState[col] : [];
    const nextArr = Array.isArray(nextState?.[col]) ? nextState[col] : [];
    const prevMap = new Map(prevArr.map((r) => [r.id, r]));
    const nextMap = new Map(nextArr.map((r) => [r.id, r]));

    const updatedArr = nextArr.map((rec) => {
      const oldRec = prevMap.get(rec.id);
      if (!oldRec) {
        // Brand-new record
        const stamped = {
          ...rec,
          createdAt: rec.createdAt || new Date(now).toISOString(),
          updatedAt: rec.updatedAt || now,
          baseUpdatedAt: 0,
          deleted: false,
          lastEditorDeviceId: deviceId
        };
        mutations.push({
          op: 'upsert',
          col,
          id: stamped.id,
          payload: stamped,
          clientUpdatedAt: stamped.updatedAt
        });
        return stamped;
      }
      if (recordsDiffer(oldRec, rec)) {
        // Modified record
        const stamped = {
          ...rec,
          createdAt: rec.createdAt || oldRec.createdAt || new Date(now).toISOString(),
          baseUpdatedAt: Number(oldRec.updatedAt) || 0,
          updatedAt: now,
          deleted: false,
          lastEditorDeviceId: deviceId
        };
        mutations.push({
          op: 'upsert',
          col,
          id: stamped.id,
          payload: stamped,
          clientUpdatedAt: stamped.updatedAt
        });
        return stamped;
      }
      return rec;
    });

    // Soft-deleted records (present in prev, absent in next) -> deleted: true, NEVER hard-deleted in Firestore!
    for (const oldRec of prevArr) {
      if (!nextMap.has(oldRec.id)) {
        const deletedRec = {
          ...oldRec,
          createdAt: oldRec.createdAt || new Date(now).toISOString(),
          baseUpdatedAt: Number(oldRec.updatedAt) || 0,
          updatedAt: now,
          deleted: true,
          lastEditorDeviceId: deviceId
        };
        markTombstone(col, oldRec.id, now);
        mutations.push({
          op: 'delete',
          col,
          id: oldRec.id,
          payload: deletedRec,
          clientUpdatedAt: now
        });
      }
    }

    stampedNext[col] = updatedArr;
  }

  // Settings / Shop metadata changes ONLY (tiny doc — NEVER includes shop arrays!)
  if (JSON.stringify(prevState?.settings || {}) !== JSON.stringify(nextState?.settings || {})) {
    mutations.push({
      op: 'meta',
      payload: {
        settings: nextState.settings,
        shopName: nextState.settings?.shopName || 'محلي'
      },
      clientUpdatedAt: now
    });
  }

  return { stampedNext, mutations };
}

// --- Write Metadata Safely (Preserves Legacy hesabati_users/{uid} Monolithic Backup Untouched!) ---
async function writeMetaSafe(db, uid, metaPayload, clientUpdatedAt, isLegacyPreserved) {
  const licStatus = getStoredLicenseStatus();
  // Every field here must be a real value: Firestore refuses a document holding undefined,
  // and one refused document used to stall every write behind it.
  const licenseInfo = licStatus?.license
    ? cleanForFirestore({
        deviceCode: licStatus.deviceCode,
        durationId: licStatus.license.durationId || licStatus.license.plan || '',
        expiresAt: licStatus.license.expiresAt || 0
      })
    : null;

  const shopMetaRef = doc(db, 'shops', uid);
  await setDoc(
    shopMetaRef,
    cleanForFirestore({
      migratedV2: true,
      shopName: metaPayload.shopName || metaPayload.settings?.shopName || 'محلي',
      settings: metaPayload.settings || {},
      moneyUnit: MONEY_UNIT,
      license: licenseInfo,
      updatedAt: serverTimestamp(),
      clientUpdatedAt: clientUpdatedAt || Date.now()
    }),
    { merge: true }
  );

  // Only update hesabati_users/{uid} with settings/name/license when it is NOT a legacy monolithic backup!
  if (!isLegacyPreserved) {
    const userDocRef = doc(db, 'hesabati_users', uid);
    await setDoc(
      userDocRef,
      {
        migratedV2: true,
        shopName: metaPayload.shopName || metaPayload.settings?.shopName || 'محلي',
        settings: cleanForFirestore(metaPayload.settings || {}),
        moneyUnit: MONEY_UNIT,
        license: licenseInfo,
        updatedAt: serverTimestamp(),
        clientUpdatedAt: clientUpdatedAt || Date.now()
      },
      { merge: true }
    );
  }
}

// Check if hesabati_users/{uid} holds legacy V1 monolithic arrays (must NEVER be touched/overwritten!)
async function detectLegacyBackupDoc(db, uid) {
  try {
    const snap = await getDoc(doc(db, 'hesabati_users', uid));
    if (!snap.exists()) return { exists: false, isLegacyMonolithic: false, data: null };
    const data = snap.data();
    const isLegacyMonolithic =
      Array.isArray(data.transactions) ||
      Array.isArray(data.products) ||
      Array.isArray(data.parties) ||
      Array.isArray(data.vaults);
    return { exists: true, isLegacyMonolithic, data };
  } catch {
    return { exists: false, isLegacyMonolithic: false, data: null };
  }
}

// --- Flush Persistent Offline Queue Strictly In Order (Single-Flight, Idempotent, Delete-Wins & Conflict-Aware) ---
export async function flushSyncQueue(uid, onStatus, options = {}) {
  if (!uid) return { flushed: 0, remaining: 0, conflicts: [] };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const pendingCount = getSyncQueue(uid).length;
    onStatus?.({
      state: 'offline',
      label: pendingCount > 0 ? `أوفلاين (${pendingCount} بالانتظار)` : 'أوفلاين'
    });
    return { flushed: 0, remaining: pendingCount, conflicts: [] };
  }

  if (flushingPromise) return flushingPromise;

  flushingPromise = (async () => {
    const { db } = getFirebaseInstances();
    const items = getSyncQueue(uid);
    if (items.length === 0) return { flushed: 0, remaining: 0, conflicts: [] };

    let legacyFlag = options.isLegacyPreserved ?? null;
    if (legacyFlag === null) {
      const legacyCheck = await detectLegacyBackupDoc(db, uid);
      legacyFlag = legacyCheck.isLegacyMonolithic;
    }

    let flushed = 0;
    let adopted = 0;
    const detectedConflicts = [];
    onStatus?.({ state: 'connecting', label: `جاري رفع ${items.length} تعديل...` });

    for (const item of items) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) break;
      try {
        if (item.op === 'meta') {
          await withTimeout(
            writeMetaSafe(db, uid, item.payload, item.clientUpdatedAt, legacyFlag),
            WRITE_TIMEOUT_MS,
            'meta'
          );
        } else {
          // Local delete-wins safeguard
          if (item.op === 'upsert' && isTombstoned(item.col, item.id)) {
            removeQueuedItem(item.queueKey);
            continue;
          }

          const ref = doc(db, 'shops', uid, item.col, item.id);

          // Every write is checked against the cloud copy first. A queued record can wait
          // for hours on a phone that was offline, and by the time it flushes the cloud may
          // already hold a newer version written elsewhere. A record only lands on top of
          // the cloud when it is genuinely newer; otherwise the cloud copy survives, this
          // device takes it, and nothing is logged as a conflict - there was no contest,
          // one side was simply out of date.
          if (item.op === 'upsert') {
            const existingSnap = await getDoc(ref);
            if (existingSnap.exists()) {
              const remote = existingSnap.data({ serverTimestamps: 'estimate' });
              const remoteTs = recordTimestamp(remote);
              const localTs = Number(item.clientUpdatedAt) || 0;

              // Remote deleted -> Delete-Wins! Do NOT resurrect from older offline device!
              if (remote.deleted === true) {
                markTombstone(item.col, item.id, remoteTs);
                removeQueuedItem(item.queueKey);
                options.onRemoteDeleteWins?.(item.col, item.id);
                continue;
              }

              const differs = recordsDiffer(remote, item.payload);

              // The cloud holds something newer than this queued copy: write nothing, keep
              // the cloud version, and adopt it here.
              if (differs && remoteTs > localTs) {
                noteStaleUpload(item.col, item.id, remoteTs, localTs);
                removeQueuedItem(item.queueKey);
                adopted += 1;
                options.onRemoteNewerWins?.(item.col, item.id, { ...remote, id: item.id, updatedAt: remoteTs });
                continue;
              }

              // This device is genuinely newer (or the same age). A concurrent edit from
              // another device is archived before it is overwritten.
              const differentDevice = Boolean(
                remote.lastEditorDeviceId &&
                item.payload?.lastEditorDeviceId &&
                remote.lastEditorDeviceId !== item.payload.lastEditorDeviceId
              );
              const neitherBasedOnOther =
                Number(item.payload?.baseUpdatedAt || 0) !== remoteTs &&
                Number(remote.baseUpdatedAt || 0) !== localTs;

              if (differs && remoteTs <= localTs && differentDevice && neitherBasedOnOther) {
                const conflict = {
                  id: `conf_${item.col}_${item.id}_${localTs}_${remoteTs}`,
                  col: item.col,
                  recordId: item.id,
                  detectedAt: new Date().toISOString(),
                  winnerSide: 'local',
                  winnerUpdatedAt: localTs,
                  loserUpdatedAt: remoteTs,
                  winner: { ...item.payload, id: item.id, updatedAt: localTs, deleted: false },
                  loser: { ...remote, id: item.id, updatedAt: remoteTs, deleted: false }
                };
                addConflictEntry(conflict, uid);
                detectedConflicts.push(conflict);
                options.onConflict?.(conflict);
              }
            }
          }

          const docBody = {
            ...cleanForFirestore(item.payload),
            id: item.id,
            deleted: item.op === 'delete' ? true : Boolean(item.payload?.deleted),
            moneyUnit: MONEY_UNIT,
            updatedAt: serverTimestamp(),
            clientUpdatedAt: item.clientUpdatedAt || Date.now()
          };
          await withTimeout(setDoc(ref, docBody, { merge: true }), WRITE_TIMEOUT_MS, item.col);
        }
        removeQueuedItem(item.queueKey);
        flushed += 1;
        writeSyncDiag({ lastSuccessAt: Date.now(), pending: getSyncQueue(uid).length, lastError: '' });
      } catch (err) {
        const reason =
          err?.code === 'sync-timeout'
            ? 'مفيش اتصال بالسحابة — الرفع واقف ومحاولة تانية بتحصل'
            : err?.code === 'permission-denied'
              ? 'السحابة رفضت الكتابة (صلاحيات الحساب)'
              : err?.code === 'unauthenticated'
                ? 'الحساب محتاج تسجيل دخول تاني للسحابة'
                : err?.code === 'resource-exhausted'
                  ? 'حد الاستخدام اليومي للسحابة اتعدى'
                  : `خطأ في المزامنة: ${err?.code || err?.message || 'غير معروف'}`;

        // A record the server calls invalid is set aside so the queue can carry on; every
        // other failure (no connection, refused permission) is worth retrying later, so the
        // flush stops and the queue keeps its place.
        const refused = err?.code === 'invalid-argument';
        if (refused) {
          rememberFailedItem(item, `${reason} — ${err?.message || ''}`.trim());
          removeQueuedItem(item.queueKey);
          writeSyncDiag({
            lastErrorAt: Date.now(),
            lastError: `${reason} (${item.col}/${item.id})`,
            pending: getSyncQueue(uid).length
          });
          continue;
        }

        const remaining = getSyncQueue(uid).length;
        writeSyncDiag({ lastErrorAt: Date.now(), lastError: reason, pending: remaining });
        onStatus?.({ state: 'error', label: `محفوظ محلياً (${remaining} بالانتظار)` });
        return { flushed, adopted, remaining, conflicts: detectedConflicts, error: err };
      }
    }

    const remaining = getSyncQueue(uid).length;
    if (remaining === 0) {
      const t = new Date();
      const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
      onStatus?.({ state: 'synced', label: `متزامن أونلاين ${hhmm}` });
    } else {
      onStatus?.({ state: 'offline', label: `محفوظ محلياً (${remaining} بالانتظار)` });
    }
    return { flushed, adopted, remaining, conflicts: detectedConflicts };
  })();

  try {
    return await flushingPromise;
  } finally {
    flushingPromise = null;
  }
}

// --- Fetch Remote Shop Snapshot (V2 Subcollections first, fallback read-only to Legacy V1 doc) ---
export async function fetchRemoteShopForLogin(uid) {
  const { db } = getFirebaseInstances();
  const shopDocSnap = await getDoc(doc(db, 'shops', uid));
  const shopMeta = shopDocSnap.exists() ? shopDocSnap.data() : null;

  // Check if V2 subcollections have any data
  let hasV2Subdocs = false;
  if (shopMeta?.migratedV2) {
    hasV2Subdocs = true;
  } else {
    // A shop can hold nothing but customers, or nothing but damages. Probe every
    // synced collection, otherwise such a shop looks empty and its cloud copy is
    // skipped on login.
    for (const col of SYNC_COLLECTIONS) {
      const probe = await getDocs(query(collection(db, 'shops', uid, col), limit(1)));
      if (!probe.empty) {
        hasV2Subdocs = true;
        break;
      }
    }
  }

  if (hasV2Subdocs) {
    const base = createInitialState();
    const assembled = {
      ...base,
      settings: { ...base.settings, ...(shopMeta?.settings || {}) },
      updatedAt: toEpochMs(shopMeta?.updatedAt) || Number(shopMeta?.clientUpdatedAt) || 0
    };

    let maxTs = assembled.updatedAt;
    for (const col of SYNC_COLLECTIONS) {
      const snap = await getDocs(collection(db, 'shops', uid, col));
      const activeList = [];
      snap.forEach((docSnap) => {
        const rawData = docSnap.data({ serverTimestamps: 'estimate' });
        const d = rawData.moneyUnit !== MONEY_UNIT
          ? convertCollectionMoney(col, [rawData], 'toMinor')[0]
          : rawData;
        const ts = recordTimestamp(d);
        if (ts > maxTs) maxTs = ts;
        if (d.deleted) {
          markTombstone(col, docSnap.id, ts);
        } else {
          activeList.push({ ...d, id: docSnap.id, updatedAt: ts, deleted: false });
        }
      });
      if (col === 'transactions' || col === 'damages' || col === 'batches') {
        activeList.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      }
      if (activeList.length > 0 || (col !== 'vaults' && col !== 'employees')) {
        assembled[col] = activeList;
      }
    }
    assembled.updatedAt = maxTs;
    return { source: 'v2', remoteState: assembled, migratedV2: Boolean(shopMeta?.migratedV2) };
  }

  // Fallback: inspect legacy hesabati_users/{uid} READ-ONLY (never touch it!)
  const legacy = await detectLegacyBackupDoc(db, uid);
  if (legacy.exists && legacy.isLegacyMonolithic) {
    return { source: 'legacy', remoteState: legacy.data, migratedV2: false };
  }
  return { source: 'empty', remoteState: null, migratedV2: false };
}

// --- Idempotent One-Time V2 Migration (Safe Against Mid-Flight Disconnects, Zero Legacy Mutation) ---
export async function runIdempotentMigrationV2(uid, sourceState, onStatus) {
  const { db } = getFirebaseInstances();
  const shopDocRef = doc(db, 'shops', uid);
  const shopDocSnap = await getDoc(shopDocRef);
  if (shopDocSnap.exists() && shopDocSnap.data()?.migratedV2 === true) {
    return { migrated: false, reason: 'already_migrated' };
  }

  const legacyInfo = await detectLegacyBackupDoc(db, uid);

  // Determine data to migrate: prefer non-empty sourceState, else legacy backup doc (read-only!)
  let dataToMigrate = hasShopData(sourceState) ? sourceState : null;
  if (!dataToMigrate && legacyInfo.isLegacyMonolithic) {
    dataToMigrate = legacyInfo.data;
  }

  // Check if subcollections already have docs (e.g., partial migration resumed or another device migrated)
  const ops = [];
  const deviceId = getOrCreateDeviceCode();
  const now = Date.now();

  if (dataToMigrate) {
    for (const col of SYNC_COLLECTIONS) {
      const list = Array.isArray(dataToMigrate[col]) ? dataToMigrate[col] : [];
      for (const item of list) {
        if (!item?.id) continue;
        const ts = toEpochMs(item.updatedAt) || Number(item.clientUpdatedAt) || now;
        ops.push({
          ref: doc(db, 'shops', uid, col, item.id),
          data: {
            ...cleanForFirestore(item),
            id: item.id,
            createdAt: item.createdAt || new Date(ts).toISOString(),
            deleted: Boolean(item.deleted),
            moneyUnit: MONEY_UNIT,
            updatedAt: serverTimestamp(),
            clientUpdatedAt: ts,
            lastEditorDeviceId: item.lastEditorDeviceId || deviceId
          }
        });
      }
    }
  }

  onStatus?.({ state: 'connecting', label: `جاري الترحيل السحابي (${ops.length} سجل)...` });

  // Chunked idempotent writeBatch (400 docs per batch) — re-running on reconnect writes same doc IDs with ZERO duplicates!
  for (let i = 0; i < ops.length; i += BATCH_CHUNK_SIZE) {
    const chunk = ops.slice(i, i + BATCH_CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const op of chunk) {
      batch.set(op.ref, op.data, { merge: true });
    }
    await batch.commit();
  }

  // Only mark migratedV2 AFTER every single chunk succeeded!
  // NEVER modify or delete legacy monolithic hesabati_users/{uid} — leave it untouched as backup!
  const baseSettings = dataToMigrate?.settings || sourceState?.settings || createInitialState().settings;
  await writeMetaSafe(
    db,
    uid,
    { settings: baseSettings, shopName: baseSettings.shopName || 'محلي' },
    now,
    legacyInfo.isLegacyMonolithic
  );

  const t = new Date();
  const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
  onStatus?.({ state: 'synced', label: `متزامن أونلاين ${hhmm}` });
  return { migrated: true, count: ops.length, legacyPreserved: legacyInfo.isLegacyMonolithic };
}

// --- Upload Full Local State Record-by-Record (used when user chooses "رفع بيانات الجهاز للسحابة" or new cloud registration) ---
export async function uploadLocalStateToV2(uid, localState, onStatus) {
  const { db } = getFirebaseInstances();
  const legacyInfo = await detectLegacyBackupDoc(db, uid);
  const deviceId = getOrCreateDeviceCode();
  const now = Date.now();
  const ops = [];

  for (const col of SYNC_COLLECTIONS) {
    const list = Array.isArray(localState?.[col]) ? localState[col] : [];
    for (const item of list) {
      if (!item?.id) continue;
      // Never stamp a missing timestamp with "now": an untouched record would then outrank
      // a real one on another phone, which is how an empty vault once beat a vault holding
      // a sale. Fall back to the record's own creation time, then to zero.
      const ts = toEpochMs(item.updatedAt) || toEpochMs(item.createdAt) || 0;
      ops.push({
        ref: doc(db, 'shops', uid, col, item.id),
        data: {
          ...cleanForFirestore(item),
          id: item.id,
          createdAt: item.createdAt || new Date(ts).toISOString(),
          deleted: false,
          moneyUnit: MONEY_UNIT,
          updatedAt: serverTimestamp(),
          clientUpdatedAt: ts,
          lastEditorDeviceId: item.lastEditorDeviceId || deviceId
        }
      });
    }
  }

  // Tombstone what the cloud has and this device does not, so an explicit upload cannot be
  // undone by a stale copy on another phone.
  for (const col of SYNC_COLLECTIONS) {
    if (UPLOAD_MERGE_ONLY_COLLECTIONS.has(col)) continue;
    const list = Array.isArray(localState?.[col]) ? localState[col] : [];
    const localIds = new Set(list.map((item) => item?.id).filter(Boolean));
    let snap;
    try {
      snap = await getDocs(collection(db, 'shops', uid, col));
    } catch {
      continue; // offline: the next sync pass will reconcile
    }
    snap.forEach((docSnap) => {
      const data = docSnap.data() || {};
      if (localIds.has(docSnap.id) || data.deleted === true) return;
      ops.push({
        ref: doc(db, 'shops', uid, col, docSnap.id),
        data: {
          ...data,
          id: docSnap.id,
          deleted: true,
          moneyUnit: MONEY_UNIT,
          updatedAt: serverTimestamp(),
          clientUpdatedAt: now,
          lastEditorDeviceId: deviceId
        }
      });
    });
  }

  onStatus?.({ state: 'connecting', label: `جاري رفع ${ops.length} سجل للسحابة...` });
  for (let i = 0; i < ops.length; i += BATCH_CHUNK_SIZE) {
    const chunk = ops.slice(i, i + BATCH_CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const op of chunk) {
      batch.set(op.ref, op.data, { merge: true });
    }
    await batch.commit();
  }

  await writeMetaSafe(
    db,
    uid,
    { settings: localState.settings, shopName: localState.settings?.shopName || 'محلي' },
    now,
    legacyInfo.isLegacyMonolithic
  );

  const t = new Date();
  const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
  onStatus?.({ state: 'synced', label: `متزامن أونلاين ${hhmm}` });
  return { uploaded: ops.length };
}

// --- Pure ID-Keyed Merger with Delete-Wins & Conflict Archiving ---
export function mergeRemoteCollection(col, localArr, remoteDocs, uid, myDeviceId) {
  const localMap = new Map((localArr || []).map((r) => [r.id, r]));
  const resultMap = new Map(localMap);
  const newConflicts = [];
  let changed = false;

  for (const rawDoc of remoteDocs) {
    // Documents written before the piastre switch have no unit stamp and hold pounds.
    // Convert them as they arrive, once; anything already stamped is left alone.
    const remoteRaw = rawDoc && rawDoc.moneyUnit !== MONEY_UNIT
      ? convertCollectionMoney(col, [rawDoc], 'toMinor')[0]
      : rawDoc;
    const id = remoteRaw.id;
    const remoteTs = Number(remoteRaw.clientUpdatedAt) || toEpochMs(remoteRaw.updatedAt) || 0;
    const remote = { ...remoteRaw, id, updatedAt: remoteTs };
    const local = localMap.get(id);

    // 1. Delete-Wins Rule: deleted: true ALWAYS stays deleted across all devices and never resurrects!
    if (remote.deleted === true) {
      markTombstone(col, id, remoteTs);
      if (resultMap.has(id)) {
        resultMap.delete(id);
        changed = true;
      }
      continue;
    }

    if (isTombstoned(col, id)) {
      // Local knows this record is deleted — ignore stale remote non-deleted copy!
      continue;
    }

    // 2. Brand-new remote record not present locally -> add cleanly!
    if (!local) {
      resultMap.set(id, { ...remote, deleted: false });
      changed = true;
      continue;
    }

    // 3. Same ID exists locally & remotely -> check if content differs
    if (!recordsDiffer(local, remote)) {
      // Update timestamp if remote serverTimestamp resolved newer
      if (remoteTs > (Number(local.updatedAt) || 0)) {
        resultMap.set(id, { ...local, updatedAt: remoteTs });
        changed = true;
      }
      continue;
    }

    // 4. Content differs on same ID -> check if concurrent multi-device conflict!
    const localTs = Number(local.updatedAt) || 0;
    const differentEditors = Boolean(
      remote.lastEditorDeviceId &&
      local.lastEditorDeviceId &&
      remote.lastEditorDeviceId !== local.lastEditorDeviceId
    );
    const neitherBasedOnOther =
      Number(remote.baseUpdatedAt || 0) !== localTs &&
      Number(local.baseUpdatedAt || 0) !== remoteTs;
    // A conflict is two devices writing the same record. Our own write still sitting
    // in the queue is not one: its snapshot arrives before the acknowledgement, so the
    // remote copy is an older version of the same record, written by this very device.
    // Counting that logged a phantom entry for every quick edit and for every movement
    // stamped by a day close.
    const isTrueConflict = differentEditors && neitherBasedOnOther;

    if (remoteTs >= localTs) {
      // Remote is newer (or tie) -> remote wins
      if (isTrueConflict) {
        const conflict = {
          id: `conf_${col}_${id}_${remoteTs}_${localTs}`,
          col,
          recordId: id,
          detectedAt: new Date().toISOString(),
          winnerSide: 'remote',
          winnerUpdatedAt: remoteTs,
          loserUpdatedAt: localTs,
          winner: { ...remote, deleted: false },
          loser: { ...local, deleted: false }
        };
        addConflictEntry(conflict, uid);
        newConflicts.push(conflict);
      }
      resultMap.set(id, { ...remote, deleted: false });
      changed = true;
    } else {
      // Local is newer -> local wins, archive older remote version in Conflict Log!
      if (isTrueConflict || (localTs > remoteTs && remote.lastEditorDeviceId !== myDeviceId)) {
        const conflict = {
          id: `conf_${col}_${id}_${localTs}_${remoteTs}`,
          col,
          recordId: id,
          detectedAt: new Date().toISOString(),
          winnerSide: 'local',
          winnerUpdatedAt: localTs,
          loserUpdatedAt: remoteTs,
          winner: { ...local, deleted: false },
          loser: { ...remote, deleted: false }
        };
        addConflictEntry(conflict, uid);
        newConflicts.push(conflict);
      }
      // Keep local in resultMap
    }
  }

  let mergedList = Array.from(resultMap.values());
  if (col === 'transactions' || col === 'damages' || col === 'batches') {
    mergedList.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }

  return { mergedList, changed, newConflicts };
}

// --- Real-Time Per-Collection Subscriptions (onSnapshot for every collection + metadata doc) ---
export function stopShopSyncV2() {
  for (const unsub of activeUnsubs) {
    try { unsub(); } catch { /* ignore */ }
  }
  activeUnsubs = [];
  activeSubscribedUid = null;
}

export function subscribeShopV2(uid, { onCollectionSnapshot, onMetaSnapshot, onConflictsSnapshot, onStatus }) {
  if (activeSubscribedUid === uid && activeUnsubs.length > 0) return;
  stopShopSyncV2();
  if (!uid) {
    onStatus?.({ state: 'offline', label: 'محلي فقط' });
    return;
  }

  const { db } = getFirebaseInstances();
  activeSubscribedUid = uid;
  onStatus?.({ state: 'connecting', label: 'جاري المزامنة...' });

  const markSynced = () => {
    const pending = getSyncQueue(uid).length;
    if (pending > 0) {
      onStatus?.({ state: 'connecting', label: `جاري المزامنة (${pending} بالانتظار)...` });
      return;
    }
    const t = new Date();
    const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
    onStatus?.({ state: 'synced', label: `متزامن أونلاين ${hhmm}` });
  };

  // Subscribe to lightweight metadata doc shops/{uid}
  const metaUnsub = onSnapshot(
    doc(db, 'shops', uid),
    (snap) => {
      if (snap.exists()) {
        const d = snap.data({ serverTimestamps: 'estimate' });
        onMetaSnapshot?.({
          settings: d.settings,
          moneyUnit: d.moneyUnit,
          migratedV2: Boolean(d.migratedV2),
          updatedAt: recordTimestamp(d)
        });
      }
      markSynced();
    },
    (err) => {
      const pending = getSyncQueue(uid).length;
      onStatus?.({
        state: 'error',
        label: pending > 0 ? `محفوظ محلياً (${pending} بالانتظار)` : `غير متصل (${err.code || 'offline'})`
      });
    }
  );
  activeUnsubs.push(metaUnsub);

  // Subscribe to EVERY subcollection independently under shops/{uid}/{col}
  for (const col of SYNC_COLLECTIONS) {
    const colRef = collection(db, 'shops', uid, col);
    const unsub = onSnapshot(
      colRef,
      (querySnap) => {
        const docs = [];
        querySnap.forEach((docSnap) => {
          const data = docSnap.data({ serverTimestamps: 'estimate' });
          docs.push({ ...data, id: docSnap.id });
        });
        onCollectionSnapshot?.(col, docs);
        markSynced();
      },
      (err) => {
        const pending = getSyncQueue(uid).length;
        onStatus?.({
          state: 'error',
          label: pending > 0 ? `محفوظ محلياً (${pending} بالانتظار)` : `غير متصل (${err.code || 'offline'})`
        });
      }
    );
    activeUnsubs.push(unsub);
  }

  // Subscribe to Owner Conflict Log subcollection shops/{uid}/conflicts
  const confUnsub = onSnapshot(
    collection(db, 'shops', uid, 'conflicts'),
    (qSnap) => {
      const remoteConfs = [];
      qSnap.forEach((ds) => remoteConfs.push({ ...ds.data(), id: ds.id }));
      const merged = mergeRemoteConflicts(remoteConfs, uid);
      onConflictsSnapshot?.(merged);
    },
    () => {}
  );
  activeUnsubs.push(confUnsub);
}
