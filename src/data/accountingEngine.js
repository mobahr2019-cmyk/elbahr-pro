// Core Accounting Engine for Hesabati Pro (pure immutable state transitions + full integrity checks)

export const STORAGE_KEY = 'hesabati_pro_data_v1';

// A lunar year in milliseconds. Zakat on wealth needs a full hawl above the nisab.
export const HAWL_MS = 354 * 24 * 60 * 60 * 1000;

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function todayDateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function monthKeyFromDate(dateKey) {
  return String(dateKey || todayDateKey()).slice(0, 7);
}

// --- Money unit -------------------------------------------------------------
// Money is stored as integer piastres: 12.34 pounds is 1234. Integers cannot drift the
// way floats do, so a shop's totals always add up exactly. Everything the shop types is
// in pounds and is converted on the way in; everything shown is converted on the way out.
export const MONEY_UNIT = 'piastres';
const MONEY_FIELDS = {
  transactions: ['amount', 'partsCost'],
  vaults: ['balance'],
  parties: ['balance'],
  products: ['buyPrice', 'sellPrice'],
  batches: ['totalIncome', 'totalExpense', 'netProfit', 'cashSnapshot', 'banksSnapshot'],
  damages: ['totalLoss', 'buyPrice'],
  repairs: ['quotedPrice', 'partsCost', 'deposit', 'settledAmount']
};
const MONEY_SETTINGS = ['goldPricePerGram', 'monthlyGoal'];
const PRE_MIGRATION_BACKUP_KEY = 'hesabati_pre_piastres_backup_v1';

export function toMinor(pounds) {
  const num = Number(pounds);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

// The one place a number typed by a person becomes piastres. Every screen that takes a
// money amount calls this exactly once: 100 -> 10000, 12.75 -> 1275. Nothing else in the
// app multiplies a typed value again, so a value can never be converted twice.
export function moneyFromInput(value) {
  if (value === undefined || value === null) return 0;
  const cleaned = typeof value === 'string' ? value.replace(/[,\s]/g, '').trim() : value;
  if (cleaned === '') return 0;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function fromMinor(piastres) {
  const num = Number(piastres);
  if (!Number.isFinite(num)) return 0;
  return num / 100;
}

function convertMoney(value, direction) {
  if (value === undefined || value === null || value === '') return value;
  const num = Number(value);
  if (!Number.isFinite(num)) return value;
  return direction === 'toMinor' ? Math.round(num * 100) : num / 100;
}

export function convertCollectionMoney(collection, records, direction) {
  const fields = MONEY_FIELDS[collection];
  if (!fields || !Array.isArray(records)) return records;
  return records.map((record) => {
    if (!record || typeof record !== 'object') return record;
    const next = { ...record };
    for (const field of fields) {
      if (field in next) next[field] = convertMoney(next[field], direction);
    }
    if (collection === 'repairs' && Array.isArray(next.parts)) {
      next.parts = next.parts.map((part) => ({
        ...part,
        unitCost: 'unitCost' in part ? convertMoney(part.unitCost, direction) : part.unitCost,
        lineCost: 'lineCost' in part ? convertMoney(part.lineCost, direction) : part.lineCost
      }));
    }
    if (collection === 'transactions' && Array.isArray(next.items)) {
      next.items = next.items.map((item) => ({
        ...item,
        buyPrice: 'buyPrice' in item ? convertMoney(item.buyPrice, direction) : item.buyPrice,
        sellPrice: 'sellPrice' in item ? convertMoney(item.sellPrice, direction) : item.sellPrice,
        unitPrice: 'unitPrice' in item ? convertMoney(item.unitPrice, direction) : item.unitPrice,
        lineTotal: 'lineTotal' in item ? convertMoney(item.lineTotal, direction) : item.lineTotal
      }));
    }
    return next;
  });
}

// One-time, idempotent move of a whole shop to integer piastres. A state that already
// carries moneyUnit === 'piastres' is returned untouched, so running it twice is safe.
export function migrateStateToPiastres(state) {
  if (!state || typeof state !== 'object') return { state, migrated: false };
  if (state.moneyUnit === MONEY_UNIT) return { state, migrated: false };

  const next = { ...state };
  for (const collection of Object.keys(MONEY_FIELDS)) {
    if (Array.isArray(next[collection])) {
      next[collection] = convertCollectionMoney(collection, next[collection], 'toMinor');
    }
  }
  if (next.settings && typeof next.settings === 'object') {
    const settings = { ...next.settings };
    for (const field of MONEY_SETTINGS) {
      if (field in settings) settings[field] = convertMoney(settings[field], 'toMinor');
    }
    next.settings = settings;
  }
  next.moneyUnit = MONEY_UNIT;
  next.moneyMigratedAt = Date.now();
  return { state: next, migrated: true };
}

// Line prices on old movements were left in pounds when the shop moved to piastres, so
// a stored invoice line read 100x small. This converts them once, keeps its own backup,
// and is reversible the same way the piastres move is.
const ITEM_UNIT_BACKUP_KEY = 'hesabati_pre_item_unit_backup_v1';

function convertItemUnits(items, direction) {
  return (items || []).map((item) => ({
    ...item,
    unitPrice: 'unitPrice' in item ? convertMoney(item.unitPrice, direction) : item.unitPrice,
    lineTotal: 'lineTotal' in item ? convertMoney(item.lineTotal, direction) : item.lineTotal
  }));
}

export function backupBeforeItemUnitMigration(state) {
  try {
    localStorage.setItem(ITEM_UNIT_BACKUP_KEY, JSON.stringify({ at: Date.now(), state }));
    return true;
  } catch {
    return false;
  }
}

export function readPreItemUnitBackup() {
  try {
    const raw = localStorage.getItem(ITEM_UNIT_BACKUP_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function migrateItemUnits(state) {
  if (!state || typeof state !== 'object') return { state, migrated: false };
  if (state.itemsMoneyMigratedAt) return { state, migrated: false };
  const txs = Array.isArray(state.transactions) ? state.transactions : [];
  const hasLines = txs.some((t) => Array.isArray(t.items) && t.items.length > 0);
  if (!hasLines) return { state: { ...state, itemsMoneyMigratedAt: Date.now() }, migrated: false };
  const next = {
    ...state,
    transactions: txs.map((t) => (Array.isArray(t.items) && t.items.length ? { ...t, items: convertItemUnits(t.items, 'toMinor') } : t)),
    itemsMoneyMigratedAt: Date.now()
  };
  return { state: next, migrated: true };
}

export function revertItemUnitMigration(state) {
  if (!state || !state.itemsMoneyMigratedAt) return { state, reverted: false };
  const next = {
    ...state,
    transactions: (state.transactions || []).map((t) =>
      Array.isArray(t.items) && t.items.length ? { ...t, items: convertItemUnits(t.items, 'fromMinor') } : t
    )
  };
  delete next.itemsMoneyMigratedAt;
  return { state: next, reverted: true };
}

// Undo, for the case where the migration is wrong: the backup is written before the
// conversion, and this puts the shop back exactly as it was.
export function revertPiastresMigration(state) {
  if (!state || state.moneyUnit !== MONEY_UNIT) return { state, reverted: false };
  const next = { ...state };
  for (const collection of Object.keys(MONEY_FIELDS)) {
    if (Array.isArray(next[collection])) {
      next[collection] = convertCollectionMoney(collection, next[collection], 'fromMinor');
    }
  }
  if (next.settings && typeof next.settings === 'object') {
    const settings = { ...next.settings };
    for (const field of MONEY_SETTINGS) {
      if (field in settings) settings[field] = convertMoney(settings[field], 'fromMinor');
    }
    next.settings = settings;
  }
  delete next.moneyUnit;
  delete next.moneyMigratedAt;
  return { state: next, reverted: true };
}

export function backupBeforeMoneyMigration(state) {
  try {
    localStorage.setItem(PRE_MIGRATION_BACKUP_KEY, JSON.stringify({ takenAt: new Date().toISOString(), state }));
    return PRE_MIGRATION_BACKUP_KEY;
  } catch {
    return null;
  }
}

export function readPreMoneyMigrationBackup() {
  try {
    const raw = localStorage.getItem(PRE_MIGRATION_BACKUP_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function createInitialState() {
  const now = new Date().toISOString();
  return {
    version: 1,
    updatedAt: 0,
    account: null, // { username, uid, email, createdAt }
    settings: {
      shopName: 'محلي',
      ownerTitle: 'البحر برو',
      currency: 'ج.م',
      // The shop opens light unless someone has deliberately picked another theme.
      theme: 'light-clean', // 'light-clean' | 'dark-gold' | 'dark-emerald' | 'dark-ocean'
      themeChosen: false,
      hideAmounts: false,
      monthlyGoal: 25000,
      goldPricePerGram: 4100,
      lastBackupAt: 0
    },
    vaults: [
      { id: 'v_cash_main', name: 'خزنة المحل الرئيسية', type: 'cash', balance: 0, createdAt: now },
      { id: 'v_vodafone', name: 'فودافون كاش', type: 'wallet', balance: 0, createdAt: now },
      { id: 'v_bank_main', name: 'الحساب البنكي', type: 'bank', balance: 0, createdAt: now }
    ],
    products: [],
    parties: [], // customers & suppliers
    employees: [
      { id: 'emp_owner', name: 'صاحب المحل', role: 'مدير', phone: '', active: true, createdAt: now }
    ],
    transactions: [],
    damages: [],
    batches: [],
    repairs: []
  };
}

// The shop used to open dark by default. A device that never actually picked a theme should
// follow the new default once, and keep whatever it picks afterwards.
export function applyThemeDefault(state) {
  if (!state || typeof state !== 'object') return state;
  const settings = state.settings || {};
  if (settings.themeChosen === true) return state;
  if (settings.theme && settings.theme !== 'dark-gold') return state;
  return { ...state, settings: { ...settings, theme: 'light-clean' } };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialState();
    const parsed = JSON.parse(raw);
    const base = createInitialState();
    const loaded = {
      ...base,
      ...parsed,
      settings: { ...base.settings, ...(parsed.settings || {}) },
      vaults: Array.isArray(parsed.vaults) && parsed.vaults.length ? parsed.vaults : base.vaults,
      products: Array.isArray(parsed.products) ? parsed.products : [],
      parties: Array.isArray(parsed.parties) ? parsed.parties : [],
      employees: Array.isArray(parsed.employees) && parsed.employees.length ? parsed.employees : base.employees,
      transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
      damages: Array.isArray(parsed.damages) ? parsed.damages : [],
      batches: Array.isArray(parsed.batches) ? parsed.batches : [],
      repairs: Array.isArray(parsed.repairs) ? parsed.repairs : [],
      moneyUnit: parsed.moneyUnit
    };
    const wasPiastres = loaded.moneyUnit === MONEY_UNIT;
    const { state: migrated, migrated: didMigrate } = migrateStateToPiastres(loaded);
    if (didMigrate) {
      backupBeforeMoneyMigration(loaded);
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated)); } catch { /* keep going */ }
    }
    if (wasPiastres) {
      const itemResult = migrateItemUnits(migrated);
      if (itemResult.migrated) {
        backupBeforeItemUnitMigration(migrated);
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(itemResult.state)); } catch { /* keep going */ }
        return itemResult.state;
      }
      return itemResult.state;
    }
    // A shop converted just now had its line prices converted with everything else.
    return { ...migrated, itemsMoneyMigratedAt: Date.now() };
  } catch {
    return createInitialState();
  }
}

export function saveState(state, preserveUpdatedAt = false) {
  const next = preserveUpdatedAt ? { ...state } : { ...state, updatedAt: Date.now() };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch (err) {
    throw new Error('مساحة تخزين المتصفح ممتلئة — اعمل نسخة احتياطية فوراً وفضّي مساحة');
  }
  return next;
}

// Defaults that a brand-new shop ships with. A shop is only "empty" while every one
// of these is still exactly as it came out of the box.
let shopDefaultsCache = null;
function shopDefaults() {
  if (!shopDefaultsCache) {
    const base = createInitialState();
    shopDefaultsCache = {
      shopName: base.settings.shopName,
      currency: base.settings.currency,
      monthlyGoal: Number(base.settings.monthlyGoal) || 0,
      vaultIds: base.vaults.map((v) => v.id),
      vaultNames: Object.fromEntries(base.vaults.map((v) => [v.id, v.name])),
      employeeIds: base.employees.map((e) => e.id)
    };
  }
  return shopDefaultsCache;
}

// True when the shop holds anything the owner put there or changed on purpose.
// Records and money are the obvious cases; the rest are edits that leave no record
// behind (a renamed shop, a fourth vault at zero, a different currency, a monthly
// goal, an added employee). Missing any of them let a login silently replace a real
// shop with the cloud copy, so they count as data here.
export function hasShopData(state) {
  if (!state || typeof state !== 'object') return false;
  if (
    (Array.isArray(state.transactions) && state.transactions.length > 0) ||
    (Array.isArray(state.products) && state.products.length > 0) ||
    (Array.isArray(state.parties) && state.parties.length > 0) ||
    (Array.isArray(state.damages) && state.damages.length > 0) ||
    (Array.isArray(state.batches) && state.batches.length > 0)
  ) {
    return true;
  }

  const defaults = shopDefaults();

  const vaults = Array.isArray(state.vaults) ? state.vaults : [];
  if (vaults.some((v) => Number(v.balance) > 0)) return true;
  if (vaults.some((v) => !defaults.vaultIds.includes(v.id))) return true;
  if (vaults.some((v) => defaults.vaultNames[v.id] !== undefined && String(v.name || '') !== defaults.vaultNames[v.id])) {
    return true;
  }

  const settings = state.settings || {};
  if (settings.shopName && String(settings.shopName) !== defaults.shopName) return true;
  if (settings.currency && String(settings.currency) !== defaults.currency) return true;
  if (Number(settings.monthlyGoal) > 0 && Number(settings.monthlyGoal) !== defaults.monthlyGoal) return true;

  const employees = Array.isArray(state.employees) ? state.employees : [];
  if (employees.some((e) => !defaults.employeeIds.includes(e.id))) return true;

  return false;
}

export function validateBackupPayload(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'الملف غير صالح — لازم يكون ملف نسخة احتياطية بصيغة JSON من البرنامج' };
  }

  const missing = [];
  if (!raw.settings || typeof raw.settings !== 'object' || Array.isArray(raw.settings)) {
    missing.push('settings (إعدادات المحل)');
  }
  if (!Array.isArray(raw.transactions)) {
    missing.push('transactions (السجل اليومي)');
  }
  if (!Array.isArray(raw.products)) {
    missing.push('products (بضاعة المحل)');
  }
  if (!Array.isArray(raw.parties)) {
    missing.push('parties (العملاء والموردين)');
  }
  if (!Array.isArray(raw.vaults) || raw.vaults.length === 0) {
    missing.push('vaults (الخزن والبنوك)');
  }

  if (missing.length > 0) {
    return {
      valid: false,
      error: `ملف النسخة الاحتياطية ناقص أو غير مطابق! الحقول المطلوبة المفقودة: ${missing.join('، ')}`
    };
  }

  const base = createInitialState();
  const normalized = {
    ...base,
    ...raw,
    settings: { ...base.settings, ...raw.settings },
    vaults: raw.vaults,
    products: raw.products,
    parties: raw.parties,
    employees: Array.isArray(raw.employees) && raw.employees.length ? raw.employees : base.employees,
    transactions: raw.transactions,
    damages: Array.isArray(raw.damages) ? raw.damages : [],
    batches: Array.isArray(raw.batches) ? raw.batches : []
  };

  let lastTxDate = 'لا توجد حركات';
  if (normalized.transactions.length > 0) {
    const sortedDates = normalized.transactions
      .map((t) => t.dateKey || (t.createdAt ? String(t.createdAt).slice(0, 10) : ''))
      .filter(Boolean)
      .sort()
      .reverse();
    if (sortedDates[0]) lastTxDate = sortedDates[0];
  }

  return {
    valid: true,
    normalized,
    summary: {
      shopName: normalized.settings.shopName || 'محلي',
      txCount: normalized.transactions.length,
      productsCount: normalized.products.length,
      partiesCount: normalized.parties.length,
      vaultsCount: normalized.vaults.length,
      lastTxDate
    }
  };
}

