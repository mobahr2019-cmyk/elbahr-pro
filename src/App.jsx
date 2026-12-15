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
  MessageCircle
} from 'lucide-react';
import {
  addTransaction,
  closeCurrentDay,
  computeDashboardStats,
  createInitialState,
  deleteDamage,
  deleteTransaction,
  formatMoney,
  getTypeMeta,
  loadState,
  recordDamage,
  saveState,
  STORAGE_KEY,
  updateTransaction
} from './data/accountingEngine';
import {
  clearStoredLicense,
  DEFAULT_DEVELOPER_NAME,
  DEFAULT_SUPPORT_DISPLAY,
  formatExpiryArabic,
  getAdminConfig,
  getOrCreateDeviceCode,
  getStoredLicenseStatus
} from './utils/licensing';
import {
  logoutCloudAccount,
  onCloudAuthChange,
  pushStateToCloud,
  startCloudSync,
  stopCloudSync
} from './utils/firebaseSync';
import ActivationScreen from './components/ActivationScreen';
import AdminKeygenModal from './components/AdminKeygenModal';
import CreateAccountScreen from './components/CreateAccountScreen';
import TransactionModal from './components/TransactionModal';
import VaultsView from './components/VaultsView';
import InventoryView from './components/InventoryView';
import PartiesView from './components/PartiesView';
import ReportsZakatView from './components/ReportsZakatView';
import MoreSettingsView from './components/MoreSettingsView';

const THEME_ORDER = ['dark-gold', 'dark-emerald', 'dark-ocean', 'light-clean'];

