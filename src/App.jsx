import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Home,
  Users,
  Calculator,
  BarChart3,
  MoreVertical,
  Eye,
  EyeOff,
  Palette,
  Lock,
  Plus,
  ShoppingCart,
  Wrench,
  Package,
  Wallet,
  Search,
  ChevronRight,
  ChevronLeft,
  Edit3,
  Trash2,
  UserCircle2,
  ArrowDownLeft,
  ArrowUpRight,
  Cloud,
  AlertTriangle,
  MessageCircle,
  Download,
  ReceiptText,
  X
} from 'lucide-react';
import {
  addTransaction,
  closeCurrentDay,
  computeDashboardStats,
  computeZakat,
  createInitialState,
  deleteDamage,
  deleteTransaction,
  formatMoney,
  MONEY_UNIT,
  toMinor,
  getTypeMeta,
  hasShopData,
  loadState,
  can,
  issueReceipt,
  recordDamage,
  resolveAccessRole,
  roleLabel,
  setEmployeeAccess,
  usersWithPin,
  saveState,
  STORAGE_KEY,
  updateTransaction,
  planTransactionDeletion,
  validateBackupPayload,
  withHawlClock,
  applyVaultRecalculation,
  planVaultRecalculation,
  moneyFromInput,
  removeParty,
  setPartyBalance,
  fromMinor
} from './data/accountingEngine';
import {
  clearStoredLicense,
  DEFAULT_DEVELOPER_NAME,
  DEFAULT_SUPPORT_DISPLAY,
  formatExpiryArabic,
  getOrCreateDeviceCode,
  getStoredLicenseStatus,
  getSupportConfig,
  LICENCE_RECHECK_MS,
  refreshLicense
} from './utils/licensing';
import {
  logoutCloudAccount,
  onCloudAuthChange
} from './utils/firebaseSync';
import {
  conflictNeedsAttention,
  conflictsNeedingAttention,
  dismissConflictEntry,
  enqueueMutations,
  extractRecordMutations,
  flushSyncQueue,
  getConflicts,
  getSyncQueue,
  mergeRemoteCollection,
  purgeNoiseConflicts,
  readSyncDiag,
  retryFailedSyncItems,
  getFailedSyncItems,
  runIdempotentMigrationV2,
  stopShopSyncV2,
  subscribeShopV2,
  uploadLocalStateToV2
} from './utils/syncEngineV2';
import ActivationScreen from './components/ActivationScreen';
import CreateAccountScreen from './components/CreateAccountScreen';
import TransactionModal from './components/TransactionModal';
import { ReceiptSheet, DayCloseSheet } from './components/PaperView';
import UserGate from './components/UserGate';
import { askInlinePanelsToClose, nextBackAction } from './utils/backNavigation';
import { clearSessionUserId, getSessionUserId, makePinRecord, markSessionVerified, setSessionUserId } from './utils/users';
import { verifyShopCredentials } from './utils/firebaseSync';
import VaultsView from './components/VaultsView';
import InventoryView from './components/InventoryView';
import RepairDeskView from './components/RepairDeskView';
import PartiesView from './components/PartiesView';
import ReportsZakatView from './components/ReportsZakatView';
import MoreSettingsView from './components/MoreSettingsView';

const THEME_ORDER = ['dark-gold', 'dark-emerald', 'dark-ocean', 'light-clean'];
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function formatDateTimeAr(ts) {
  if (!ts || Number(ts) <= 0) return 'لا يوجد';
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString();
  }
}