// Helper: clone top-level arrays safely
function cloneCollections(state) {
  return {
    vaults: state.vaults.map((v) => ({ ...v })),
    products: state.products.map((p) => ({ ...p })),
    parties: state.parties.map((p) => ({ ...p })),
    transactions: [...state.transactions],
    damages: [...state.damages],
    repairs: [...(state.repairs || [])]
  };
}

function adjustVault(vaults, vaultId, delta, enforceNonNegative = true) {
  const idx = vaults.findIndex((v) => v.id === vaultId);
  if (idx === -1) throw new Error('الخزنة أو البنك المختار غير موجود');
  const nextBal = Number((vaults[idx].balance + delta).toFixed(2));
  if (enforceNonNegative && nextBal < -0.001) {
    throw new Error(`رصيد "${vaults[idx].name}" غير كافي! المتاح حالياً ${fromMinor(vaults[idx].balance).toLocaleString('ar-EG')} ج.م`);
  }
  // A correction may leave a vault below zero. That is a fact to show him, not a value to
  // clamp: clamping would quietly lose the difference.
  vaults[idx].balance = nextBal;
}

function adjustParty(parties, partyId, delta) {
  const idx = parties.findIndex((p) => p.id === partyId);
  // A movement can outlive its party card: the shop removed the customer but kept the
  // movements in the books. There is simply no balance left to move. Refusing here would
  // make such a movement impossible to edit or delete.
  if (idx === -1) return;
  parties[idx].balance = Number((parties[idx].balance + delta).toFixed(2));
}