export default function App() {
  const [licenseStatus, setLicenseStatus] = useState(() => getStoredLicenseStatus());
  const [showAdminModal, setShowAdminModal] = useState(false);

  const [state, setState] = useState(() => loadState());
  const [activeTab, setActiveTab] = useState('home'); // 'home' | 'debts' | 'zakat' | 'reports' | 'more' | 'inventory' | 'vaults'
  const [activeEmployeeId, setActiveEmployeeId] = useState(() => loadState().employees[0]?.id || '');

  // Home daily log search & filters
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all'); // 'all' | 'in' | 'out' | 'maintenance' | 'accessory' | 'expense'
  const [selectedMonth, setSelectedMonth] = useState('all');
  const [txModal, setTxModal] = useState(null); // null | { mode, editTx? }
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalDraft, setGoalDraft] = useState('');

  // Sync & Toast
  const [cloudUid, setCloudUid] = useState(null);
  const [syncStatus, setSyncStatus] = useState({ state: 'offline', label: 'محلي فقط' });
  const [toast, setToast] = useState(null);
  const applyingRemoteRef = useRef(false);

  const notify = (msg, kind = 'info') => {
    setToast({ msg, kind });
    setTimeout(() => setToast((cur) => (cur?.msg === msg ? null : cur)), 3200);
  };

  // Apply theme to document
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', state.settings.theme || 'dark-gold');
  }, [state.settings.theme]);

  // Periodically re-check time-limited license every 30s
  useEffect(() => {
    const id = setInterval(() => {
      const next = getStoredLicenseStatus();
      setLicenseStatus((prev) => {
        if (prev.active && !next.active) {
          notify('انتهت مدة التفعيل — يرجى إدخال كود جديد', 'error');
        }
        return next;
      });
    }, 30000);
    return () => clearInterval(id);
  }, []);

  // Listen to Firebase Auth state & subscribe to real-time Firestore sync automatically
  useEffect(() => {
    const unsubAuth = onCloudAuthChange((user) => {
      if (user?.uid) {
        setCloudUid(user.uid);
        startCloudSync(
          user.uid,
          (remote) => {
            if (!remote || typeof remote !== 'object') return;
            setState((local) => {
              if ((remote.updatedAt || 0) > (local.updatedAt || 0)) {
                applyingRemoteRef.current = true;
                const base = createInitialState();
                const merged = {
                  ...base,
                  ...local,
                  ...remote,
                  settings: { ...base.settings, ...(remote.settings || {}) }
                };
                localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
                return merged;
              }
              return local;
            });
          },
          (st) => setSyncStatus(st)
        );
      } else {
        setCloudUid(null);
        stopCloudSync();
        setSyncStatus({ state: 'offline', label: 'محلي فقط' });
      }
    });
    return () => {
      unsubAuth();
      stopCloudSync();
    };
  }, []);

  // Commit state change synchronously so validation errors throw cleanly to caller try/catch
  const commitState = (updater, overrideUid = null) => {
    const nextRaw = typeof updater === 'function' ? updater(state) : updater;
    const saved = saveState(nextRaw);
    setState(saved);
    const targetUid = overrideUid || cloudUid;
    if (targetUid && !applyingRemoteRef.current) {
      pushStateToCloud(targetUid, saved, setSyncStatus);
    }
    applyingRemoteRef.current = false;
    return saved;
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

  // 1. Gate: Device License Activation
  if (!licenseStatus.active) {
    return (
      <>
        {toast && <div className={`toast ${toast.kind}`}>{toast.msg}</div>}
        <ActivationScreen
          reason={licenseStatus.reason}
          onActivated={() => setLicenseStatus(getStoredLicenseStatus())}
          onOpenAdmin={() => setShowAdminModal(true)}
          onNotify={notify}
        />
        {showAdminModal && (
          <AdminKeygenModal
            onClose={() => setShowAdminModal(false)}
            onDeviceActivated={() => setLicenseStatus(getStoredLicenseStatus())}
            onNotify={notify}
          />
        )}
      </>
    );
  }

  // 2. Gate: Cloud / Local Account Screen
  if (!state.account) {
    return (
      <>
        {toast && <div className={`toast ${toast.kind}`}>{toast.msg}</div>}
        <CreateAccountScreen
          onAuthSuccess={async ({ mode, uid, email, username, shopName, remoteState }) => {
            setCloudUid(uid);
            if (mode === 'login' && remoteState) {
              const base = createInitialState();
              const hydrated = {
                ...base,
                ...remoteState,
                account: { username, email, uid, cloud: true, createdAt: remoteState.account?.createdAt || new Date().toISOString() },
                settings: { ...base.settings, ...(remoteState.settings || {}) }
              };
              localStorage.setItem(STORAGE_KEY, JSON.stringify(hydrated));
              setState(hydrated);
              setActiveEmployeeId(hydrated.employees[0]?.id || '');
              notify(`تم تسجيل الدخول وسحب بيانات ${hydrated.settings.shopName} بنجاح`, 'success');
            } else {
              const nextState = {
                ...createInitialState(),
                account: { username, email, uid, cloud: true, createdAt: new Date().toISOString() },
                settings: { ...createInitialState().settings, shopName: shopName || username }
              };
              const saved = saveState(nextState);
              setState(saved);
              setActiveEmployeeId(saved.employees[0]?.id || '');
              await pushStateToCloud(uid, saved, setSyncStatus);
              notify(`تم إنشاء حساب ${saved.settings.shopName} وتفعيل المزامنة أونلاين!`, 'success');
            }
          }}
          onOfflineAccount={({ username, shopName }) => {
            commitState((prev) => ({
              ...prev,
              account: { username, cloud: false, createdAt: new Date().toISOString() },
              settings: { ...prev.settings, shopName }
            }));
            notify(`أهلاً بيك في ${shopName} (وضع محلي)`, 'success');
          }}
        />
      </>
    );
  }

  const hide = state.settings.hideAmounts;
  const cur = state.settings.currency;
  const activeEmployee = state.employees.find((e) => e.id === activeEmployeeId) || state.employees[0];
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

  const handleDeleteTx = (txId) => {
    try {
      commitState((prev) => deleteTransaction(prev, txId));
      notify('تم حذف الحركة وعكس الأرصدة', 'success');
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleCloseDay = () => {
    try {
      commitState((prev) => closeCurrentDay(prev));
      notify('تم تقفيل اليوم وحماية الحركات بنجاح', 'success');
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleExportBackup = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hesabati-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify('تم تنزيل النسخة الاحتياطية', 'success');
  };

  const monthPosition = months.indexOf(selectedMonth);

  const navItems = [
    { id: 'home', label: 'الرئيسية', icon: Home },
    { id: 'inventory', label: 'البضاعة والتوالف', icon: Package, desktopOnly: true },
    { id: 'vaults', label: 'الخزن والبنوك', icon: Wallet, desktopOnly: true },
    { id: 'debts', label: 'الديون والأفراد', icon: Users },
    { id: 'zakat', label: 'الزكاة', icon: Calculator },
    { id: 'reports', label: 'التقرير', icon: BarChart3 },
    { id: 'more', label: 'المزيد', icon: MoreVertical }
  ];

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
              const wa = String(getAdminConfig().developerWhatsapp || '201002507970').replace(/[^\d]/g, '');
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
                الوردية: {activeEmployee?.name || 'صاحب المحل'}
              </span>
              <span className="pill-badge">
                <Cloud size={12} /> {syncStatus.label}
              </span>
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

        {/* TAB: HOME */}
        {activeTab === 'home' && (
          <>
            {/* Shift Employee quick switcher on mobile + Close Day */}
            <div className="close-day-row">
              <button className="close-day-btn" onClick={handleCloseDay}>
                <Lock size={17} />
                تقفيل اليوم ({stats.openTxCount} حركة مفتوحة)
              </button>
              <button className="chip-btn" style={{ padding: '11px 13px', borderRadius: 14 }} onClick={() => setActiveTab('reports')}>
                سجل التقفيلات
              </button>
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
                <span className="kpi-label">صافي اليوم</span>
                <span className="kpi-val text-gold">{formatMoney(stats.todayNet, cur, hide)}</span>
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
                <span className="kpi-label">الصافي الكلي</span>
                <span className="kpi-val text-gold">{formatMoney(stats.totalNet, cur, hide)}</span>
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

            {/* Monthly Goal */}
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
                        commitState((p) => ({ ...p, settings: { ...p.settings, monthlyGoal: Number(goalDraft) || 0 } }));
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
                        setGoalDraft(String(state.settings.monthlyGoal || 25000));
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
                filteredTransactions.map((tx) => {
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
                        </div>
                      </div>

                      <div className="tx-right">
                        <span className={`tx-amount text-${meta.color}`}>
                          {meta.sign} {formatMoney(tx.amount, cur, hide)}
                        </span>
                        {!isLocked && (
                          <div className="tx-actions">
                            {['income', 'expense', 'maintenance', 'accessory', 'purchase'].includes(tx.type) && (
                              <button className="mini-btn" onClick={() => setTxModal({ mode: tx.type, editTx: tx })}>
                                <Edit3 size={12} /> تعديل
                              </button>
                            )}
                            <button className="mini-btn danger" onClick={() => handleDeleteTx(tx.id)}>
                              <Trash2 size={12} />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}

        {/* TAB: VAULTS */}
        {activeTab === 'vaults' && (
          <VaultsView
            state={state}
            onAddVault={(v) => commitState((p) => ({ ...p, vaults: [...p.vaults, v] }))}
            onVaultAction={(payload) => {
              commitState((p) => addTransaction(p, { ...payload, employeeId: activeEmployeeId }));
              notify('تم تنفيذ العملية على الخزنة بنجاح', 'success');
            }}
            onNotify={notify}
          />
        )}

        {/* TAB: INVENTORY & DAMAGES */}
        {activeTab === 'inventory' && (
          <InventoryView
            state={state}
            onSaveProduct={(prod) => {
              commitState((p) => {
                const exists = p.products.some((x) => x.id === prod.id);
                return {
                  ...p,
                  products: exists ? p.products.map((x) => (x.id === prod.id ? prod : x)) : [prod, ...p.products]
                };
              });
            }}
            onDeleteProduct={(id) => {
              commitState((p) => ({ ...p, products: p.products.filter((x) => x.id !== id) }));
              notify('تم حذف الصنف', 'success');
            }}
            onRecordDamage={(payload) => {
              commitState((p) => recordDamage(p, payload));
              notify('تم تسجيل التالف وخصمه من المخزن بدون التأثير على الخزنة', 'success');
            }}
            onDeleteDamage={(id) => {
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
              setActiveEmployeeId(id);
              const emp = state.employees.find((e) => e.id === id);
              notify(`تم تفعيل وردية الموظف: ${emp?.name || ''}`, 'success');
            }}
            onSaveParty={(party) => commitState((p) => ({ ...p, parties: [party, ...p.parties] }))}
            onSaveEmployee={(emp) => commitState((p) => ({ ...p, employees: [...p.employees, emp] }))}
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
        {activeTab === 'zakat' && (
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
        {activeTab === 'reports' && (
          <ReportsZakatView state={state} mode="reports" onCloseDay={handleCloseDay} />
        )}

        {/* TAB: MORE & SETTINGS */}
        {activeTab === 'more' && (
          <MoreSettingsView
            state={state}
            licenseStatus={licenseStatus}
            syncStatus={syncStatus}
            cloudUid={cloudUid}
            onNavigate={setActiveTab}
            onUpdateSettings={(partial) => commitState((p) => ({ ...p, settings: { ...p.settings, ...partial } }))}
            onManualSyncNow={() => {
              if (cloudUid) {
                pushStateToCloud(cloudUid, state, setSyncStatus);
                notify('تم رفع ومزامنة البيانات أونلاين الآن', 'success');
              }
            }}
            onSignOutAccount={async () => {
              await logoutCloudAccount();
              const fresh = createInitialState();
              localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
              setState(fresh);
              setActiveTab('home');
              notify('تم تسجيل الخروج من الحساب', 'success');
            }}
            onOpenAdmin={() => setShowAdminModal(true)}
            onExportBackup={handleExportBackup}
            onImportBackup={(parsed) => {
              commitState(parsed);
              notify('تم استيراد النسخة الاحتياطية بنجاح', 'success');
            }}
            onLockLicense={() => {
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

      {/* Admin Key Generator Modal */}
      {showAdminModal && (
        <AdminKeygenModal
          onClose={() => setShowAdminModal(false)}
          onDeviceActivated={() => setLicenseStatus(getStoredLicenseStatus())}
          onNotify={notify}
        />
      )}
    </div>
  );
}