export default function App() {
  const [licenseStatus, setLicenseStatus] = useState(() => getStoredLicenseStatus());

  const [state, setState] = useState(() => loadState());
  const stateRef = useRef(state);
  stateRef.current = state;

  const [activeTab, setActiveTab] = useState('home'); // 'home' | 'debts' | 'zakat' | 'reports' | 'more' | 'inventory' | 'vaults'
  const [activeEmployeeId, setActiveEmployeeId] = useState(() => loadState().employees[0]?.id || '');

  // Home daily log search & filters
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all'); // 'all' | 'in' | 'out' | 'maintenance' | 'accessory' | 'expense'
  const [selectedMonth, setSelectedMonth] = useState('all');
  const [txModal, setTxModal] = useState(null); // null | { mode, editTx? }
  const [sessionUserId, setSessionUserIdState] = useState(() => getSessionUserId());
  // The app owns the back button: it closes what is open, then walks back through the tabs
  // he actually visited, and at the root it does nothing at all.
  const tabStackRef = useRef(['home']);
  const skipTabPushRef = useRef(false);
  const backHandlerRef = useRef(null);
  const [receiptTxId, setReceiptTxId] = useState(null);
  const [deletePlan, setDeletePlan] = useState(null);
  const [dayReportBatchId, setDayReportBatchId] = useState(null);
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalDraft, setGoalDraft] = useState('');

  // Data-protection modals & flows
  const [showCloudAuthOverlay, setShowCloudAuthOverlay] = useState(false);
  const [syncConflict, setSyncConflict] = useState(null); // { uid, email, username, remoteState, localState, localIsNewer }
  const [pendingBackup, setPendingBackup] = useState(null); // { normalized, summary }
  const [logoutModal, setLogoutModal] = useState(false);
  const [logoutBackedUp, setLogoutBackedUp] = useState(false);
  const [logoutForceConfirm, setLogoutForceConfirm] = useState(false);
  const [conflicts, setConflicts] = useState(() => getConflicts());
  const [showConflictsModal, setShowConflictsModal] = useState(false);
  const [pendingSyncCount, setPendingSyncCount] = useState(() => getSyncQueue().length);
  const [syncDiag, setSyncDiag] = useState(() => readSyncDiag());
  const [failedSyncItems, setFailedSyncItems] = useState(() => getFailedSyncItems());
  const [visibleTxLimit, setVisibleTxLimit] = useState(100);

  // Sync & Toast
  const [cloudUid, setCloudUid] = useState(null);
  const [syncStatus, setSyncStatus] = useState({ state: 'offline', label: 'محلي فقط' });
  const [toast, setToast] = useState(null);
  const syncPausedRef = useRef(false);
  const myDeviceIdRef = useRef(getOrCreateDeviceCode());

  const notify = (msg, kind = 'info') => {
    setToast({ msg, kind });
    setTimeout(() => setToast((cur) => (cur?.msg === msg ? null : cur)), 3200);
  };

  // Apply theme to document
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', state.settings.theme || 'dark-gold');
  }, [state.settings.theme]);

  // Re-evaluate the cached licence every 30s (so expiry lands without a reload), and
  // ask the server again on load, on every return to the app, and every
  // LICENCE_RECHECK_MS, which is what makes a remote revocation or renewal take effect
  // on a running device without waiting for a reload.
  useEffect(() => {
    const id = setInterval(() => {
      const next = getStoredLicenseStatus();
      setLicenseStatus((prev) => {
        if (prev.active && !next.active) {
          notify('انتهت مدة التفعيل أو تم إلغاؤها — راجع شاشة التفعيل', 'error');
        }
        return next;
      });
    }, 30000);
    let cancelled = false;
    const sync = async () => {
      const next = await refreshLicense();
      if (cancelled) return;
      setLicenseStatus((prev) => {
        if (prev?.active && next && !next.active && next.reason === 'revoked') {
          notify('تم إلغاء تفعيل الجهاز ده من المطور — البرنامج قفل. ابعت كود الجهاز للدعم لو ده مش متوقع.', 'error');
        }
        return next;
      });
    };
    sync();
    const remote = setInterval(sync, LICENCE_RECHECK_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') sync();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('online', onVisible);
    return () => {
      cancelled = true;
      clearInterval(id);
      clearInterval(remote);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('online', onVisible);
    };
  }, []);

  // Keep the zakat hawl clock honest: start it the first day the shop is above the
  // nisab, and clear it if the wealth drops below so it starts fresh later.
  useEffect(() => {
    const z = computeZakat(stateRef.current);
    const current = Number(stateRef.current.settings?.zakatHawlStart) || 0;
    if (z.eligible && !current) {
      commitState((prev) => ({ ...prev, settings: { ...prev.settings, zakatHawlStart: Date.now() } }));
    } else if (!z.eligible && current) {
      commitState((prev) => ({ ...prev, settings: { ...prev.settings, zakatHawlStart: 0 } }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.updatedAt]);

  const refreshQueueCount = (uid = cloudUid) => {
    setPendingSyncCount(getSyncQueue(uid || null).length);
  };

  const triggerQueueFlush = async (uid) => {
    if (!uid || syncPausedRef.current) return;
    const res = await flushSyncQueue(uid, setSyncStatus, {
      onConflict: () => {
        setConflicts(getConflicts());
      },
      onRemoteDeleteWins: (col, id) => {
        setState((local) => {
          const curArr = Array.isArray(local[col]) ? local[col] : [];
          if (!curArr.some((r) => r.id === id)) return local;
          const next = { ...local, [col]: curArr.filter((r) => r.id !== id) };
          try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
          return next;
        });
      },
      // A queued edit that reached the cloud too late: the cloud version is the truth and
      // this device takes it, without a conflict entry and without a write of its own.
      onRemoteNewerWins: (col, id, record) => {
        setState((local) => {
          const curArr = Array.isArray(local[col]) ? local[col] : [];
          const index = curArr.findIndex((r) => r.id === id);
          const nextArr = index === -1 ? [...curArr, record] : curArr.map((r, i) => (i === index ? { ...record } : r));
          const next = { ...local, [col]: nextArr };
          try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
          return next;
        });
      }
    });
    refreshQueueCount(uid);
    if (res?.conflicts?.length) {
      setConflicts(getConflicts());
    }
    return res;
  };

  const beginLiveCloudSync = async (uid, initialStateForMigration = null) => {
    if (!uid) return;
    // 1. Run idempotent one-time V2 migration if needed (resumes safely if interrupted, never touches legacy doc!)
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      try {
        await runIdempotentMigrationV2(uid, initialStateForMigration || stateRef.current, setSyncStatus);
      } catch {
        // Offline or network hiccup mid-migration -> will automatically retry on next reconnect with ZERO duplicates
      }
    }

    // 2. Flush any persistent offline mutations queued before reload/reconnect
    await triggerQueueFlush(uid);

    // 2b. Delete the conflict documents the old comparison left behind in the cloud
    purgeNoiseConflicts(uid).catch(() => {});

    // 3. Subscribe per-collection onSnapshot under shops/{uid}/{col}
    subscribeShopV2(uid, {
      onCollectionSnapshot: (col, remoteDocs) => {
        if (syncPausedRef.current) return;
        let foundConflicts = false;
        setState((local) => {
          if (local.account?.uid !== uid && hasShopData(local)) {
            return local;
          }
          const { mergedList, changed, newConflicts } = mergeRemoteCollection(
            col,
            local[col],
            remoteDocs,
            uid,
            myDeviceIdRef.current
          );
          if (newConflicts.length > 0) foundConflicts = true;
          if (!changed) return local;
          // Preserve default vaults/employees if remote collection is still completely empty
          if ((col === 'vaults' || col === 'employees') && mergedList.length === 0) {
            return local;
          }
          const next = reconcileVaultBalances({
            ...local,
            [col]: mergedList,
            updatedAt: Math.max(Number(local.updatedAt) || 0, ...mergedList.map((r) => Number(r.updatedAt) || 0))
          });
          try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
          return next;
        });
        if (foundConflicts) {
          setConflicts(getConflicts());
        }
      },
      onMetaSnapshot: ({ settings, moneyUnit, updatedAt }) => {
        if (syncPausedRef.current || !settings) return;
        setState((local) => {
          if (local.account?.uid !== uid && hasShopData(local)) return local;
          if (updatedAt <= (Number(local.updatedAt) || 0)) return local;
          const base = createInitialState();
          // Settings hold money too (gold price, monthly goal). A document written before
          // the piastre switch is in pounds; convert it so it does not arrive 100x small.
          const incoming = moneyUnit === MONEY_UNIT
            ? settings
            : {
                ...settings,
                goldPricePerGram: settings.goldPricePerGram !== undefined ? toMinor(settings.goldPricePerGram) : settings.goldPricePerGram,
                monthlyGoal: settings.monthlyGoal !== undefined ? toMinor(settings.monthlyGoal) : settings.monthlyGoal
              };
          const next = {
            ...local,
            settings: { ...base.settings, ...local.settings, ...incoming }
          };
          try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
          return next;
        });
      },
      onConflictsSnapshot: (mergedConflicts) => {
        setConflicts(mergedConflicts);
      },
      onStatus: (st) => setSyncStatus(st)
    });
  };

  // Listen to Firebase Auth state & subscribe to V2 per-record Firestore sync safely
  useEffect(() => {
    const unsubAuth = onCloudAuthChange((user) => {
      if (user?.uid) {
        const cur = stateRef.current;
        const alreadyLinkedSameUser = Boolean(cur.account?.cloud && cur.account?.uid === user.uid);
        if (alreadyLinkedSameUser && !syncPausedRef.current) {
          setCloudUid(user.uid);
          refreshQueueCount(user.uid);
          beginLiveCloudSync(user.uid, cur);
        } else if (!hasShopData(cur) && !cur.account) {
          setCloudUid(user.uid);
        }
      } else {
        setCloudUid(null);
        stopShopSyncV2();
        setSyncStatus({ state: 'offline', label: 'محلي فقط' });
      }
    });
    return () => {
      unsubAuth();
      stopShopSyncV2();
    };
  }, []);

  // Auto-flush persistent offline queue on reconnect & periodic retry (survives reload without duplicates!)
  useEffect(() => {
    if (!cloudUid) return;
    const handleOnline = async () => {
      try {
        await runIdempotentMigrationV2(cloudUid, stateRef.current, setSyncStatus);
      } catch { /* retry next time */ }
      await triggerQueueFlush(cloudUid);
    };
    const handleOffline = () => {
      const cnt = getSyncQueue(cloudUid).length;
      setSyncStatus({ state: 'offline', label: cnt > 0 ? `أوفلاين (${cnt} بالانتظار)` : 'أوفلاين' });
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    const interval = setInterval(() => {
      if (navigator.onLine && getSyncQueue(cloudUid).length > 0) {
        triggerQueueFlush(cloudUid);
      }
    }, 10000);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      clearInterval(interval);
    };
  }, [cloudUid]);

  // Commit state change synchronously + enqueue ONLY touched single records (NEVER writes whole shop!)
  // Once a shop has been through the balance review, its vault balances are derived from
  // the movements on every change, so they can never drift apart from the record again.
  const reconcileVaultBalances = (next) => {
    if (!next || !Array.isArray(next.vaults) || next.vaults.length === 0) return next;
    const optedIn = next.vaults.every((v) => v.openingBalance !== undefined && v.openingBalance !== null);
    if (!optedIn) return next;
    const plan = planVaultRecalculation(next);
    if (!plan.some((row) => row.differs)) return next;
    return applyVaultRecalculation(next);
  };

  const commitState = (updater, overrideUid = null) => {
    const prev = stateRef.current;
    const nextRaw = reconcileVaultBalances(withHawlClock(typeof updater === 'function' ? updater(prev) : updater));
    const { stampedNext, mutations } = extractRecordMutations(prev, nextRaw);
    const saved = saveState(stampedNext);
    setState(saved);

    const targetUid = overrideUid || cloudUid;
    if (targetUid && !syncPausedRef.current && mutations.length > 0) {
      enqueueMutations(targetUid, mutations);
      refreshQueueCount(targetUid);
      if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        triggerQueueFlush(targetUid);
      } else {
        const cnt = getSyncQueue(targetUid).length;
        setSyncStatus({ state: 'offline', label: `أوفلاين (${cnt} بالانتظار)` });
      }
    }
    return saved;
  };

  // Download JSON backup file without altering storage keys
  const triggerBackupDownload = (targetState, prefix = 'elbahr-backup') => {
    const blob = new Blob([JSON.stringify(targetState, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 16);
    a.download = `${prefix}-${stamp}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportBackup = () => {
    try {
      const updated = commitState((prev) => ({
        ...prev,
        settings: { ...prev.settings, lastBackupAt: Date.now() }
      }));
      triggerBackupDownload(updated, 'elbahr-backup');
      notify('تم تنزيل النسخة الاحتياطية بنجاح', 'success');
      return true;
    } catch (err) {
      triggerBackupDownload(stateRef.current, 'elbahr-backup');
      notify(err.message || 'تم تنزيل النسخة الاحتياطية', 'success');
      return true;
    }
  };

  const handleAuthSuccess = async ({ mode, uid, email, username, shopName, remoteState }) => {
    const current = loadState();
    const localHasData = hasShopData(current);

    if (mode === 'register') {
      // Preserve ALL existing local shop data when creating/linking a new cloud account!
      const base = createInitialState();
      const nextState = {
        ...base,
        ...current,
        account: { username, email, uid, cloud: true, createdAt: new Date().toISOString() },
        settings: {
          ...base.settings,
          ...current.settings,
          shopName: shopName || (current.settings?.shopName !== 'محلي' ? current.settings?.shopName : username)
        }
      };
      const saved = saveState(nextState);
      syncPausedRef.current = false;
      setState(saved);
      setCloudUid(uid);
      setShowCloudAuthOverlay(false);
      setActiveEmployeeId(saved.employees[0]?.id || '');
      await uploadLocalStateToV2(uid, saved, setSyncStatus);
      await beginLiveCloudSync(uid, saved);
      notify(
        localHasData
          ? `تم ربط الحساب السحابي ورفع بيانات محلك (${saved.transactions.length} حركة) بنجاح!`
          : `تم إنشاء حساب ${saved.settings.shopName} وتفعيل المزامنة أونلاين!`,
        'success'
      );
      return;
    }

    // mode === 'login': Compare local updatedAt vs remoteState.updatedAt — NEVER overwrite local data without asking!
    const remoteHasData = Boolean(
      remoteState && typeof remoteState === 'object' && (hasShopData(remoteState) || Number(remoteState.updatedAt) > 0)
    );
    const localUpdatedAt = Number(current.updatedAt) || 0;
    const remoteUpdatedAt = Number(remoteState?.updatedAt) || 0;

    if (localHasData && (!remoteHasData || localUpdatedAt > remoteUpdatedAt || current.account?.uid !== uid)) {
      syncPausedRef.current = true;
      setSyncConflict({
        uid,
        email,
        username,
        remoteState: remoteHasData ? remoteState : null,
        localState: current,
        localUpdatedAt,
        remoteUpdatedAt,
        localIsNewer: !remoteHasData || localUpdatedAt >= remoteUpdatedAt
      });
      return;
    }

    // Device has no local shop data (or exact same linked account with newer cloud data): safe to hydrate remote
    const base = createInitialState();
    const hydrated = remoteHasData
      ? {
          ...base,
          ...remoteState,
          account: { username, email, uid, cloud: true, createdAt: remoteState.account?.createdAt || new Date().toISOString() },
          settings: { ...base.settings, ...(remoteState.settings || {}) }
        }
      : {
          ...base,
          ...current,
          account: { username, email, uid, cloud: true, createdAt: new Date().toISOString() }
        };
    const saved = saveState(hydrated, remoteHasData);
    syncPausedRef.current = false;
    setState(saved);
    setCloudUid(uid);
    setShowCloudAuthOverlay(false);
    setActiveEmployeeId(saved.employees[0]?.id || '');
    if (!remoteHasData) {
      await uploadLocalStateToV2(uid, saved, setSyncStatus);
    }
    await beginLiveCloudSync(uid, saved);
    notify(`تم تسجيل الدخول ومزامنة بيانات ${saved.settings.shopName} بنجاح`, 'success');
  };

  const handleResolveSyncConflict = async (choice) => {
    if (!syncConflict) return;
    const { uid, email, username, remoteState, localState } = syncConflict;

    if (choice === 'cancel') {
      await logoutCloudAccount();
      setSyncConflict(null);
      syncPausedRef.current = false;
      notify('تم إلغاء الدخول والاحتفاظ ببيانات جهازك زي ما هي', 'info');
      return;
    }

    if (choice === 'upload-local') {
      const base = createInitialState();
      const next = {
        ...base,
        ...localState,
        account: { username, email, uid, cloud: true, createdAt: localState.account?.createdAt || new Date().toISOString() },
        settings: { ...base.settings, ...(localState.settings || {}) }
      };
      const saved = saveState(next);
      setState(saved);
      setCloudUid(uid);
      setSyncConflict(null);
      setShowCloudAuthOverlay(false);
      syncPausedRef.current = false;
      await uploadLocalStateToV2(uid, saved, setSyncStatus);
      await beginLiveCloudSync(uid, saved);
      notify(`تم رفع بيانات الجهاز (${saved.transactions.length} حركة) للسحابة بنجاح`, 'success');
      return;
    }

    if (choice === 'use-remote') {
      // Auto-download safety backup of local data before replacing with cloud
      if (hasShopData(localState)) {
        triggerBackupDownload(localState, 'elbahr-auto-backup-before-cloud-sync');
      }
      const base = createInitialState();
      const hydrated = remoteState
        ? {
            ...base,
            ...remoteState,
            account: { username, email, uid, cloud: true, createdAt: remoteState.account?.createdAt || new Date().toISOString() },
            settings: { ...base.settings, ...(remoteState.settings || {}) }
          }
        : {
            ...base,
            account: { username, email, uid, cloud: true, createdAt: new Date().toISOString() }
          };
      const saved = saveState(hydrated, Boolean(remoteState));
      setState(saved);
      setCloudUid(uid);
      setSyncConflict(null);
      setShowCloudAuthOverlay(false);
      setActiveEmployeeId(saved.employees[0]?.id || '');
      syncPausedRef.current = false;
      await beginLiveCloudSync(uid, saved);
      notify('تم استبدال الجهاز ببيانات السحابة (واتحفظت نسخة احتياطية من المحلي تلقائياً)', 'success');
    }
  };

  const handleSelectBackupFile = (parsed) => {
    const result = validateBackupPayload(parsed);
    if (!result.valid) {
      notify(result.error, 'error');
      return;
    }
    setPendingBackup(result);
  };

  const handleConfirmRestoreBackup = () => {
    if (!pendingBackup) return;
    // Automatically export a safety backup of the current state BEFORE replacing!
    if (hasShopData(state)) {
      triggerBackupDownload(state, 'elbahr-auto-backup-before-restore');
    }
    const preservedAccount = state.account || pendingBackup.normalized.account || null;
    const restored = {
      ...pendingBackup.normalized,
      account: preservedAccount,
      settings: {
        ...pendingBackup.normalized.settings,
        lastBackupAt: Date.now()
      }
    };
    commitState(restored);
    setActiveEmployeeId(restored.employees[0]?.id || '');
    setPendingBackup(null);
    notify('تم استرجاع النسخة الاحتياطية بنجاح (مع حفظ نسخة من الحالة السابقة تلقائياً)', 'success');
  };

  const handleConfirmLogout = async () => {
    // Logout ONLY clears the account session — NEVER wipes shop data from localStorage!
    stopShopSyncV2();
    if (cloudUid) {
      await logoutCloudAccount();
    }
    setCloudUid(null);
    const sessionCleared = saveState({ ...stateRef.current, account: null }, true);
    setState(sessionCleared);
    setLogoutModal(false);
    setLogoutBackedUp(false);
    setLogoutForceConfirm(false);
    setActiveTab('home');
    notify('تم تسجيل الخروج من جلسة الحساب — بيانات المحل محفوظة على الجهاز', 'success');
  };

  const handleRestoreConflictVersion = (conflict) => {
    const { col, recordId, loser } = conflict;
    if (!col || !recordId || !loser) return;
    commitState((prev) => {
      const arr = Array.isArray(prev[col]) ? prev[col] : [];
      const exists = arr.some((r) => r.id === recordId);
      const restoredRecord = { ...loser, id: recordId, deleted: false, updatedAt: Date.now() };
      return {
        ...prev,
        [col]: exists ? arr.map((r) => (r.id === recordId ? restoredRecord : r)) : [restoredRecord, ...arr]
      };
    });
    setConflicts(dismissConflictEntry(conflict.id, cloudUid));
    notify('تم استعادة النسخة القديمة ومزامنتها بنجاح', 'success');
  };

  const months = useMemo(() => {
    const set = new Set();
    state.transactions.forEach((t) => set.add(t.monthKey));
    return ['all', ...Array.from(set).sort().reverse()];
  }, [state.transactions]);

  const stats = useMemo(() => computeDashboardStats(state, selectedMonth), [state, selectedMonth]);

  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return state.transactions.filter((t) => {
      if (selectedMonth !== 'all' && t.monthKey !== selectedMonth) return false;
      if (typeFilter === 'in' && !['income', 'maintenance', 'accessory', 'debt_collect', 'vault_deposit'].includes(t.type)) return false;
      if (typeFilter === 'out' && !['expense', 'purchase', 'debt_pay', 'vault_withdraw'].includes(t.type)) return false;
      if (!['all', 'in', 'out'].includes(typeFilter) && t.type !== typeFilter) return false;
      if (q) {
        const hay = `${t.title} ${t.partyName} ${t.brand} ${t.deviceModel} ${t.fault} ${t.notes} ${t.employeeName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [state.transactions, selectedMonth, typeFilter, searchQuery]);

  const renderSyncConflictModal = () => {
    if (!syncConflict) return null;
    const localTxCount = syncConflict.localState?.transactions?.length || 0;
    const localProdCount = syncConflict.localState?.products?.length || 0;
    const remoteTxCount = syncConflict.remoteState?.transactions?.length || 0;
    const remoteProdCount = syncConflict.remoteState?.products?.length || 0;
    return (
      <div className="modal-backdrop">
        <div className="modal-card" onClick={(e) => e.stopPropagation()}>
          <div className="modal-head">
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--primary)' }}>
              <AlertTriangle size={20} />
              قرار المزامنة قبل الاستبدال
            </h3>
          </div>

          <p style={{ fontSize: '0.9rem', fontWeight: 700, marginBottom: 14, lineHeight: 1.7 }}>
            {syncConflict.localIsNewer
              ? 'في شغل على الجهاز أحدث من السحابة. ترفعه ولا تستبدله؟'
              : 'في شغل محفوظ على الجهاز وشغل أحدث على السحابة. ترفع بيانات الجهاز ولا تستبدلها ببيانات السحابة؟'}
          </p>

          <div className="card" style={{ background: 'var(--surface-2)', padding: 12, marginBottom: 10 }}>
            <div style={{ fontWeight: 800, color: 'var(--green)', marginBottom: 4 }}>بيانات الجهاز الحالي (المحلي)</div>
            <div className="stat-row" style={{ padding: '4px 0' }}>
              <span className="text-muted">عدد الحركات</span>
              <strong>{localTxCount} حركة</strong>
            </div>
            <div className="stat-row" style={{ padding: '4px 0' }}>
              <span className="text-muted">عدد المنتجات</span>
              <strong>{localProdCount} صنف</strong>
            </div>
            <div className="stat-row" style={{ padding: '4px 0' }}>
              <span className="text-muted">آخر تعديل</span>
              <span>{formatDateTimeAr(syncConflict.localUpdatedAt)}</span>
            </div>
          </div>

          <div className="card" style={{ background: 'var(--surface-2)', padding: 12, marginBottom: 14 }}>
            <div style={{ fontWeight: 800, color: 'var(--cyan)', marginBottom: 4 }}>بيانات السحابة ({syncConflict.username})</div>
            <div className="stat-row" style={{ padding: '4px 0' }}>
              <span className="text-muted">عدد الحركات</span>
              <strong>{remoteTxCount} حركة</strong>
            </div>
            <div className="stat-row" style={{ padding: '4px 0' }}>
              <span className="text-muted">عدد المنتجات</span>
              <strong>{remoteProdCount} صنف</strong>
            </div>
            <div className="stat-row" style={{ padding: '4px 0' }}>
              <span className="text-muted">آخر تعديل</span>
              <span>{syncConflict.remoteState ? formatDateTimeAr(syncConflict.remoteUpdatedAt) : 'لا توجد بيانات سحابية بعد'}</span>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <button className="btn btn-primary btn-block" onClick={() => handleResolveSyncConflict('upload-local')}>
              رفع بيانات الجهاز للسحابة ({localTxCount} حركة)
            </button>
            <button className="btn btn-danger btn-block" onClick={() => handleResolveSyncConflict('use-remote')}>
              استبدال الجهاز ببيانات السحابة ({remoteTxCount} حركة)
            </button>
            <button className="btn btn-secondary btn-block" onClick={() => handleResolveSyncConflict('cancel')}>
              إلغاء (الاحتفاظ بالمحلي دون تغيير)
            </button>
          </div>
        </div>
      </div>
    );
  };

  // 1. Gate: Device License Activation
  if (!licenseStatus.active) {
    return (
      <>
        {toast && <div className={`toast ${toast.kind}`}>{toast.msg}</div>}
        <ActivationScreen
          reason={licenseStatus.reason}
          onActivated={() => setLicenseStatus(getStoredLicenseStatus())}
          onNotify={notify}
        />
      </>
    );
  }

  // 2. Gate: Cloud / Local Account Screen (also used as non-destructive Cloud Link overlay!)
  if (!state.account || showCloudAuthOverlay) {
    return (
      <>
        {toast && <div className={`toast ${toast.kind}`}>{toast.msg}</div>}
        <CreateAccountScreen
          existingState={state}
          isLinkingOverlay={Boolean(state.account && showCloudAuthOverlay)}
          onAuthSuccess={handleAuthSuccess}
          onOfflineAccount={({ username, shopName }) => {
            commitState((prev) => ({
              ...prev,
              account: { username, cloud: false, createdAt: new Date().toISOString() },
              settings: { ...prev.settings, shopName: shopName || prev.settings.shopName }
            }));
            setShowCloudAuthOverlay(false);
            notify(`أهلاً بيك في ${shopName || state.settings.shopName} (وضع محلي)`, 'success');
          }}
          onCancel={() => setShowCloudAuthOverlay(false)}
        />
        {/* Owner Sync Conflicts Log Modal */}
      {showConflictsModal && (
        <div className="modal-backdrop" onClick={() => setShowConflictsModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertTriangle size={19} color="var(--primary)" />
                سجل المزامنة ({conflicts.length})
              </h3>
              <button className="icon-square-btn" onClick={() => setShowConflictsModal(false)}>
                <X size={17} />
              </button>
            </div>
            {conflicts.length === 0 ? (
              <div className="empty-state">مفيش حاجة مسجلة في السجل</div>
            ) : (
              <div className="tx-list" style={{ maxHeight: '60vh', overflowY: 'auto' }}>
                {conflicts.map((c) => (
                  <div key={c.id} className="card" style={{ background: 'var(--surface-2)', padding: 12, marginBottom: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6, fontSize: '0.82rem' }}>
                      <strong className="text-gold">
                        {c.col} • {c.winner?.title || c.winner?.name || c.recordId}
                        <span className="text-muted" style={{ fontWeight: 400 }}>
                          {' '}— {conflictNeedsAttention(c) ? 'محتاج قرارك' : 'اتصلح تلقائياً (الأحدث اتسجل)'}
                        </span>
                      </strong>
                      <span className="text-muted">{formatDateTimeAr(c.detectedAt)}</span>
                    </div>
                    <div className="stat-row" style={{ padding: '4px 0', fontSize: '0.8rem' }}>
                      <span className="text-green">النسخة المعتمدة (الأحدث):</span>
                      <strong>
                        {c.winner?.title || c.winner?.name || ''} {c.winner?.amount !== undefined ? `(${c.winner.amount})` : c.winner?.balance !== undefined ? `(${c.winner.balance})` : ''}
                      </strong>
                    </div>
                    <div className="stat-row" style={{ padding: '4px 0', fontSize: '0.8rem' }}>
                      <span className="text-red">النسخة القديمة المحفوظة:</span>
                      <strong>
                        {c.loser?.title || c.loser?.name || ''} {c.loser?.amount !== undefined ? `(${c.loser.amount})` : c.loser?.balance !== undefined ? `(${c.loser.balance})` : ''}
                      </strong>
                    </div>
                    <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                      <button className="mini-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={() => handleRestoreConflictVersion(c)}>
                        استعادة النسخة القديمة
                      </button>
                      <button
                        className="mini-btn"
                        style={{ flex: 1, justifyContent: 'center' }}
                        onClick={() => setConflicts(dismissConflictEntry(c.id, cloudUid))}
                      >
                        تأكيد وإخفاء
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {renderSyncConflictModal()}
      </>
    );
  }

  const hide = state.settings.hideAmounts;
  const cur = state.settings.currency;
  const activeEmployee = state.employees.find((e) => e.id === activeEmployeeId) || state.employees[0];
  const sessionUser = state.employees.find((e) => e.id === sessionUserId) || null;
  const accessRole = resolveAccessRole(state, sessionUser || activeEmployee);
  const allow = (capability) => can(accessRole, capability);
  const pinGateOn = usersWithPin(state).length > 0;
  // The app remembers who was working. The PIN is asked when someone switches, not every
  // time the shop opens the app.
  const needsUserPick = pinGateOn && !sessionUser;
  const shopHasCloud = Boolean(state.account?.cloud && state.account?.email);

  const handleSignedIn = (employee) => {
    setSessionUserId(employee.id);
    markSessionVerified();
    setSessionUserIdState(employee.id);
    setActiveEmployeeId(employee.id);
    notify(`أهلاً ${employee.name} — ${roleLabel(resolveAccessRole(state, employee))}`, 'success');
  };

  const ownerOnly = (what) => {
    if (accessRole === 'owner') return true;
    notify(`${what} من حق صاحب المحل بس`, 'error');
    return false;
  };

  const handleSwitchUser = () => {
    clearSessionUserId();
    setSessionUserIdState('');
    setActiveTab('home');
  };

  const handleSetOwnerPin = async (employee, pin) => {
    const record = await makePinRecord(pin);
    commitState((prev) => setEmployeeAccess(prev, employee.id, { pinHash: record.pinHash, pinSalt: record.pinSalt }, accessRole));
    setSessionUserId(employee.id);
    markSessionVerified();
    setSessionUserIdState(employee.id);
    setActiveEmployeeId(employee.id);
    notify('تم حفظ رقم صاحب المحل السري', 'success');
  };

  // Recovery: the shop's own cloud credentials prove it is the owner, then the PIN clears.
  const handleClearOwnerPin = async (employee, { email, password }) => {
    if (resolveAccessRole(stateRef.current, employee) !== 'owner') {
      return { ok: false, reason: 'not_owner' };
    }
    const check = await verifyShopCredentials(email, password);
    if (!check.ok) return check;
    commitState((prev) => setEmployeeAccess(prev, employee.id, { pinHash: '', pinSalt: '' }, 'owner'));
    return { ok: true };
  };

  const handleSetUserAccess = async (employee, { accessRole: nextRole, pin }) => {
    try {
      const patch = {};
      if (nextRole) patch.accessRole = nextRole;
      if (pin === '') {
        patch.pinHash = '';
        patch.pinSalt = '';
      } else if (pin) {
        const record = await makePinRecord(pin);
        patch.pinHash = record.pinHash;
        patch.pinSalt = record.pinSalt;
      }
      commitState((prev) => setEmployeeAccess(prev, employee.id, patch, accessRole));
      notify(pin ? `تم تحديث صلاحيات ${employee.name} ورقمه السري` : `تم تحديث صلاحيات ${employee.name}`, 'success');
    } catch (err) {
      notify(err.message, 'error');
    }
  };
  const goalPct = state.settings.monthlyGoal > 0
    ? Math.max(0, Math.min(100, Math.round((stats.currentMonthNet / state.settings.monthlyGoal) * 100)))
    : 0;

  const todayFormatted = new Intl.DateTimeFormat('ar-EG', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  }).format(new Date());

  const cycleTheme = () => {
    const idx = THEME_ORDER.indexOf(state.settings.theme || 'dark-gold');
    const next = THEME_ORDER[(idx + 1) % THEME_ORDER.length];
    commitState((prev) => ({ ...prev, settings: { ...prev.settings, theme: next } }));
  };

  const handleSaveTx = (payload) => {
    if (txModal?.editTx) {
      commitState((prev) => updateTransaction(prev, txModal.editTx.id, payload));
      notify('تم تعديل الحركة وتحديث الأرصدة', 'success');
    } else {
      commitState((prev) => addTransaction(prev, payload));
      notify('تم تسجيل الحركة بنجاح', 'success');
    }
    setTxModal(null);
  };

  // He can correct any movement he made. The app shows the consequence first — which vault,
  // from what to what, and whether it lands below zero — and never forbids the correction.
  const handleDeleteTx = (txId) => {
    try {
      setDeletePlan(planTransactionDeletion(stateRef.current, txId));
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const confirmDeleteTx = () => {
    if (!deletePlan) return;
    try {
      commitState((prev) => deleteTransaction(prev, deletePlan.tx.id));
      notify('تم حذف الحركة وعكس الأرصدة', 'success');
    } catch (err) {
      notify(err.message, 'error');
    }
    setDeletePlan(null);
  };

  const handleCloseDay = () => {
    try {
      const next = closeCurrentDay(stateRef.current);
      commitState(next);
      setDayReportBatchId(next.batches[0]?.id || null);
      notify('تم تقفيل اليوم وحماية الحركات بنجاح', 'success');
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleOpenReceipt = (txId) => {
    setReceiptTxId(txId);
  };

  const handleIssueReceipt = (tx) => {
    try {
      commitState((prev) => issueReceipt(prev, tx.id));
      notify(`تم إصدار إيصال رقم ${tx.receiptNumber || ''}`.trim(), 'success');
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  useEffect(() => {
    if (sessionUser && activeEmployeeId !== sessionUser.id) setActiveEmployeeId(sessionUser.id);
  }, [sessionUser?.id]);

  useEffect(() => {
    const tick = () => {
      setSyncDiag(readSyncDiag());
      setFailedSyncItems(getFailedSyncItems());
      if (!cloudUid || syncPausedRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (getSyncQueue(cloudUid).length === 0) return;
      triggerQueueFlush(cloudUid);
    };
    const timer = setInterval(tick, 30000);
    return () => clearInterval(timer);
  }, [cloudUid]);

  useEffect(() => {
    const stack = tabStackRef.current;
    if (skipTabPushRef.current) {
      skipTabPushRef.current = false;
      return;
    }
    if (stack[stack.length - 1] !== activeTab) stack.push(activeTab);
  }, [activeTab]);

  const handleBackPress = () => {
    const hasSheet = askInlinePanelsToClose();
    const backdrops = typeof document !== 'undefined' ? document.querySelectorAll('.modal-backdrop') : [];
    const action = nextBackAction({
      tabStack: tabStackRef.current,
      hasSheet,
      hasModal: backdrops.length > 0
    });
    if (action.type === 'sheet') return;
    if (action.type === 'modal') {
      // Click the topmost backdrop: that is the app's own close path, so nothing is lost.
      const top = backdrops[backdrops.length - 1];
      if (top) top.click();
      return;
    }
    if (action.type === 'tab') {
      tabStackRef.current.pop();
      skipTabPushRef.current = true;
      setActiveTab(action.to);
    }
    // 'none': the root screen. Nothing happens, and the app is not left.
  };
  backHandlerRef.current = handleBackPress;

  // Keep one history entry of our own in front of the page, so a back press is delivered to
  // the app instead of unloading it. It is restored on every press, so it never runs out.
  useEffect(() => {
    try {
      window.history.pushState({ hesabatiAppGuard: true }, '');
    } catch {
      /* a browser that refuses pushState simply keeps its own behaviour */
    }
    const onPop = () => {
      try {
        window.history.pushState({ hesabatiAppGuard: true }, '');
      } catch {
        /* ignore */
      }
      backHandlerRef.current?.();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const needsBackupReminder =
    hasShopData(state) &&
    (!state.settings.lastBackupAt || Date.now() - Number(state.settings.lastBackupAt) >= SEVEN_DAYS_MS);

  const monthPosition = months.indexOf(selectedMonth);

  const navItems = [
    { id: 'home', label: 'الرئيسية', icon: Home },
    { id: 'inventory', label: 'البضاعة والتوالف', icon: Package, desktopOnly: true },
    { id: 'vaults', label: 'الخزن والبنوك', icon: Wallet, desktopOnly: true },
    { id: 'debts', label: 'الديون والأفراد', icon: Users },
    { id: 'zakat', label: 'الزكاة', icon: Calculator, capability: 'view_reports' },
    { id: 'reports', label: 'التقرير', icon: BarChart3, capability: 'view_reports' },
    { id: 'more', label: 'المزيد', icon: MoreVertical }
  ].filter((item) => !item.capability || allow(item.capability));

  // 3. Gate: who is using the shop on this phone (only once someone has a PIN)
  if (needsUserPick) {
    return (
      <>
        {toast && <div className={`toast ${toast.kind}`}>{toast.msg}</div>}
        <UserGate
          state={state}
          onSignedIn={handleSignedIn}
          onNotify={notify}
          onSetPin={handleSetOwnerPin}
          onClearOwnerPin={handleClearOwnerPin}
          canRecover={shopHasCloud}
          shopEmail={state.account?.email || ''}
        />
      </>
    );
  }

  return (
    <div className="app-shell">
      {toast && <div className={`toast ${toast.kind}`}>{toast.msg}</div>}

      {/* Desktop Sidebar */}
      <aside className="desktop-sidebar">
        <div className="sidebar-brand">
          <h2>البحر برو • {state.settings.shopName}</h2>
          <span>مطور البرنامج: {DEFAULT_DEVELOPER_NAME}</span>
          <div style={{ marginTop: 8, display: 'flex', gap: 5, flexWrap: 'wrap' }}>
            <span className="pill-badge green" style={{ fontSize: '0.7rem' }}>
              {formatExpiryArabic(licenseStatus.license?.expiresAt)}
            </span>
            <span className="pill-badge" style={{ fontSize: '0.7rem' }}>
              <Cloud size={11} /> {syncStatus.label}
            </span>
          </div>
        </div>

        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              className={`nav-item-desktop ${activeTab === item.id ? 'active' : ''}`}
              onClick={() => setActiveTab(item.id)}
            >
              <Icon size={18} />
              {item.label}
            </button>
          );
        })}

        <div style={{ marginTop: 'auto', paddingTop: 12, borderTop: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <label className="form-label" style={{ fontSize: '0.75rem', marginBottom: 0 }}>الموظف النشط بالوردية</label>
          <select
            className="select"
            style={{ padding: '7px 10px', fontSize: '0.84rem' }}
            value={activeEmployeeId}
            onChange={(e) => setActiveEmployeeId(e.target.value)}
          >
            {state.employees.map((e) => (
              <option key={e.id} value={e.id}>{e.name}</option>
            ))}
          </select>
          <button
            className="btn btn-success btn-block"
            style={{ padding: '8px 10px', fontSize: '0.8rem' }}
            onClick={() => {
              const wa = String(getSupportConfig().developerWhatsapp || '201002507970').replace(/[^\d]/g, '');
              const msg = encodeURIComponent(
                `السلام عليكم، محتاج دعم فني لبرنامج البحر برو.\nكود الجهاز: ${getOrCreateDeviceCode()}`
              );
              window.open(`https://wa.me/${wa}?text=${msg}`, '_blank', 'noopener,noreferrer');
            }}
          >
            <MessageCircle size={15} /> دعم فني: {DEFAULT_SUPPORT_DISPLAY}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="main-area">
        {/* Top Bar */}
        <header className="top-header">
          <div className="header-meta">
            <h1>البحر برو <span style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--text)' }}>• {state.settings.shopName}</span></h1>
            <div className="header-sub" style={{ color: 'var(--gold)', fontWeight: 700 }}>
              مطور البرنامج: {DEFAULT_DEVELOPER_NAME}
            </div>
            <div className="header-sub">دفتر حساب المحل • {todayFormatted}</div>
            <div className="header-badges">
              <span className="pill-badge green">التفعيل: {formatExpiryArabic(licenseStatus.license?.expiresAt)}</span>
              <span className="pill-badge gold">
                <UserCircle2 size={13} />
                الوردية: {sessionUser?.name || activeEmployee?.name || 'صاحب المحل'}
              </span>
              <span className="pill-badge">
                <Cloud size={12} /> {syncStatus.label}
              </span>
              {conflictsNeedingAttention(conflicts).length > 0 && (
                <button
                  type="button"
                  className="pill-badge red"
                  style={{ cursor: 'pointer', whiteSpace: 'nowrap' }}
                  onClick={() => setShowConflictsModal(true)}
                >
                  <AlertTriangle size={12} /> تعديلين متعارضين على نفس السجل — اضغط للمراجعة
                </button>
              )}
            </div>
          </div>

          <div className="header-actions">
            <button
              className={`chip-btn ${hide ? 'active' : ''}`}
              onClick={() => commitState((p) => ({ ...p, settings: { ...p.settings, hideAmounts: !p.settings.hideAmounts } }))}
            >
              {hide ? <Eye size={15} /> : <EyeOff size={15} />}
              {hide ? 'إظهار المبالغ' : 'إخفاء المبلغ'}
            </button>
            <button className="chip-btn" onClick={cycleTheme}>
              <Palette size={15} /> الألوان
            </button>
          </div>
        </header>

        {/* 7-Day Browser Data-Loss Protection Reminder */}
        {needsBackupReminder && (
          <div
            className="card"
            style={{
              background: 'var(--danger-bg)',
              borderColor: 'rgba(248,113,113,0.45)',
              padding: '10px 14px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.82rem', fontWeight: 700, color: 'var(--red)', flex: 1, minWidth: 200 }}>
              <AlertTriangle size={17} style={{ flexShrink: 0 }} />
              <span>تنبيه: مسح بيانات المتصفح بيمسح المحل — مفيش نسخة احتياطية محفوظة في آخر 7 أيام.</span>
            </div>
            <button className="btn btn-primary" style={{ padding: '7px 13px', fontSize: '0.82rem' }} onClick={handleExportBackup}>
              <Download size={14} /> تصدير نسخة الآن
            </button>
          </div>
        )}

        {/* TAB: HOME */}
        {activeTab === 'home' && (
          <>
            {/* Shift Employee quick switcher on mobile + Close Day */}
            <div className="close-day-row">
              {allow('close_day') ? (
                <button className="close-day-btn" onClick={handleCloseDay}>
                  <Lock size={17} />
                  تقفيل اليوم ({stats.openTxCount} حركة مفتوحة)
                </button>
              ) : null}
              {allow('view_reports') ? (
                <button className="chip-btn" style={{ padding: '11px 13px', borderRadius: 14 }} onClick={() => setActiveTab('reports')}>
                  سجل التقفيلات
                </button>
              ) : null}
            </div>

            {/* 3x3 KPI Cards */}
            <section className="kpi-grid">
              <div className="kpi-card">
                <span className="kpi-label">دخل اليوم</span>
                <span className="kpi-val text-green">{formatMoney(stats.todayIncome, cur, hide)}</span>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">مصروف اليوم</span>
                <span className="kpi-val text-red">{formatMoney(stats.todayExpense, cur, hide)}</span>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">ربح اليوم</span>
                <span className="kpi-val text-gold">{formatMoney(stats.todayProfit, cur, hide || !allow('view_profit'))}</span>
              </div>

              <div className="kpi-card">
                <span className="kpi-label">إجمالي الدخل</span>
                <span className="kpi-val text-green">{formatMoney(stats.totalIncome, cur, hide)}</span>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">إجمالي المصروف</span>
                <span className="kpi-val text-red">{formatMoney(stats.totalExpense, cur, hide)}</span>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">الربح الصافي</span>
                <span className="kpi-val text-gold">{formatMoney(stats.profit, cur, hide || !allow('view_profit'))}</span>
              </div>

              <div className="kpi-card">
                <span className="kpi-label">في الخزن</span>
                <span className="kpi-val text-green">{formatMoney(stats.totalCash, cur, hide)}</span>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">في البنوك والمحافظ</span>
                <span className="kpi-val text-gold">{formatMoney(stats.totalBanks, cur, hide)}</span>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">إجمالي الفلوس</span>
                <span className="kpi-val text-gold">{formatMoney(stats.totalMoney, cur, hide)}</span>
              </div>
            </section>

            {/* Monthly Goal — it is measured on profit, so a seller does not see it */}
            {allow('view_profit') ? (
            <section className="goal-card">
              <div className="goal-top">
                <span style={{ fontWeight: 700 }}>هدف الشهر</span>
                {editingGoal ? (
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input
                      type="number"
                      className="input"
                      style={{ width: 110, padding: '4px 8px', fontSize: '0.84rem' }}
                      value={goalDraft}
                      onChange={(e) => setGoalDraft(e.target.value)}
                    />
                    <button
                      className="mini-btn"
                      onClick={() => {
                        commitState((p) => ({ ...p, settings: { ...p.settings, monthlyGoal: moneyFromInput(goalDraft) } }));
                        setEditingGoal(false);
                      }}
                    >
                      حفظ
                    </button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="text-gold" style={{ fontWeight: 700 }}>
                      {state.settings.monthlyGoal > 0
                        ? `${formatMoney(stats.currentMonthNet, '', hide)} من ${formatMoney(state.settings.monthlyGoal, cur, hide)} (${goalPct}%)`
                        : 'مش متحدد'}
                    </span>
                    <button
                      className="mini-btn"
                      onClick={() => {
                        setGoalDraft(String(fromMinor(state.settings.monthlyGoal || 25000)));
                        setEditingGoal(true);
                      }}
                    >
                      تعديل
                    </button>
                  </div>
                )}
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${goalPct}%` }} />
              </div>
            </section>
            ) : null}

            {/* Employee Quick Incoming / Outgoing Actions */}
            <section className="actions-grid">
              <button className="action-btn primary" onClick={() => setTxModal({ mode: 'income' })}>
                <Plus size={16} /> عملية (داخل)
              </button>
              <button className="action-btn" onClick={() => setTxModal({ mode: 'accessory' })}>
                <ShoppingCart size={16} color="var(--green)" /> نقطة بيع
              </button>
              <button className="action-btn" onClick={() => setTxModal({ mode: 'maintenance' })}>
                <Wrench size={16} color="var(--gold)" /> + صيانة
              </button>
              <button className="action-btn" onClick={() => setTxModal({ mode: 'expense' })}>
                <ArrowUpRight size={16} color="var(--red)" /> + مصروف (خارج)
              </button>
            </section>

            {/* Quick Modules Shortcuts */}
            <section className="module-list">
              <button className="module-card" onClick={() => setActiveTab('repairs')}>
                <div className="module-card-info">
                  <div className="module-icon"><Wrench size={20} /></div>
                  <div>
                    <div className="module-title">ورشة الصيانة</div>
                    <div className="module-sub">
                      {(state.repairs || []).filter((r) => r.status === 'ready').length} جاهز للتسليم •{' '}
                      {(state.repairs || []).filter((r) => r.status === 'new' || r.status === 'in_progress').length} شغّال
                    </div>
                  </div>
                </div>
                <ChevronLeft size={18} color="var(--primary)" />
              </button>

              <button className="module-card" onClick={() => setActiveTab('inventory')}>
                <div className="module-card-info">
                  <div className="module-icon"><Package size={20} /></div>
                  <div>
                    <div className="module-title">بضاعة المحل والتوالف</div>
                    <div className="module-sub">
                      {stats.stockCount} صنف متاح • قيمة الشراء {formatMoney(stats.stockBuyValue, cur, hide)}
                    </div>
                  </div>
                </div>
                <ChevronLeft size={18} color="var(--primary)" />
              </button>

              <button className="module-card" onClick={() => setActiveTab('vaults')}>
                <div className="module-card-info">
                  <div className="module-icon"><Wallet size={20} /></div>
                  <div>
                    <div className="module-title">البنوك والخزن</div>
                    <div className="module-sub">إيداع وسحب وتحويل بين الخزن والمحافظ</div>
                  </div>
                </div>
                <ChevronLeft size={18} color="var(--primary)" />
              </button>

              <button className="module-card" onClick={() => setActiveTab('debts')}>
                <div className="module-card-info">
                  <div className="module-icon"><Users size={20} /></div>
                  <div>
                    <div className="module-title">العملاء والموردين والموظفين</div>
                    <div className="module-sub">دفتر كل واحد • قبض وسداد • تبديل الموظف</div>
                  </div>
                </div>
                <ChevronLeft size={18} color="var(--primary)" />
              </button>

              <button className="module-card" onClick={() => setTxModal({ mode: 'purchase' })}>
                <div className="module-card-info">
                  <div className="module-icon"><ArrowDownLeft size={20} /></div>
                  <div>
                    <div className="module-title">+ شراء بضاعة (داخل للمخزن)</div>
                    <div className="module-sub">فاتورة بسطور نقدي أو آجل على المورد</div>
                  </div>
                </div>
                <ChevronLeft size={18} color="var(--primary)" />
              </button>
            </section>

            {/* Search & Month Switcher */}
            <div className="search-box">
              <Search size={17} color="var(--muted)" />
              <input
                placeholder="ابحث باسم العميل أو البراند أو الموظف أو الملاحظة..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <div className="month-bar">
              <button
                className="icon-square-btn"
                disabled={monthPosition >= months.length - 1}
                onClick={() => setSelectedMonth(months[Math.min(months.length - 1, monthPosition + 1)])}
              >
                <ChevronRight size={17} />
              </button>
              <span>{selectedMonth === 'all' ? 'كل الشهور' : `شهر ${selectedMonth}`}</span>
              <button
                className="icon-square-btn"
                disabled={monthPosition <= 0}
                onClick={() => setSelectedMonth(months[Math.max(0, monthPosition - 1)])}
              >
                <ChevronLeft size={17} />
              </button>
            </div>

            <div className="filter-pills">
              {[
                { id: 'all', label: 'الكل' },
                { id: 'in', label: 'داخل للمحل' },
                { id: 'out', label: 'خارج من المحل' },
                { id: 'maintenance', label: 'صيانة' },
                { id: 'accessory', label: 'بيع / اكسسوار' },
                { id: 'expense', label: 'مصروفات' },
                { id: 'purchase', label: 'مشتريات' }
              ].map((f) => (
                <button
                  key={f.id}
                  className={`filter-pill ${typeFilter === f.id ? 'active' : ''}`}
                  onClick={() => setTypeFilter(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {/* Daily Log List */}
            <div className="tx-list">
              {filteredTransactions.length === 0 ? (
                <div className="empty-state">
                  مفيش حركات مسجلة هنا بعد — اضغط «+ عملية» أو «نقطة بيع» أو «+ صيانة» لتسجيل أول حركة في المحل
                </div>
              ) : (
                filteredTransactions.slice(0, visibleTxLimit).map((tx) => {
                  const meta = getTypeMeta(tx.type);
                  const isLocked = Boolean(tx.batchId);
                  const vaultName = state.vaults.find((v) => v.id === tx.vaultId)?.name;
                  return (
                    <div key={tx.id} className="tx-item">
                      <div className="tx-left">
                        <div className="tx-title-row">
                          <span className="tx-title">{tx.title}</span>
                          <span className={`pill-badge ${meta.color === 'green' ? 'green' : meta.color === 'red' ? 'red' : 'gold'}`}>
                            {meta.label}
                          </span>
                          {tx.paymentMethod === 'credit' && <span className="pill-badge red">آجل</span>}
                          {isLocked && <span className="pill-badge gold"><Lock size={11} /> مقفول</span>}
                        </div>
                        <div className="tx-sub">
                          <span>{tx.dateKey}</span>
                          {tx.partyName && <span>• {tx.partyName}</span>}
                          {tx.brand && <span>• {tx.brand} {tx.deviceModel}</span>}
                          {vaultName && tx.paymentMethod === 'cash' && <span>• {vaultName}</span>}
                          {tx.employeeName && <span>• الموظف: {tx.employeeName}</span>}
                          {tx.receiptNumber ? <span>• إيصال #{tx.receiptNumber}</span> : null}
                        </div>
                      </div>

                      <div className="tx-right">
                        <span className={`tx-amount text-${meta.color}`}>
                          {meta.sign} {formatMoney(tx.amount, cur, hide)}
                        </span>
                        <div className="tx-actions">
                          <button className="mini-btn" onClick={() => handleOpenReceipt(tx.id)}>
                            <ReceiptText size={12} /> إيصال
                          </button>
                          {!isLocked && allow('delete_movements') && (
                            <>
                            {['income', 'expense', 'maintenance', 'accessory', 'purchase'].includes(tx.type) && (
                              <button className="mini-btn" onClick={() => setTxModal({ mode: tx.type, editTx: tx })}>
                                <Edit3 size={12} /> تعديل
                              </button>
                            )}
                            <button className="mini-btn danger" onClick={() => handleDeleteTx(tx.id)}>
                              <Trash2 size={12} />
                            </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              {filteredTransactions.length > visibleTxLimit && (
                <button
                  className="btn btn-secondary btn-block"
                  style={{ marginTop: 8 }}
                  onClick={() => setVisibleTxLimit((n) => n + 100)}
                >
                  عرض المزيد ({filteredTransactions.length - visibleTxLimit} حركة متبقية)
                </button>
              )}
            </div>
          </>
        )}

        {/* TAB: VAULTS */}
        {activeTab === 'vaults' && (
          <VaultsView
            state={state}
            canRecalculate={allow('settings')}
            onCommit={commitState}
            onAddVault={(v) => commitState((p) => ({ ...p, vaults: [...p.vaults, v] }))}
            onVaultAction={(payload) => {
              commitState((p) => addTransaction(p, { ...payload, employeeId: activeEmployeeId }));
              notify('تم تنفيذ العملية على الخزنة بنجاح', 'success');
            }}
            onNotify={notify}
          />
        )}

        {/* TAB: INVENTORY & DAMAGES */}
        {activeTab === 'repairs' && (
          <RepairDeskView
            state={state}
            employeeId={activeEmployeeId}
            onCommit={commitState}
            onNotify={notify}
            canDeliver={allow('sales')}
            canCancel={allow('cancel_repair')}
          />
        )}

        {activeTab === 'inventory' && (
          <InventoryView
            state={state}
            readOnly={!allow('manage_stock')}
            onSaveProduct={(prod) => {
              if (!allow('manage_stock')) {
                notify('مش من حقك تعدّل البضاعة — كلّم صاحب المحل', 'error');
                return;
              }
              commitState((p) => {
                const exists = p.products.some((x) => x.id === prod.id);
                return {
                  ...p,
                  products: exists ? p.products.map((x) => (x.id === prod.id ? prod : x)) : [prod, ...p.products]
                };
              });
            }}
            onDeleteProduct={(id) => {
              if (!allow('manage_stock')) {
                notify('مش من حقك تحذف صنف — كلّم صاحب المحل', 'error');
                return;
              }
              commitState((p) => ({ ...p, products: p.products.filter((x) => x.id !== id) }));
              notify('تم حذف الصنف', 'success');
            }}
            onRecordDamage={(payload) => {
              if (!allow('manage_stock')) {
                notify('تسجيل التالف من حق صاحب المحل أو المشرف', 'error');
                return;
              }
              commitState((p) => recordDamage(p, payload));
              notify('تم تسجيل التالف وخصمه من المخزن بدون التأثير على الخزنة', 'success');
            }}
            onDeleteDamage={(id) => {
              if (!allow('manage_stock')) {
                notify('حذف التالف من حق صاحب المحل أو المشرف', 'error');
                return;
              }
              try {
                commitState((p) => deleteDamage(p, id));
                notify('تم التراجع عن التالف وإرجاع الكمية للمخزن', 'success');
              } catch (err) {
                notify(err.message, 'error');
              }
            }}
            onOpenPos={() => setTxModal({ mode: 'accessory' })}
            onOpenPurchase={() => setTxModal({ mode: 'purchase' })}
            onNotify={notify}
          />
        )}

        {/* TAB: DEBTS / CUSTOMERS / SUPPLIERS / EMPLOYEES */}
        {activeTab === 'debts' && (
          <PartiesView
            state={state}
            activeEmployeeId={activeEmployeeId}
            onSelectActiveEmployee={(id) => {
              const emp = state.employees.find((e) => e.id === id);
              if (!emp) return;
              const isSelf = sessionUser?.id === id;
              if (!isSelf && !allow('manage_users')) {
                notify('مش من حقك تفتح وردية حد تاني', 'error');
                return;
              }
              // The shift and the session are the same person: switching one switches the
              // other, so what the header says and what the records say always agree.
              setSessionUserId(id);
              setSessionUserIdState(id);
              setActiveEmployeeId(id);
              notify(`الوردية بقت باسم: ${emp.name} — ${roleLabel(resolveAccessRole(state, emp))}`, 'success');
            }}
            onSaveParty={(party) => commitState((p) => ({ ...p, parties: [party, ...p.parties] }))}
            onUpdatePartyBalance={(id, amount) => {
              commitState((p) => setPartyBalance(p, id, amount));
              notify('تم تعديل الرصيد', 'success');
            }}
            onRemoveParty={(id, mode) => {
              commitState((p) => removeParty(p, id, { mode }));
            }}
            onSaveEmployee={(emp) => commitState((p) => ({ ...p, employees: [...p.employees, emp] }))}
            canManageUsers={allow('manage_users')}
            canActivateOthers={allow('manage_users')}
            canSetOwnerPin={shopHasCloud}
            onSetUserAccess={handleSetUserAccess}
            currentUserId={sessionUser?.id || ''}
            onDeleteEmployee={(id) => {
              commitState((p) => ({ ...p, employees: p.employees.filter((e) => e.id !== id) }));
              if (activeEmployeeId === id) setActiveEmployeeId(state.employees[0]?.id || '');
            }}
            onPartyPayment={(payload) => {
              commitState((p) => addTransaction(p, payload));
              notify('تم تسجيل السداد/القبض وتحديث الدفتر والخزنة', 'success');
            }}
            onNotify={notify}
          />
        )}

        {/* TAB: ZAKAT */}
        {activeTab === 'zakat' && !allow('view_reports') && (
          <div className="card">
            <div className="card-header">
              <span className="card-title"><Lock size={17} color="var(--primary)" /> الشاشة دي لصاحب المحل</span>
            </div>
            <p className="text-muted" style={{ fontSize: '0.85rem' }}>
              الزكاة والتقارير محتاجة صلاحية صاحب المحل أو المشرف. كلّم صاحب المحل لو محتاج تشوفها.
            </p>
            <button className="btn btn-secondary btn-block" onClick={() => setActiveTab('home')}>رجوع للرئيسية</button>
          </div>
        )}
        {activeTab === 'zakat' && allow('view_reports') && (
          <ReportsZakatView
            state={state}
            mode="zakat"
            onUpdateGoldPrice={(price) => {
              commitState((p) => ({ ...p, settings: { ...p.settings, goldPricePerGram: price } }));
              notify('تم تحديث سعر جرام الذهب وإعادة حساب النصاب', 'success');
            }}
          />
        )}

        {/* TAB: REPORTS & BATCHES */}
        {activeTab === 'reports' && !allow('view_reports') && (
          <div className="card">
            <div className="card-header">
              <span className="card-title"><Lock size={17} color="var(--primary)" /> الشاشة دي لصاحب المحل</span>
            </div>
            <p className="text-muted" style={{ fontSize: '0.85rem' }}>
              التقارير وسجل التقفيلات محتاجة صلاحية صاحب المحل أو المشرف. كلّم صاحب المحل لو محتاج تشوفها.
            </p>
            <button className="btn btn-secondary btn-block" onClick={() => setActiveTab('home')}>رجوع للرئيسية</button>
          </div>
        )}
        {activeTab === 'reports' && allow('view_reports') && (
          <ReportsZakatView
            state={state}
            mode="reports"
            onCloseDay={handleCloseDay}
            onOpenBatchReport={(batch) => setDayReportBatchId(batch.id)}
          />
        )}

        {/* TAB: MORE & SETTINGS */}
        {activeTab === 'more' && (
          <MoreSettingsView
            state={state}
            currentUser={sessionUser}
            isOwner={accessRole === 'owner'}
            canBackup={allow('backup')}
            accessRole={accessRole}
            pinGateOn={pinGateOn}
            canManageSettings={allow('settings')}
            onSwitchUser={handleSwitchUser}
            licenseStatus={licenseStatus}
            syncStatus={syncStatus}
            cloudUid={cloudUid}
            pendingSyncCount={pendingSyncCount}
            syncDiag={syncDiag}
            failedSyncItems={failedSyncItems}
            onRetryFailedSync={() => {
              const count = retryFailedSyncItems(cloudUid);
              setFailedSyncItems(getFailedSyncItems());
              if (count > 0) {
                notify(`رجّعت ${count} سجل للطابور من جديد`, 'success');
                if (cloudUid) triggerQueueFlush(cloudUid);
              }
            }}
            conflictsCount={conflicts.length}
            onNavigate={setActiveTab}
            onUpdateSettings={(partial) => commitState((p) => ({ ...p, settings: { ...p.settings, ...partial } }))}
            onManualSyncNow={async () => {
              if (cloudUid) {
                await runIdempotentMigrationV2(cloudUid, stateRef.current, setSyncStatus).catch(() => {});
                await triggerQueueFlush(cloudUid);
                notify('تم فحص ومزامنة التعديلات أونلاين الآن', 'success');
              }
            }}
            onOpenConflicts={() => setShowConflictsModal(true)}
            onOpenCloudLink={() => setShowCloudAuthOverlay(true)}
            onRequestLogout={() => {
              if (!ownerOnly('الخروج من الحساب')) return;
              setLogoutBackedUp(false);
              setLogoutForceConfirm(false);
              setLogoutModal(true);
            }}
            onExportBackup={() => {
              if (!ownerOnly('تصدير نسخة من بيانات المحل')) return;
              handleExportBackup();
            }}
            onSelectBackupFile={(parsed) => {
              if (!ownerOnly('استيراد نسخة')) return;
              handleSelectBackupFile(parsed);
            }}
            onLockLicense={() => {
              if (!ownerOnly('شاشة التفعيل')) return;
              clearStoredLicense();
              setLicenseStatus(getStoredLicenseStatus());
            }}
            onNotify={notify}
          />
        )}
      </main>

      {/* Bottom Mobile Navigation (5 tabs) */}
      <nav className="bottom-nav">
        {[
          { id: 'home', label: 'الرئيسية', icon: Home },
          { id: 'debts', label: 'الديون', icon: Users },
          { id: 'zakat', label: 'الزكاة', icon: Calculator },
          { id: 'reports', label: 'التقرير', icon: BarChart3 },
          { id: 'more', label: 'المزيد', icon: MoreVertical }
        ].map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id || (item.id === 'more' && (activeTab === 'inventory' || activeTab === 'vaults'));
          return (
            <button
              key={item.id}
              className={`bottom-nav-btn ${isActive ? 'active' : ''}`}
              onClick={() => setActiveTab(item.id)}
            >
              <Icon size={20} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Transaction Modal */}
      {txModal && (
        <TransactionModal
          mode={txModal.mode}
          editTx={txModal.editTx}
          state={state}
          activeEmployeeId={activeEmployeeId}
          onSave={handleSaveTx}
          onClose={() => setTxModal(null)}
        />
      )}

      {deletePlan && (
        <div className="modal-backdrop" onClick={() => setDeletePlan(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertTriangle size={19} color="var(--primary)" /> حذف حركة: {deletePlan.tx.title}
              </h3>
              <button className="icon-square-btn" onClick={() => setDeletePlan(null)}>
                <X size={17} />
              </button>
            </div>
            <p className="text-muted" style={{ fontSize: '0.84rem' }}>
              ده اللي هيحصل في الخزن لو أكدت. الحركة هتتشال والأرصدة هتترجع زي ما كانت قبلها.
            </p>
            {deletePlan.rows.length === 0 ? (
              <p className="text-muted">الحركة دي مش مؤثرة على أي خزنة.</p>
            ) : (
              deletePlan.rows.map((row) => (
                <div className="stat-row" key={row.vaultId}>
                  <span>{row.name}</span>
                  <span>
                    من <strong>{formatMoney(row.from, cur, hide)}</strong> إلى{' '}
                    <strong className={row.to < row.from ? 'text-red' : 'text-green'}>{formatMoney(row.to, cur, hide)}</strong>
                  </span>
                </div>
              ))
            )}
            {deletePlan.rows.some((row) => row.negative) ? (
              <p className="text-red" style={{ fontSize: '0.82rem' }}>
                تنبيه: الخزنة هتنزل تحت الصفر. مسموح، بس راجع حساباتك بعدها.
              </p>
            ) : null}
            <button className="btn btn-danger btn-block" style={{ marginTop: 8 }} onClick={confirmDeleteTx}>
              تأكيد الحذف
            </button>
            <button className="btn btn-secondary btn-block" style={{ marginTop: 8 }} onClick={() => setDeletePlan(null)}>
              رجوع
            </button>
          </div>
        </div>
      )}

      {receiptTxId && state.transactions.some((t) => t.id === receiptTxId) && (
        <ReceiptSheet
          state={state}
          tx={state.transactions.find((t) => t.id === receiptTxId)}
          onClose={() => setReceiptTxId(null)}
          onIssue={handleIssueReceipt}
        />
      )}

      {dayReportBatchId && state.batches.some((b) => b.id === dayReportBatchId) && (
        <DayCloseSheet
          state={state}
          batch={state.batches.find((b) => b.id === dayReportBatchId)}
          onClose={() => setDayReportBatchId(null)}
        />
      )}

      {/* Backup Restore Confirmation Modal */}
      {pendingBackup && (
        <div className="modal-backdrop" onClick={() => setPendingBackup(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertTriangle size={19} color="var(--primary)" />
                تأكيد استرجاع النسخة الاحتياطية
              </h3>
              <button className="icon-square-btn" onClick={() => setPendingBackup(null)}>
                <X size={17} />
              </button>
            </div>
            <p style={{ fontSize: '0.84rem', color: 'var(--muted)', marginBottom: 12 }}>
              راجع ملخص الملف قبل الاستبدال. سيتم تنزيل نسخة احتياطية تلقائية من بياناتك الحالية قبل الاسترجاع.
            </p>
            <div className="card" style={{ background: 'var(--surface-2)', padding: 12, marginBottom: 14 }}>
              <div className="stat-row" style={{ padding: '5px 0' }}>
                <span className="text-muted">اسم المحل</span>
                <strong>{pendingBackup.summary.shopName}</strong>
              </div>
              <div className="stat-row" style={{ padding: '5px 0' }}>
                <span className="text-muted">عدد الحركات</span>
                <strong>{pendingBackup.summary.txCount} حركة</strong>
              </div>
              <div className="stat-row" style={{ padding: '5px 0' }}>
                <span className="text-muted">عدد المنتجات</span>
                <strong>{pendingBackup.summary.productsCount} صنف</strong>
              </div>
              <div className="stat-row" style={{ padding: '5px 0' }}>
                <span className="text-muted">تاريخ آخر حركة</span>
                <strong>{pendingBackup.summary.lastTxDate}</strong>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn btn-primary" style={{ flex: 1 }} onClick={handleConfirmRestoreBackup}>
                تأكيد الاسترجاع والاستبدال
              </button>
              <button className="btn btn-secondary" onClick={() => setPendingBackup(null)}>
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Safe Logout Confirmation Modal */}
      {logoutModal && (() => {
        const isOfflineUnsynced = !cloudUid && !state.account?.cloud && hasShopData(state);
        const canConfirmLogout = !isOfflineUnsynced || logoutBackedUp || logoutForceConfirm;
        return (
          <div className="modal-backdrop" onClick={() => setLogoutModal(false)}>
            <div className="modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="modal-head">
                <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <AlertTriangle size={19} color={isOfflineUnsynced ? 'var(--red)' : 'var(--primary)'} />
                  تأكيد الخروج من الحساب
                </h3>
                <button className="icon-square-btn" onClick={() => setLogoutModal(false)}>
                  <X size={17} />
                </button>
              </div>

              <p style={{ fontSize: '0.86rem', color: 'var(--muted)', marginBottom: 12, lineHeight: 1.7 }}>
                الخروج هيمسح <strong style={{ color: 'var(--text)' }}>جلسة الحساب فقط</strong>، وبيانات المحل هتفضل محفوظة على الجهاز ومش هتتمسح.
              </p>

              {isOfflineUnsynced && (
                <div
                  style={{
                    background: 'var(--danger-bg)',
                    border: '1px solid rgba(248,113,113,0.45)',
                    borderRadius: 12,
                    padding: 12,
                    marginBottom: 14
                  }}
                >
                  <div style={{ color: 'var(--red)', fontWeight: 800, fontSize: '0.86rem', marginBottom: 8 }}>
                    تحذير: حسابك أوفلاين ومفيش نسخة سحابية لبيانات المحل ({state.transactions.length} حركة)!
                  </div>
                  <p style={{ fontSize: '0.8rem', color: 'var(--muted)', marginBottom: 10 }}>
                    مسح بيانات المتصفح ممكن يضيع البيانات دي. اعمل نسخة احتياطية الأول أو أكّد الخروج صراحةً:
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary btn-block"
                    style={{ marginBottom: 10 }}
                    onClick={() => {
                      handleExportBackup();
                      setLogoutBackedUp(true);
                    }}
                  >
                    <Download size={15} />
                    {logoutBackedUp ? 'تم حفظ النسخة الاحتياطية ✓' : 'تصدير نسخة احتياطية قبل الخروج'}
                  </button>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.82rem', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={logoutForceConfirm}
                      onChange={(e) => setLogoutForceConfirm(e.target.checked)}
                    />
                    <span>أؤكد الخروج بدون نسخة احتياطية حالياً</span>
                  </label>
                </div>
              )}

              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  className="btn btn-danger"
                  style={{ flex: 1, opacity: canConfirmLogout ? 1 : 0.45, cursor: canConfirmLogout ? 'pointer' : 'not-allowed' }}
                  disabled={!canConfirmLogout}
                  onClick={handleConfirmLogout}
                >
                  تأكيد الخروج من الجلسة
                </button>
                <button className="btn btn-secondary" onClick={() => setLogoutModal(false)}>
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Owner Sync Conflicts Log Modal */}
      {showConflictsModal && (
        <div className="modal-backdrop" onClick={() => setShowConflictsModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertTriangle size={19} color="var(--primary)" />
                سجل المزامنة ({conflicts.length})
              </h3>
              <button className="icon-square-btn" onClick={() => setShowConflictsModal(false)}>
                <X size={17} />
              </button>
            </div>
            {conflicts.length === 0 ? (
              <div className="empty-state">مفيش حاجة مسجلة في السجل</div>
            ) : (
              <div className="tx-list" style={{ maxHeight: '60vh', overflowY: 'auto' }}>
                {conflicts.map((c) => (
                  <div key={c.id} className="card" style={{ background: 'var(--surface-2)', padding: 12, marginBottom: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6, fontSize: '0.82rem' }}>
                      <strong className="text-gold">
                        {c.col} • {c.winner?.title || c.winner?.name || c.recordId}
                        <span className="text-muted" style={{ fontWeight: 400 }}>
                          {' '}— {conflictNeedsAttention(c) ? 'محتاج قرارك' : 'اتصلح تلقائياً (الأحدث اتسجل)'}
                        </span>
                      </strong>
                      <span className="text-muted">{formatDateTimeAr(c.detectedAt)}</span>
                    </div>
                    <div className="stat-row" style={{ padding: '4px 0', fontSize: '0.8rem' }}>
                      <span className="text-green">النسخة المعتمدة (الأحدث):</span>
                      <strong>
                        {c.winner?.title || c.winner?.name || ''} {c.winner?.amount !== undefined ? `(${c.winner.amount})` : c.winner?.balance !== undefined ? `(${c.winner.balance})` : ''}
                      </strong>
                    </div>
                    <div className="stat-row" style={{ padding: '4px 0', fontSize: '0.8rem' }}>
                      <span className="text-red">النسخة القديمة المحفوظة:</span>
                      <strong>
                        {c.loser?.title || c.loser?.name || ''} {c.loser?.amount !== undefined ? `(${c.loser.amount})` : c.loser?.balance !== undefined ? `(${c.loser.balance})` : ''}
                      </strong>
                    </div>
                    <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                      <button className="mini-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={() => handleRestoreConflictVersion(c)}>
                        استعادة النسخة القديمة
                      </button>
                      <button
                        className="mini-btn"
                        style={{ flex: 1, justifyContent: 'center' }}
                        onClick={() => setConflicts(dismissConflictEntry(c.id, cloudUid))}
                      >
                        تأكيد وإخفاء
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {renderSyncConflictModal()}
    </div>
  );
}