function applyTransactionEffects(cols, tx, direction = 1) {
  // direction = 1 (apply), -1 (reverse for delete/edit)
  const amt = Number(tx.amount) || 0;
  const enforceGuard = direction === 1;

  switch (tx.type) {
    case 'income':
    case 'maintenance': {
      if (tx.paymentMethod === 'credit') {
        if (direction === 1 && !tx.partyId) {
          throw new Error('لازم تختار العميل في الحركة الآجلة');
        }
        if (tx.partyId) adjustParty(cols.parties, tx.partyId, amt * direction);
      } else {
        if (tx.vaultId) adjustVault(cols.vaults, tx.vaultId, amt * direction, false);
      }
      break;
    }
    case 'accessory': {
      // POS / Goods Sale
      if (Array.isArray(tx.items) && tx.items.length > 0) {
        for (const line of tx.items) {
          const pIdx = cols.products.findIndex((p) => p.id === line.productId);
          if (pIdx !== -1) {
            const p = cols.products[pIdx];
            const nextQty = p.qty - line.qty * direction;
            if (direction === 1 && nextQty < 0) {
              throw new Error(`الكمية المتاحة من "${p.name}" هي ${p.qty} فقط`);
            }
            p.qty = Math.max(0, nextQty);
            p.totalSold = Math.max(0, (p.totalSold || 0) + line.qty * direction);
          }
        }
      }
      if (tx.paymentMethod === 'credit') {
        if (direction === 1 && !tx.partyId) {
          throw new Error('لازم تختار العميل في الحركة الآجلة');
        }
        if (tx.partyId) adjustParty(cols.parties, tx.partyId, amt * direction);
      } else {
        if (tx.vaultId) adjustVault(cols.vaults, tx.vaultId, amt * direction, false);
      }
      break;
    }
    case 'expense': {
      if (tx.vaultId) adjustVault(cols.vaults, tx.vaultId, -amt * direction, enforceGuard);
      break;
    }
    case 'purchase': {
      if (Array.isArray(tx.items) && tx.items.length > 0) {
        for (const line of tx.items) {
          const pIdx = cols.products.findIndex((p) => p.id === line.productId);
          if (pIdx !== -1) {
            const p = cols.products[pIdx];
            const nextQty = p.qty + line.qty * direction;
            if (direction === -1 && nextQty < 0) {
              throw new Error(`لا يمكن حذف الشراء لأن بضاعة "${p.name}" اتباع منها بالفعل`);
            }
            p.qty = Math.max(0, nextQty);
            p.totalBought = Math.max(0, (p.totalBought || 0) + line.qty * direction);
            if (direction === 1 && line.unitPrice > 0) {
              p.buyPrice = Number(line.unitPrice);
            }
          }
        }
      }
      if (tx.paymentMethod === 'credit') {
        if (!tx.partyId) throw new Error('لازم تختار المورد في الشراء الآجل');
        adjustParty(cols.parties, tx.partyId, amt * direction);
      } else {
        if (tx.vaultId) adjustVault(cols.vaults, tx.vaultId, -amt * direction, enforceGuard);
      }
      break;
    }
    case 'debt_collect': {
      if (!tx.partyId) throw new Error('اختار العميل أولاً');
      if (!tx.vaultId) throw new Error('اختار الخزنة أو البنك أولاً');
      adjustVault(cols.vaults, tx.vaultId, amt * direction, false);
      adjustParty(cols.parties, tx.partyId, -amt * direction);
      break;
    }
    case 'debt_pay': {
      if (!tx.partyId) throw new Error('اختار المورد أولاً');
      if (!tx.vaultId) throw new Error('اختار الخزنة أو البنك أولاً');
      adjustVault(cols.vaults, tx.vaultId, -amt * direction, enforceGuard);
      adjustParty(cols.parties, tx.partyId, -amt * direction);
      break;
    }
    case 'vault_deposit': {
      if (!tx.vaultId) throw new Error('اختار الخزنة أو البنك أولاً');
      adjustVault(cols.vaults, tx.vaultId, amt * direction, false);
      break;
    }
    case 'vault_withdraw': {
      if (!tx.vaultId) throw new Error('اختار الخزنة أو البنك أولاً');
      adjustVault(cols.vaults, tx.vaultId, -amt * direction, enforceGuard);
      break;
    }
    case 'vault_transfer': {
      if (!tx.vaultId || !tx.toVaultId) throw new Error('اختار خزنة المصدر والوجهة');
      if (tx.vaultId === tx.toVaultId) throw new Error('مينفعش تحوّل لنفس الخزنة');
      adjustVault(cols.vaults, tx.vaultId, -amt * direction, enforceGuard);
      adjustVault(cols.vaults, tx.toVaultId, amt * direction, false);
      break;
    }
    default:
      break;
  }
}

// --- Vault balances ---------------------------------------------------------
// A vault's balance is money, and money must not be a number two phones can disagree
// about. The movements are the record; the balance is what they add up to. These helpers
// make that the truth, and let the shop repair a balance that has already drifted.
const DEFAULT_VAULT_IDS = new Set(['v_cash_main', 'v_vodafone', 'v_bank_main']);

// What one movement does to one vault, matching applyTransactionEffects exactly.
export function movementVaultDelta(tx, vaultId) {
  const amt = Number(tx?.amount) || 0;
  const credit = tx?.paymentMethod === 'credit';
  switch (tx?.type) {
    case 'income':
    case 'maintenance':
    case 'accessory':
      return !credit && tx.vaultId === vaultId ? amt : 0;
    case 'expense':
      return tx.vaultId === vaultId ? -amt : 0;
    case 'purchase':
      return credit ? 0 : tx.vaultId === vaultId ? -amt : 0;
    case 'debt_collect':
    case 'vault_deposit':
      return tx.vaultId === vaultId ? amt : 0;
    case 'debt_pay':
    case 'vault_withdraw':
      return tx.vaultId === vaultId ? -amt : 0;
    case 'vault_transfer':
      if (tx.vaultId === vaultId) return -amt;
      if (tx.toVaultId === vaultId) return amt;
      return 0;
    default:
      return 0;
  }
}

export function vaultMovementsDelta(state, vaultId) {
  return roundMoney((state.transactions || []).reduce((sum, tx) => sum + movementVaultDelta(tx, vaultId), 0));
}

// What the vault held before any of these movements. The three vaults a shop is born with
// start at zero; a vault the owner created with an opening amount keeps whatever that
// amount was, worked out once as (its balance at the time - the movements on this device).
export function vaultOpening(state, vault) {
  // The three vaults a shop is born with always open at zero. That is a fact, not a value to
  // be rewritten by a correction, otherwise a wrong balance hides inside the opening amount
  // and no review can ever find it again.
  if (DEFAULT_VAULT_IDS.has(vault?.id)) return 0;
  if (vault?.openingBalance !== undefined && vault?.openingBalance !== null) {
    return roundMoney(Number(vault.openingBalance) || 0);
  }
  return roundMoney((Number(vault?.balance) || 0) - vaultMovementsDelta(state, vault.id));
}

export function derivedVaultBalance(state, vault) {
  return roundMoney(vaultOpening(state, vault) + vaultMovementsDelta(state, vault.id));
}

// The preview the shop sees before anything changes: vault, from, to.
export function planVaultRecalculation(state) {
  return (state.vaults || []).map((vault) => {
    const current = roundMoney(Number(vault.balance) || 0);
    const derived = derivedVaultBalance(state, vault);
    return {
      vaultId: vault.id,
      name: vault.name,
      current,
      derived,
      opening: vaultOpening(state, vault),
      differs: derived !== current
    };
  });
}

export function applyVaultRecalculation(state, vaultIds = null) {
  const plan = planVaultRecalculation(state);
  const wanted = vaultIds ? new Set(vaultIds) : null;
  const byId = new Map(plan.map((row) => [row.vaultId, row]));
  const now = Date.now();
  return {
    ...state,
    vaults: (state.vaults || []).map((vault) => {
      if (wanted && !wanted.has(vault.id)) return vault;
      const row = byId.get(vault.id);
      if (!row) return vault;
      return { ...vault, openingBalance: row.opening, balance: row.derived, updatedAt: now };
    })
  };
}

export function addTransaction(state, payload) {
  const amt = Number(payload.amount);
  if (!Number.isFinite(amt) || amt <= 0) {
    throw new Error('المبلغ لازم يكون رقم أكبر من صفر');
  }
  // A maintenance movement in the ledger means the money was collected: it moves the
  // vault the moment it is saved. A device that is only received or only ready is a
  // ticket in the repair desk, which posts nothing until it is actually handed over.
  if (payload.type === 'maintenance' && (payload.maintenanceStatus || 'done') !== 'delivered') {
    throw new Error('حركة الصيانة في الدفتر معناها إن الفلوس اتحصلت. الجهاز اللي لسه ما اتسلمش بيتسجل تذكرة في ورشة الصيانة، والفلوس بتتسجل وقت التسليم.');
  }

  const dateKey = payload.dateKey || todayDateKey();
  const tx = {
    id: uid('tx'),
    createdAt: new Date().toISOString(),
    dateKey,
    monthKey: monthKeyFromDate(dateKey),
    batchId: null, // open current day/batch
    type: payload.type,
    title: (payload.title || '').trim() || getDefaultTitleForType(payload.type),
    amount: toMinor(amt),
    paymentMethod: payload.paymentMethod || 'cash',
    vaultId: payload.vaultId || state.vaults[0]?.id || '',
    toVaultId: payload.toVaultId || '',
    partyId: payload.partyId || '',
    partyName: payload.partyName || state.parties.find((p) => p.id === payload.partyId)?.name || '',
    brand: (payload.brand || '').trim(),
    deviceModel: (payload.deviceModel || '').trim(),
    fault: (payload.fault || '').trim(),
    partsCost: toMinor(payload.partsCost) || 0,
    maintenanceStatus: payload.maintenanceStatus || 'done',
    employeeId: payload.employeeId || '',
    employeeName: payload.employeeName || state.employees.find((e) => e.id === payload.employeeId)?.name || '',
    items: Array.isArray(payload.items)
      ? payload.items.map((item) => ({
          ...item,
          buyPrice: toMinor(item.buyPrice),
          sellPrice: toMinor(item.sellPrice),
          unitPrice: toMinor(item.unitPrice),
          lineTotal: toMinor(item.lineTotal)
        }))
      : [],
    notes: (payload.notes || '').trim()
  };

  const cols = cloneCollections(state);
  applyTransactionEffects(cols, tx, 1);
  cols.transactions = [tx, ...cols.transactions];

  return {
    ...state,
    ...cols
  };
}

// After a correction the touched vaults go straight back to what their movements say, so the
// stored balance and the record never drift apart.
function stabilizeVaultOpenings(state, vaultIds) {
  if (!vaultIds || vaultIds.length === 0) return state;
  const ids = new Set(vaultIds);
  return {
    ...state,
    vaults: state.vaults.map((vault) =>
      ids.has(vault.id)
        ? { ...vault, balance: derivedVaultBalance(state, vault) }
        : vault
    )
  };
}

// What deleting a movement would do to the money, before he confirms it. It runs the real
// deletion on a copy, so the preview cannot disagree with the result.
export function planTransactionDeletion(state, txId) {
  const tx = (state.transactions || []).find((t) => t.id === txId);
  if (!tx) throw new Error('الحركة غير موجودة');
  const after = deleteTransaction(state, txId);
  const rows = state.vaults
    .map((vault) => {
      const to = after.vaults.find((x) => x.id === vault.id)?.balance ?? vault.balance;
      const from = Number(vault.balance) || 0;
      return { vaultId: vault.id, name: vault.name, from, to, negative: to < 0 };
    })
    .filter((row) => row.from !== row.to);
  return { tx, rows, locked: Boolean(tx.batchId) };
}

// What cancelling a ticket would do, including reversing the money it posted.
export function planRepairCancellation(state, repairId) {
  const repair = (state.repairs || []).find((r) => r.id === repairId);
  if (!repair) throw new Error('التذكرة غير موجودة');
  const settlement = repair.settlementTxId
    ? (state.transactions || []).find((t) => t.id === repair.settlementTxId)
    : null;
  const after = cancelRepair(state, repairId);
  const rows = state.vaults
    .map((vault) => {
      const to = after.vaults.find((x) => x.id === vault.id)?.balance ?? vault.balance;
      const from = Number(vault.balance) || 0;
      return { vaultId: vault.id, name: vault.name, from, to, negative: to < 0 };
    })
    .filter((row) => row.from !== row.to);
  return { repair, settlement, rows, partsReturned: (repair.parts || []).length, delivered: Boolean(settlement) };
}

export function deleteTransaction(state, txId) {
  const existing = state.transactions.find((t) => t.id === txId);
  if (!existing) throw new Error('الحركة غير موجودة');
  if (existing.batchId) throw new Error('لا يمكن حذف حركة داخل دفعة مقفولة ومحمية');

  const cols = cloneCollections(state);
  applyTransactionEffects(cols, existing, -1);
  cols.transactions = cols.transactions.filter((t) => t.id !== txId);

  let next = { ...state, ...cols };

  // If this movement settled a repair, the ticket learns it is no longer settled, so a later
  // cancel cannot take the same money back a second time.
  if (existing.repairId) {
    const now = new Date().toISOString();
    next = {
      ...next,
      repairs: (next.repairs || []).map((repair) =>
        repair.id === existing.repairId
          ? {
              ...repair,
              settlementTxId: '',
              settledAmount: 0,
              reversedTxId: txId,
              status: repair.status === 'delivered' ? 'ready' : repair.status,
              updatedAt: now,
              history: [...(repair.history || []), { status: 'reversal', at: now, reversedTxId: txId }]
            }
          : repair
      )
    };
  }

  return stabilizeVaultOpenings(next, [existing.vaultId, existing.toVaultId].filter(Boolean));
}

export function updateTransaction(state, txId, updates) {
  const existing = state.transactions.find((t) => t.id === txId);
  if (!existing) throw new Error('الحركة غير موجودة');
  if (existing.batchId) throw new Error('لا يمكن تعديل حركة داخل دفعة مقفولة ومحمية');

  // A typed amount arrives in pounds; a caller that leaves the amount out keeps the stored
  // piastres untouched. Converting the stored value again is what turns 100 into 10,000.
  const typedAmount = updates.amount === undefined || updates.amount === null || updates.amount === ''
    ? Number(existing.amount) || 0
    : moneyFromInput(updates.amount);
  if (!Number.isFinite(typedAmount) || typedAmount <= 0) throw new Error('المبلغ لازم يكون رقم أكبر من صفر');

  // The same rule for the other money on the movement: the parts cost and the sold/bought lines.
  const nextPartsCost = updates.partsCost === undefined
    ? (Number(existing.partsCost) || 0)
    : moneyFromInput(updates.partsCost);
  const nextItems = Array.isArray(updates.items)
    ? updates.items.map((item) => ({
        ...item,
        unitPrice: moneyFromInput(item.unitPrice),
        lineTotal: moneyFromInput(item.lineTotal),
        buyPrice: moneyFromInput(item.buyPrice)
      }))
    : existing.items;

  const cols = cloneCollections(state);
  // 1. Reverse old
  applyTransactionEffects(cols, existing, -1);

  const nextDateKey = updates.dateKey || existing.dateKey;
  const updatedTx = {
    ...existing,
    ...updates,
    amount: typedAmount,
    partsCost: nextPartsCost,
    items: nextItems,
    dateKey: nextDateKey,
    monthKey: monthKeyFromDate(nextDateKey),
    partyName: updates.partyId !== undefined
      ? (state.parties.find((p) => p.id === updates.partyId)?.name || updates.partyName || '')
      : (updates.partyName ?? existing.partyName),
    employeeName: updates.employeeId !== undefined
      ? (state.employees.find((e) => e.id === updates.employeeId)?.name || '')
      : existing.employeeName
  };

  // 2. Apply updated
  applyTransactionEffects(cols, updatedTx, 1);
  cols.transactions = cols.transactions.map((t) => (t.id === txId ? updatedTx : t));

  return {
    ...state,
    ...cols
  };
}

// --- Customers and suppliers ----------------------------------------------
// What one movement does to a party's balance, matching applyTransactionEffects exactly.
export function partyMovementDelta(tx, partyId) {
  if (!partyId || !tx || tx.partyId !== partyId) return 0;
  const amt = Number(tx.amount) || 0;
  switch (tx.type) {
    case 'income':
    case 'maintenance':
    case 'accessory':
    case 'purchase':
      return tx.paymentMethod === 'credit' ? amt : 0;
    case 'debt_collect':
    case 'debt_pay':
      return -amt;
    default:
      return 0;
  }
}

export function partyMovementsDelta(state, partyId) {
  return roundMoney((state.transactions || []).reduce((sum, tx) => sum + partyMovementDelta(tx, partyId), 0));
}

// Correcting a balance he typed wrong. The typed number is the balance he wants to see; the
// opening amount is worked back from it, so the card stays consistent with its own movements.
export function setPartyBalance(state, partyId, typedAmount) {
  const parties = (state.parties || []).map((p) => ({ ...p }));
  const idx = parties.findIndex((p) => p.id === partyId);
  if (idx === -1) throw new Error('العميل أو المورد غير موجود');
  const balance = moneyFromInput(typedAmount);
  const moved = partyMovementsDelta(state, partyId);
  parties[idx] = { ...parties[idx], balance, openingBalance: roundMoney(balance - moved), updatedAt: Date.now() };
  return { ...state, parties };
}

// What removing a party would mean, before anything is changed.
export function planPartyRemoval(state, partyId) {
  const party = (state.parties || []).find((p) => p.id === partyId);
  if (!party) throw new Error('العميل أو المورد غير موجود');
  const movements = (state.transactions || []).filter((t) => t.partyId === partyId);
  const balance = Number(party.balance) || 0;
  return {
    partyId,
    name: party.name,
    role: party.role,
    balance,
    owed: Math.max(0, balance),
    movementsCount: movements.length,
    movementsTotal: roundMoney(movements.reduce((sum, t) => sum + (Number(t.amount) || 0), 0)),
    hasMovements: movements.length > 0,
    options: movements.length > 0 ? ['archive', 'unassign'] : ['delete']
  };
}

// Three honest ways out, and none of them touches money that was already recorded:
//  - delete:    the party never had movements, so the card simply goes.
//  - archive:   the card stops appearing in the lists, its movements stay linked to it.
//  - unassign:  the card goes and the movements stay in the books without a party.
// Vault balances, profit and the movements themselves are never recalculated here.
export function removeParty(state, partyId, { mode } = {}) {
  const plan = planPartyRemoval(state, partyId);
  const chosen = mode || (plan.hasMovements ? 'archive' : 'delete');
  if (chosen === 'delete' && plan.hasMovements) {
    throw new Error('العميل عنده حركات — اختار الأرشفة أو حذف الحركات من غير عميل');
  }
  if (chosen === 'archive') {
    return {
      ...state,
      parties: state.parties.map((p) => (p.id === partyId ? { ...p, archived: true, archivedAt: new Date().toISOString() } : p))
    };
  }
  const parties = state.parties.filter((p) => p.id !== partyId);
  const transactions = chosen === 'unassign'
    ? state.transactions.map((t) => (t.partyId === partyId ? { ...t, partyId: '', partyName: t.partyName || plan.name, partyUnassigned: true } : t))
    : state.transactions;
  return { ...state, parties, transactions };
}

// --- Repair desk -----------------------------------------------------------
export const REPAIR_STATUSES = [
  { id: 'new', label: 'جديد' },
  { id: 'in_progress', label: 'تحت الإصلاح' },
  { id: 'ready', label: 'جاهز للتسليم' },
  { id: 'delivered', label: 'تم التسليم' },
  { id: 'canceled', label: 'ملغي' }
];

export function repairStatusLabel(statusId) {
  return REPAIR_STATUSES.find((s) => s.id === statusId)?.label || statusId;
}

export function nextRepairTicketNumber(state) {
  const highest = (state.repairs || []).reduce((max, r) => Math.max(max, Number(r.ticketNumber) || 0), 0);
  return highest + 1;
}

// A ticket takes its parts out of stock the moment it is opened, so the shelf count is
// always the truth and the parts cost is real instead of typed by hand.
export function createRepair(state, payload) {
  const phoneDigits = String(payload.customerPhone || '').replace(/\D/g, '');
  if (phoneDigits.length < 8) throw new Error('رقم تليفون العميل مطلوب');
  const device = String(payload.device || '').trim();
  if (!device) throw new Error('اكتب نوع الجهاز أو وصفه');

  const cols = cloneCollections(state);
  const parts = [];
  let partsCost = 0;
  for (const line of Array.isArray(payload.parts) ? payload.parts : []) {
    const qty = Number(line.qty) || 0;
    if (qty <= 0) continue;
    const index = cols.products.findIndex((p) => p.id === line.productId);
    if (index === -1) throw new Error('قطعة الغيار غير موجودة في المخزن');
    const product = cols.products[index];
    if (Number(product.qty) < qty) {
      throw new Error(`الكمية المتاحة من "${product.name}" هي ${product.qty} فقط`);
    }
    product.qty = Number(product.qty) - qty;
    const unitCost = Number(product.buyPrice) || 0;
    partsCost += qty * unitCost;
    parts.push({ productId: product.id, name: product.name, qty, unitCost, lineCost: qty * unitCost });
  }

  const now = new Date().toISOString();
  const repair = {
    id: uid('rep'),
    ticketNumber: nextRepairTicketNumber(state),
    status: 'new',
    customerName: String(payload.customerName || '').trim(),
    customerPhone: phoneDigits,
    device,
    fault: String(payload.fault || '').trim(),
    quotedPrice: toMinor(payload.quotedPrice),
    deposit: toMinor(payload.deposit),
    parts,
    partsCost: roundMoney(partsCost),
    settledAt: '',
    settlementTxId: '',
    settledAmount: 0,
    notes: String(payload.notes || '').trim(),
    // Every ticket carries the person who opened it; a shop with one employee still gets
    // a name on the ticket instead of a blank.
    employeeId: payload.employeeId || state.employees?.[0]?.id || '',
    employeeName: state.employees?.find((e) => e.id === (payload.employeeId || state.employees?.[0]?.id))?.name || '',
    createdAt: now,
    updatedAt: now,
    history: [{ status: 'new', at: now }]
  };
  cols.repairs = [repair, ...(state.repairs || [])];
  return { ...state, ...cols };
}

// A ticket ends in one of two places: delivered (money posted, parts stay out) or
// cancelled (parts back on the shelf). Neither one can be left again, because either
// one already moved something real - stock or money - that a second move would double.
export function setRepairStatus(state, repairId, statusId, options = {}) {
  const repair = (state.repairs || []).find((r) => r.id === repairId);
  if (!repair) throw new Error('التذكرة غير موجودة');
  if (!REPAIR_STATUSES.some((s) => s.id === statusId)) throw new Error('حالة غير معروفة');

  if (repair.status === 'canceled') {
    throw new Error('التذكرة ملغية — القطع رجعت للمخزن ومفيش رجوع بعد الإلغاء');
  }
  if (statusId === 'canceled') return cancelRepair(state, repairId);
  if (statusId === 'delivered') return deliverRepair(state, repairId, options);

  if (repair.status === 'delivered' || repair.settlementTxId) {
    throw new Error('التذكرة مسلّمة ومقفولة — الحركة المالية اتسجلت خلاص');
  }

  const now = new Date().toISOString();
  return {
    ...state,
    repairs: (state.repairs || []).map((r) =>
      r.id === repairId
        ? { ...r, status: statusId, updatedAt: now, history: [...(r.history || []), { status: statusId, at: now }] }
        : r
    )
  };
}

// What the customer still owes on a ticket: the agreed price minus anything already
// paid at drop-off. The desk books money once, on delivery, for exactly this much.
export function repairOutstanding(repair) {
  const quoted = Number(repair?.quotedPrice) || 0;
  const deposit = Number(repair?.deposit) || 0;
  return Math.max(0, quoted - deposit);
}

// Handing the device back is the moment the repair earns its money. One maintenance
// movement is posted against the chosen vault, carrying the ticket's parts cost so the
// profit figure subtracts it once. The settlement is stamped on the ticket, so pressing
// the button again posts nothing.
export function deliverRepair(state, repairId, { vaultId, dateKey } = {}) {
  const repair = (state.repairs || []).find((r) => r.id === repairId);
  if (!repair) throw new Error('التذكرة غير موجودة');
  if (repair.status === 'canceled') throw new Error('التذكرة ملغية — مينفعش تتسلم');
  if (repair.settlementTxId || repair.status === 'delivered') return state;

  const vault = state.vaults.find((v) => v.id === (vaultId || state.vaults[0]?.id));
  if (!vault) throw new Error('الخزنة أو البنك المختار غير موجود');

  const now = new Date().toISOString();
  const dKey = dateKey || todayDateKey();
  const amount = repairOutstanding(repair);
  const tx = {
    id: uid('tx'),
    createdAt: now,
    dateKey: dKey,
    monthKey: monthKeyFromDate(dKey),
    batchId: null,
    type: 'maintenance',
    title: `صيانة تذكرة #${repair.ticketNumber} — ${repair.device}`,
    amount,
    paymentMethod: 'cash',
    vaultId: vault.id,
    toVaultId: '',
    partyId: '',
    partyName: repair.customerName || '',
    brand: '',
    deviceModel: repair.device || '',
    fault: repair.fault || '',
    partsCost: Number(repair.partsCost) || 0,
    maintenanceStatus: 'done',
    employeeId: repair.employeeId || '',
    employeeName: state.employees?.find((e) => e.id === repair.employeeId)?.name || '',
    items: [],
    notes: repair.deposit > 0 ? `دفعة مقدمة ${fromMinor(repair.deposit)} ج.م` : '',
    repairId: repair.id,
    repairStage: 'settlement'
  };

  const cols = cloneCollections(state);
  applyTransactionEffects(cols, tx, 1);
  cols.transactions = [tx, ...cols.transactions];
  cols.repairs = (state.repairs || []).map((r) =>
    r.id === repairId
      ? {
          ...r,
          status: 'delivered',
          updatedAt: now,
          settledAt: now,
          settlementTxId: tx.id,
          settledAmount: amount,
          history: [...(r.history || []), { status: 'delivered', at: now, txId: tx.id }]
        }
      : r
  );
  return { ...state, ...cols };
}

// Cancelling a ticket puts its parts back on the shelf; delivering it keeps them out.
export function cancelRepair(state, repairId) {
  const repair = (state.repairs || []).find((r) => r.id === repairId);
  if (!repair) throw new Error('التذكرة غير موجودة');
  if (repair.status === 'canceled') return state;

  const cols = cloneCollections(state);
  const reversedVaults = [];
  let transactions = cols.transactions;

  // A delivered ticket posted its money; cancelling it takes that money back, once. If the
  // movement was already deleted from the ledger, there is nothing left to reverse.
  if (repair.settlementTxId) {
    const settlement = (state.transactions || []).find((t) => t.id === repair.settlementTxId);
    if (!settlement) {
      const nowIso = new Date().toISOString();
      return stabilizeVaultOpenings(
        {
          ...state,
          repairs: (state.repairs || []).map((r) =>
            r.id === repairId
              ? {
                  ...r,
                  status: 'canceled',
                  settlementTxId: '',
                  settledAmount: 0,
                  updatedAt: nowIso,
                  history: [...(r.history || []), { status: 'canceled', at: nowIso, note: 'already reversed' }]
                }
              : r
          )
        },
        []
      );
    }
    if (settlement) {
      applyTransactionEffects(cols, settlement, -1);
      transactions = transactions.filter((t) => t.id !== settlement.id);
      reversedVaults.push(settlement.vaultId);
    }
  }

  for (const line of repair.parts || []) {
    const index = cols.products.findIndex((p) => p.id === line.productId);
    if (index !== -1) cols.products[index].qty = Number(cols.products[index].qty) + Number(line.qty || 0);
  }
  const now = new Date().toISOString();
  cols.transactions = transactions;
  cols.repairs = (state.repairs || []).map((r) =>
    r.id === repairId
      ? {
          ...r,
          status: 'canceled',
          updatedAt: now,
          settlementTxId: '',
          settledAmount: 0,
          reversedTxId: repair.settlementTxId || '',
          history: [
            ...(r.history || []),
            { status: 'canceled', at: now, reversedTxId: repair.settlementTxId || '' }
          ]
        }
      : r
  );
  return stabilizeVaultOpenings({ ...state, ...cols }, reversedVaults);
}

export function repairsForStatus(state, statusId) {
  const list = state.repairs || [];
  return statusId === 'all' ? list : list.filter((r) => r.status === statusId);
}

export function repairWhatsAppMessage(repair, shopName) {
  const label = repairStatusLabel(repair.status);
  return `السلام عليكم ${repair.customerName || ''}\nتذكرة رقم ${repair.ticketNumber} — ${repair.device}\nالحالة: ${label}\n${shopName ? `المحل: ${shopName}` : ''}`.trim();
}

export function recordDamage(state, { productId, qty, reason, dateKey }) {
  const count = Number(qty);
  if (!Number.isFinite(count) || count <= 0) throw new Error('الكمية التالفة لازم تكون أكبر من صفر');
  const cols = cloneCollections(state);
  const pIdx = cols.products.findIndex((p) => p.id === productId);
  if (pIdx === -1) throw new Error('اختار الصنف التالف أولاً');
  const product = cols.products[pIdx];
  if (product.qty < count) {
    throw new Error(`الكمية المتاحة في المخزن هي ${product.qty} فقط`);
  }
  product.qty -= count;
  const dKey = dateKey || todayDateKey();
  const totalLoss = Number((count * (product.buyPrice || 0)).toFixed(2));
  const damage = {
    id: uid('dmg'),
    productId: product.id,
    productName: product.name,
    brand: product.brand || '',
    qty: count,
    unitCost: product.buyPrice || 0,
    totalLoss,
    reason: (reason || '').trim() || 'تلف بالمخزن',
    dateKey: dKey,
    monthKey: monthKeyFromDate(dKey),
    createdAt: new Date().toISOString(),
    batchId: null
  };
  // Strictly does NOT affect vaults or income!
  cols.damages = [damage, ...cols.damages];
  return { ...state, ...cols };
}

export function deleteDamage(state, damageId) {
  const existing = state.damages.find((d) => d.id === damageId);
  if (!existing) throw new Error('السجل غير موجود');
  if (existing.batchId) throw new Error('التالف داخل دفعة مقفولة ومحمية');
  const cols = cloneCollections(state);
  const pIdx = cols.products.findIndex((p) => p.id === existing.productId);
  if (pIdx !== -1) cols.products[pIdx].qty += existing.qty;
  cols.damages = cols.damages.filter((d) => d.id !== damageId);
  return { ...state, ...cols };
}

export function closeCurrentDay(state, note = '') {
  const openTx = state.transactions.filter((t) => !t.batchId);
  const openDmg = state.damages.filter((d) => !d.batchId);
  if (openTx.length === 0 && openDmg.length === 0) {
    throw new Error('مفيش حركات جديدة في اليوم الحالي عشان تتقفل');
  }

  let totalIncome = 0;
  let totalExpense = 0;
  for (const tx of openTx) {
    if (isIncomeType(tx.type)) totalIncome += tx.amount;
    if (isExpenseType(tx.type)) totalExpense += tx.amount;
  }

  const cashSnapshot = state.vaults.filter((v) => v.type === 'cash').reduce((s, v) => s + v.balance, 0);
  const banksSnapshot = state.vaults.filter((v) => v.type !== 'cash').reduce((s, v) => s + v.balance, 0);
  const dKey = todayDateKey();
  const batchNumber = (state.batches?.length || 0) + 1;
  const batchId = uid('batch');

  const batch = {
    id: batchId,
    number: batchNumber,
    closedAt: new Date().toISOString(),
    dateKey: dKey,
    monthKey: monthKeyFromDate(dKey),
    totalIncome: Number(totalIncome.toFixed(2)),
    totalExpense: Number(totalExpense.toFixed(2)),
    netProfit: Number((totalIncome - totalExpense).toFixed(2)),
    txCount: openTx.length,
    damageCount: openDmg.length,
    cashSnapshot: Number(cashSnapshot.toFixed(2)),
    banksSnapshot: Number(banksSnapshot.toFixed(2)),
    note: note.trim()
  };

  return {
    ...state,
    transactions: state.transactions.map((t) => (t.batchId ? t : { ...t, batchId })),
    damages: state.damages.map((d) => (d.batchId ? d : { ...d, batchId })),
    batches: [batch, ...(state.batches || [])]
  };
}

// --- Receipts and the day-close paper -------------------------------------
// A receipt takes a serial number from the shop's own movements, so the paper in the
// customer's hand can always be traced back to one movement and never repeats a number.
export function nextReceiptNumber(state) {
  const highest = (state.transactions || []).reduce((max, t) => Math.max(max, Number(t.receiptNumber) || 0), 0);
  return highest + 1;
}

// Issuing a receipt changes no money and no balance. Issuing it twice returns the same
// number, so a customer cannot end up holding two receipts for one sale.
export function issueReceipt(state, txId) {
  const tx = (state.transactions || []).find((t) => t.id === txId);
  if (!tx) throw new Error('الحركة غير موجودة');
  if (tx.receiptNumber) return state;
  const now = new Date().toISOString();
  const number = nextReceiptNumber(state);
  return {
    ...state,
    transactions: state.transactions.map((t) =>
      t.id === txId
        ? { ...t, receiptNumber: number, receiptIssuedAt: now, receiptShopName: state.settings?.shopName || '' }
        : t
    )
  };
}

function paperMoney(value, currency) {
  const num = fromMinor(value);
  return `${num.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${currency}`;
}

// The words that go to the customer on WhatsApp, or on paper. Only what the customer
// paid is on it; what the shop paid for the parts is nobody else's business.
export function receiptText(state, tx) {
  const cur = state.settings?.currency || 'ج.م';
  const out = [];
  const shop = (tx.receiptShopName || state.settings?.shopName || '').trim();
  if (shop) out.push(shop);
  out.push(`إيصال رقم ${tx.receiptNumber || '—'}`);
  out.push(`التاريخ: ${tx.dateKey}`);
  if (tx.partyName) out.push(`العميل: ${tx.partyName}`);
  if (tx.type === 'maintenance') {
    const device = [tx.brand, tx.deviceModel].filter(Boolean).join(' ');
    if (device) out.push(`الجهاز: ${device}`);
    if (tx.fault) out.push(`العيب: ${tx.fault}`);
  }
  const items = Array.isArray(tx.items) ? tx.items : [];
  if (items.length) {
    out.push('— الأصناف —');
    for (const item of items) {
      const qty = Number(item.qty) || 0;
      const line = Number(item.lineTotal) || (Number(item.unitPrice) || 0) * qty;
      out.push(`${item.name} ×${qty} — ${paperMoney(line, cur)}`);
    }
  }
  out.push(`الإجمالي: ${paperMoney(tx.amount, cur)}`);
  out.push(tx.paymentMethod === 'credit' ? 'على الحساب (آجل)' : 'مدفوع');
  out.push('شكراً لتعاملكم معنا');
  return out.filter(Boolean).join('\n');
}

// The paper Mo keeps for himself when he closes the day: what came in, what went out,
// and what the vaults held at that moment.
export function dayCloseReportText(state, batch) {
  const cur = state.settings?.currency || 'ج.م';
  const out = [];
  const shop = (state.settings?.shopName || '').trim();
  if (shop) out.push(shop);
  out.push(`تقرير تقفيل اليوم — دفعة رقم ${batch.number}`);
  out.push(`التاريخ: ${batch.dateKey}`);
  out.push(`عدد الحركات: ${batch.txCount}`);
  out.push(`الداخل: ${paperMoney(batch.totalIncome, cur)}`);
  out.push(`الخارج: ${paperMoney(batch.totalExpense, cur)}`);
  out.push(`الصافي: ${paperMoney(batch.netProfit, cur)}`);
  const partsOfDay = (state.transactions || [])
    .filter((t) => t.batchId === batch.id && t.type === 'maintenance')
    .reduce((sum, t) => sum + (Number(t.partsCost) || 0), 0);
  if (partsOfDay > 0) out.push(`تكلفة قطع الغيار: ${paperMoney(partsOfDay, cur)}`);
  out.push(`الكاش في الخزنة: ${paperMoney(batch.cashSnapshot, cur)}`);
  out.push(`البنوك والمحافظ: ${paperMoney(batch.banksSnapshot, cur)}`);
  if (batch.damageCount) out.push(`تالف مسجل: ${batch.damageCount}`);
  if (batch.note) out.push(`ملاحظة: ${batch.note}`);

  const txs = (state.transactions || []).filter((t) => t.batchId === batch.id);
  if (txs.length) {
    out.push('— الحركات —');
    for (const tx of txs) {
      const sign = isIncomeType(tx.type) ? '+' : isExpenseType(tx.type) ? '-' : '';
      out.push(`${sign}${paperMoney(tx.amount, cur)} · ${tx.title}${tx.partyName ? ` · ${tx.partyName}` : ''}`);
    }
  }
  return out.join('\n');
}

// --- Users and permissions -------------------------------------------------
// The shop's people are its employees; what each of them may do is decided here, once,
// so the same answer holds on every screen.
export const USER_ROLES = [
  { id: 'owner', label: 'صاحب المحل', note: 'كل حاجة' },
  { id: 'manager', label: 'مشرف', note: 'كل حاجة ما عدا المستخدمين والإعدادات والنسخ الاحتياطي' },
  { id: 'seller', label: 'بائع', note: 'بيع وصيانة ومصروفات — بدون حذف ولا تقارير ولا أرباح' }
];

export const CAPABILITIES = {
  owner: [
    'sales', 'expenses', 'repairs', 'cancel_repair', 'delete_movements', 'close_day',
    'view_reports', 'view_profit', 'manage_stock', 'manage_users', 'settings', 'backup'
  ],
  manager: [
    'sales', 'expenses', 'repairs', 'cancel_repair', 'delete_movements', 'close_day',
    'view_reports', 'view_profit', 'manage_stock'
  ],
  seller: ['sales', 'expenses', 'repairs']
};

export function roleLabel(roleId) {
  return USER_ROLES.find((r) => r.id === roleId)?.label || roleId || '';
}

export function can(roleId, capability) {
  return (CAPABILITIES[roleId] || []).includes(capability);
}

// A shop that has not set roles yet keeps working exactly as before: the first employee,
// the one the app was created with, is the owner and everybody else is a seller.
export function resolveAccessRole(state, employee) {
  if (employee?.accessRole && CAPABILITIES[employee.accessRole]) return employee.accessRole;
  const first = (state?.employees || [])[0];
  if (employee && first && employee.id === first.id) return 'owner';
  if (employee?.id === 'emp_owner') return 'owner';
  return 'seller';
}

// Only the owner hands out access. A seller cannot promote himself.
export function setEmployeeAccess(state, employeeId, { accessRole, pinHash, pinSalt, active } = {}, actorRole = 'owner') {
  if (!can(actorRole, 'manage_users')) throw new Error('مش من حقك تغيّر صلاحيات المستخدمين');
  const employee = (state.employees || []).find((e) => e.id === employeeId);
  if (!employee) throw new Error('الموظف غير موجود');
  if (accessRole && !CAPABILITIES[accessRole]) throw new Error('دور غير معروف');
  if (accessRole && accessRole !== 'owner') {
    const owners = (state.employees || []).filter((e) => resolveAccessRole(state, e) === 'owner');
    if (owners.length <= 1 && resolveAccessRole(state, employee) === 'owner') {
      throw new Error('لازم يفضل صاحب محل واحد على الأقل');
    }
  }
  const now = new Date().toISOString();
  return {
    ...state,
    employees: state.employees.map((e) =>
      e.id === employeeId
        ? {
            ...e,
            accessRole: accessRole || resolveAccessRole(state, e),
            ...(pinHash !== undefined ? { pinHash, pinSalt: pinSalt || '' } : {}),
            ...(active !== undefined ? { active: Boolean(active) } : {}),
            updatedAt: now
          }
        : e
    )
  };
}

export function usersWithPin(state) {
  return (state.employees || []).filter((e) => e.pinHash && e.active !== false);
}

export function isIncomeType(type) {
  return type === 'income' || type === 'maintenance' || type === 'accessory';
}

export function isExpenseType(type) {
  return type === 'expense';
}

export function getDefaultTitleForType(type) {
  const map = {
    income: 'دخل عام',
    expense: 'مصروف',
    maintenance: 'صيانة جهاز',
    accessory: 'بيع اكسسوار / بضاعة',
    purchase: 'شراء بضاعة',
    debt_collect: 'قبض من عميل',
    debt_pay: 'سداد لمورد',
    vault_deposit: 'إيداع بالخزنة',
    vault_withdraw: 'سحب من الخزنة',
    vault_transfer: 'تحويل بين الخزن'
  };
  return map[type] || 'حركة';
}

export function getTypeMeta(type) {
  const map = {
    income: { label: 'دخل', color: 'green', sign: '+' },
    maintenance: { label: 'صيانة', color: 'gold', sign: '+' },
    accessory: { label: 'اكسسوار / بيع', color: 'green', sign: '+' },
    expense: { label: 'مصروف', color: 'red', sign: '-' },
    purchase: { label: 'مشتريات', color: 'orange', sign: '-' },
    debt_collect: { label: 'قبض عميل', color: 'cyan', sign: '+' },
    debt_pay: { label: 'سداد مورد', color: 'red', sign: '-' },
    vault_deposit: { label: 'إيداع', color: 'green', sign: '+' },
    vault_withdraw: { label: 'سحب', color: 'red', sign: '-' },
    vault_transfer: { label: 'تحويل', color: 'blue', sign: '⇄' }
  };
  return map[type] || { label: 'حركة', color: 'gold', sign: '' };
}

// Money is handled in piastres at the edges: every sum is rounded to two decimals so a
// shop never sees 30.300000000000004 in a total.
export function roundMoney(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  // Values are integer piastres, so the only rounding left is to the nearest piastre.
  return Math.round(num);
}

// Cost of the goods sold in one movement (accessory sales carry their own buy price).
function movementCostOfGoods(tx) {
  if (tx.type !== 'accessory') return 0;
  return (tx.items || []).reduce(
    (sum, item) => sum + (Number(item.buyPrice) || 0) * (Number(item.qty) || 0),
    0
  );
}

// Parts consumed by a repair. Typed by hand today; the repair desk will take them from
// stock, and this stays the field that holds their cost.
function movementPartsCost(tx) {
  if (tx.type !== 'maintenance') return 0;
  return Number(tx.partsCost) || 0;
}

// Real profit for a period:
//   revenue - cost of goods sold - parts - damages - running expenses
export function computeProfit(state, monthKey = 'all') {
  const txs = monthKey === 'all'
    ? state.transactions
    : state.transactions.filter((t) => t.monthKey === monthKey);
  const damages = monthKey === 'all'
    ? state.damages || []
    : (state.damages || []).filter((d) => d.monthKey === monthKey);

  const revenue = roundMoney(txs.filter((t) => isIncomeType(t.type)).reduce((sum, t) => sum + t.amount, 0));
  const costOfGoods = roundMoney(txs.reduce((sum, t) => sum + movementCostOfGoods(t), 0));
  const parts = roundMoney(txs.reduce((sum, t) => sum + movementPartsCost(t), 0));
  const damagesTotal = roundMoney(damages.reduce((sum, d) => sum + (Number(d.totalLoss) || 0), 0));
  const expenses = roundMoney(txs.filter((t) => isExpenseType(t.type)).reduce((sum, t) => sum + t.amount, 0));
  const profit = roundMoney(revenue - costOfGoods - parts - damagesTotal - expenses);

  return { revenue, costOfGoods, parts, damages: damagesTotal, expenses, profit };
}

export function computeDashboardStats(state, selectedMonth = 'all') {
  const openTx = state.transactions.filter((t) => !t.batchId);
  const scopedTx = selectedMonth === 'all'
    ? state.transactions
    : state.transactions.filter((t) => t.monthKey === selectedMonth);

  // "Today" means the movements dated today, not everything since the last day close.
  const todayKey = todayDateKey();
  const todayTx = state.transactions.filter((t) => t.dateKey === todayKey);
  const todayIncome = roundMoney(todayTx.filter((t) => isIncomeType(t.type)).reduce((s, t) => s + t.amount, 0));
  const todayExpense = roundMoney(todayTx.filter((t) => isExpenseType(t.type)).reduce((s, t) => s + t.amount, 0));
  const todayNet = roundMoney(todayIncome - todayExpense);
  const todayProfit = roundMoney(computeProfit({ ...state, transactions: todayTx, damages: [] }).profit);

  const totalIncome = roundMoney(scopedTx.filter((t) => isIncomeType(t.type)).reduce((s, t) => s + t.amount, 0));
  const totalExpense = roundMoney(scopedTx.filter((t) => isExpenseType(t.type)).reduce((s, t) => s + t.amount, 0));
  const totalNet = roundMoney(totalIncome - totalExpense);
  const profit = computeProfit(state, selectedMonth).profit;

  const totalCash = state.vaults.filter((v) => v.type === 'cash').reduce((s, v) => s + v.balance, 0);
  const totalBanks = state.vaults.filter((v) => v.type !== 'cash').reduce((s, v) => s + v.balance, 0);
  const totalMoney = totalCash + totalBanks;

  const currentMonthKey = monthKeyFromDate(todayDateKey());
  const currentMonthNet = state.transactions
    .filter((t) => t.monthKey === currentMonthKey)
    .reduce((s, t) => s + (isIncomeType(t.type) ? t.amount : isExpenseType(t.type) ? -t.amount : 0), 0);

  const stockCount = state.products.filter((p) => p.qty > 0).length;
  const stockUnits = state.products.reduce((s, p) => s + (p.qty || 0), 0);
  const stockBuyValue = state.products.reduce((s, p) => s + (p.qty || 0) * (p.buyPrice || 0), 0);
  const stockSellValue = state.products.reduce((s, p) => s + (p.qty || 0) * (p.sellPrice || 0), 0);

  return {
    todayIncome,
    todayExpense,
    todayNet,
    todayProfit,
    profit,
    totalIncome,
    totalExpense,
    totalNet,
    totalCash,
    totalBanks,
    totalMoney,
    currentMonthNet,
    openTxCount: openTx.length,
    stockCount,
    stockUnits,
    stockBuyValue,
    stockSellValue
  };
}

export function computeZakat(state) {
  const totalCash = state.vaults.filter((v) => v.type === 'cash').reduce((s, v) => s + v.balance, 0);
  const totalBanks = state.vaults.filter((v) => v.type !== 'cash').reduce((s, v) => s + v.balance, 0);
  const stockBuyValue = state.products.reduce((s, p) => s + (p.qty || 0) * (p.buyPrice || 0), 0);
  const customerReceivables = state.parties
    .filter((p) => p.role === 'customer' && p.balance > 0)
    .reduce((s, p) => s + p.balance, 0);
  const supplierPayables = state.parties
    .filter((p) => p.role === 'supplier' && p.balance > 0)
    .reduce((s, p) => s + p.balance, 0);

  const zakatBase = roundMoney(Math.max(0, totalCash + totalBanks + stockBuyValue + customerReceivables - supplierPayables));
  const goldPrice = Number(state.settings?.goldPricePerGram) || 4100;
  const nisab = roundMoney(goldPrice * 85);
  const eligible = zakatBase >= nisab;

  // The hawl: zakat falls due only after a full lunar year of holding wealth above the
  // nisab. The clock starts the day the shop first crosses the nisab and is kept in the
  // settings; if the wealth drops below it, the clock clears and starts again later.
  const hawlStart = Number(state.settings?.zakatHawlStart) || 0;
  const hawlDueAt = hawlStart ? hawlStart + HAWL_MS : 0;
  const hawlComplete = eligible && hawlStart > 0 && Date.now() >= hawlDueAt;
  const hawlDaysRemaining = eligible && hawlStart > 0 && !hawlComplete
    ? Math.max(0, Math.ceil((hawlDueAt - Date.now()) / (24 * 60 * 60 * 1000)))
    : 0;
  const zakatDue = hawlComplete ? roundMoney(zakatBase * 0.025) : 0;

  return {
    totalCash: roundMoney(totalCash),
    totalBanks: roundMoney(totalBanks),
    stockBuyValue: roundMoney(stockBuyValue),
    customerReceivables: roundMoney(customerReceivables),
    supplierPayables: roundMoney(supplierPayables),
    zakatBase,
    goldPrice,
    nisab,
    eligible,
    hawlStart,
    hawlDueAt,
    hawlComplete,
    hawlDaysRemaining,
    zakatDue
  };
}

// The hawl needs a date to run from. The shop does not enter one: the clock starts by
// itself the day the zakat base first stands above the nisab, and clears if the base
// falls back under it, so the year only counts while the wealth is really there.
export function withHawlClock(state) {
  if (!state || typeof state !== 'object') return state;
  const current = Number(state.settings?.zakatHawlStart) || 0;
  const eligible = computeZakat(state).eligible;
  if (eligible && !current) {
    return { ...state, settings: { ...state.settings, zakatHawlStart: Date.now() } };
  }
  if (!eligible && current) {
    return { ...state, settings: { ...state.settings, zakatHawlStart: 0 } };
  }
  return state;
}

export function computeMonthlyReport(state, monthKey = 'all') {
  const txs = monthKey === 'all'
    ? state.transactions
    : state.transactions.filter((t) => t.monthKey === monthKey);
  const dmgs = monthKey === 'all'
    ? state.damages
    : state.damages.filter((d) => d.monthKey === monthKey);

  let income = 0, expense = 0, maintenanceTotal = 0, maintenanceCount = 0;
  let goodsSales = 0, goodsSalesCost = 0, goodsPurchases = 0;
  let collected = 0, paidSuppliers = 0;
  const serviceCounts = {};
  const employeeStats = {};

  for (const tx of txs) {
    if (isIncomeType(tx.type)) income += tx.amount;
    if (isExpenseType(tx.type)) expense += tx.amount;
    if (tx.type === 'maintenance') {
      maintenanceTotal += tx.amount;
      maintenanceCount += 1;
      const key = tx.brand || tx.fault || tx.title || 'صيانة عامة';
      serviceCounts[key] = (serviceCounts[key] || 0) + tx.amount;
    }
    if (tx.type === 'accessory') {
      goodsSales += tx.amount;
      for (const item of tx.items || []) {
        goodsSalesCost += (item.buyPrice || 0) * (item.qty || 0);
      }
      const key = tx.brand || tx.title || 'مبيعات بضاعة';
      serviceCounts[key] = (serviceCounts[key] || 0) + tx.amount;
    }
    if (tx.type === 'income') {
      const key = tx.title || 'دخل عام';
      serviceCounts[key] = (serviceCounts[key] || 0) + tx.amount;
    }
    if (tx.type === 'purchase') goodsPurchases += tx.amount;
    if (tx.type === 'debt_collect') collected += tx.amount;
    if (tx.type === 'debt_pay') paidSuppliers += tx.amount;

    if (tx.employeeName) {
      if (!employeeStats[tx.employeeName]) {
        employeeStats[tx.employeeName] = { sales: 0, purchases: 0, count: 0 };
      }
      employeeStats[tx.employeeName].count += 1;
      if (isIncomeType(tx.type)) employeeStats[tx.employeeName].sales += tx.amount;
      if (tx.type === 'purchase') employeeStats[tx.employeeName].purchases += tx.amount;
    }
  }

  const damagesTotal = dmgs.reduce((s, d) => s + (d.totalLoss || 0), 0);
  const topServices = Object.entries(serviceCounts)
    .map(([name, total]) => ({ name, total }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 6);

  const employeesSummary = Object.entries(employeeStats)
    .map(([name, st]) => ({ name, ...st }))
    .sort((a, b) => b.sales - a.sales);

  const profitBreakdown = computeProfit(state, monthKey);

  // A repair is only profit after the parts it ate. The revenue line stays gross; the
  // cost side is reported next to it so the margin is visible.
  const maintenancePartsCost = roundMoney(profitBreakdown.parts);

  return {
    income: roundMoney(income),
    expense: roundMoney(expense),
    net: roundMoney(income - expense),
    profit: profitBreakdown.profit,
    profitBreakdown,
    maintenanceTotal,
    maintenanceCount,
    maintenancePartsCost,
    maintenanceProfit: roundMoney(maintenanceTotal - maintenancePartsCost),
    goodsSales,
    goodsSalesProfit: goodsSales - goodsSalesCost,
    goodsPurchases,
    damagesTotal,
    damagesCount: dmgs.length,
    collected,
    paidSuppliers,
    topServices,
    employeesSummary,
    zakat: computeZakat(state)
  };
}

export function formatMoney(val, currency = 'ج.م', hide = false) {
  if (hide) return '••••';
  // Stored values are integer piastres; the shop reads pounds.
  const num = fromMinor(val);
  const formatted = num.toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(num) ? 0 : 2,
    maximumFractionDigits: 2
  });
  return currency ? `${formatted} ${currency}` : formatted;
}
