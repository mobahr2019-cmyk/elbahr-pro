import React, { useState } from 'react';
import {
  ArrowDownLeft,
  Cloud,
  Palette,
  Shield,
  Download,
  Upload,
  Package,
  Wallet,
  Users,
  Lock,
  RefreshCw,
  LogOut,
  MessageCircle,
  PhoneCall,
  AlertTriangle,
  UserCircle2
} from 'lucide-react';
import { fromMinor, moneyFromInput, roleLabel } from '../data/accountingEngine';
import { verifyPin } from '../utils/users';
import {
  DEFAULT_DEVELOPER_NAME,
  DEFAULT_SUPPORT_DISPLAY,
  formatExpiryArabic,
  getOrCreateDeviceCode,
  getSupportConfig
} from '../utils/licensing';

const THEMES = [
  { id: 'light-clean', name: 'فاتح نظيف (الأساسي)', swatch: '#D97706' },
  { id: 'dark-gold', name: 'داكن ذهبي', swatch: '#F5A65B' },
  { id: 'dark-emerald', name: 'داكن زمردي', swatch: '#34D399' },
  { id: 'dark-ocean', name: 'داكن أزرق', swatch: '#38BDF8' }
];

export default function MoreSettingsView({
  state,
  licenseStatus,
  syncStatus,
  cloudUid,
  pendingSyncCount = 0,
  syncDiag = null,
  failedSyncItems = [],
  onRetryFailedSync,
  conflictsCount = 0,
  onNavigate,
  onOpenPurchase,
  onUpdateSettings,
  onManualSyncNow,
  onOpenConflicts,
  onOpenCloudLink,
  onRequestLogout,
  onExportBackup,
  onSelectBackupFile,
  onLockLicense,
  onNotify,
  currentUser = null,
  accessRole = '',
  pinGateOn = false,
  canManageSettings = true,
  isOwner = false,
  canBackup = false,
  onSwitchUser
}) {
  const [shopName, setShopName] = useState(state.settings.shopName || 'محلي');
  const [switchPin, setSwitchPin] = useState('');
  const [switchAsking, setSwitchAsking] = useState(false);
  const [switchError, setSwitchError] = useState('');
  const [currency, setCurrency] = useState(state.settings.currency || 'ج.م');
  // The shop reads and types pounds; the books hold piastres.
  const [monthlyGoal, setMonthlyGoal] = useState(String(fromMinor(state.settings.monthlyGoal || 25000)));

  const handleSaveShop = (e) => {
    e.preventDefault();
    onUpdateSettings({
      shopName: shopName.trim() || 'محلي',
      currency: currency.trim() || 'ج.م',
      monthlyGoal: moneyFromInput(monthlyGoal)
    });
    onNotify?.('تم حفظ إعدادات المحل', 'success');
  };

  const handleImportFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        onSelectBackupFile?.(parsed);
      } catch {
        onNotify?.('ملف النسخة الاحتياطية غير صالح (ليس ملف JSON صحيح)', 'error');
      }
    };
    reader.readAsText(file);
  };

  return (
    <div>
      {currentUser ? (
        <div className="card" style={{ borderColor: 'var(--border-accent)' }}>
          <div className="card-header">
            <span className="card-title">
              <UserCircle2 size={18} color="var(--primary)" /> المستخدم الحالي
            </span>
            <span className="pill-badge gold">{roleLabel(accessRole)}</span>
          </div>
          <div className="stat-row">
            <span className="text-muted">الاسم</span>
            <strong>{currentUser.name}</strong>
          </div>
          {pinGateOn && !switchAsking ? (
            <button
              className="btn btn-secondary btn-block"
              style={{ marginTop: 8 }}
              onClick={() => {
                setSwitchError('');
                setSwitchPin('');
                if (currentUser?.pinHash) setSwitchAsking(true);
                else onSwitchUser?.();
              }}
            >
              <LogOut size={15} /> تغيير المستخدم
            </button>
          ) : null}
          {switchAsking ? (
            <div style={{ marginTop: 8 }}>
              <div className="tx-sub" style={{ marginBottom: 4 }}>اكتب رقمك السري قبل الخروج من الوردية.</div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  className="form-input"
                  type="password"
                  inputMode="numeric"
                  placeholder="••••"
                  value={switchPin}
                  onChange={(e) => setSwitchPin(e.target.value)}
                />
                <button
                  className="mini-btn"
                  onClick={async () => {
                    const ok = await verifyPin(switchPin, currentUser);
                    if (!ok) {
                      setSwitchError('الرقم السري غلط');
                      return;
                    }
                    setSwitchAsking(false);
                    setSwitchPin('');
                    onSwitchUser?.();
                  }}
                >
                  خروج من الوردية
                </button>
                <button className="mini-btn" onClick={() => { setSwitchAsking(false); setSwitchPin(''); setSwitchError(''); }}>
                  إلغاء
                </button>
              </div>
              {switchError ? <p className="text-red" style={{ fontSize: '0.78rem', margin: '4px 0 0' }}>{switchError}</p> : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Quick Modules */}
      <div className="module-list">
        <button className="module-card" onClick={() => onNavigate('inventory')}>
          <div className="module-card-info">
            <div className="module-icon"><Package size={18} /></div>
            <div>
              <div className="module-title">بضاعة المحل والتوالف</div>
              <div className="module-sub">{state.products.length} صنف بالمخزن</div>
            </div>
          </div>
        </button>
        <button className="module-card" onClick={() => onNavigate('vaults')}>
          <div className="module-card-info">
            <div className="module-icon"><Wallet size={18} /></div>
            <div>
              <div className="module-title">الخزنة والبنوك والمحافظ</div>
              <div className="module-sub">{state.vaults.length} حساب مالي</div>
            </div>
          </div>
        </button>
        <button className="module-card" onClick={() => onNavigate('debts')}>
          <div className="module-card-info">
            <div className="module-icon"><Users size={18} /></div>
            <div>
              <div className="module-title">العملاء والموردين والموظفين</div>
              <div className="module-sub">الدفاتر والورديات</div>
            </div>
          </div>
        </button>
        <button className="module-card" onClick={() => onOpenPurchase?.()}>
          <div className="module-card-info">
            <div className="module-icon"><ArrowDownLeft size={18} /></div>
            <div>
              <div className="module-title">+ شراء بضاعة (داخل للمخزن)</div>
              <div className="module-sub">فاتورة نقدي أو آجل على المورد</div>
            </div>
          </div>
        </button>
        <button className="module-card" onClick={() => onNavigate('reports')}>
          <div className="module-card-info">
            <div className="module-icon"><Lock size={18} /></div>
            <div>
              <div className="module-title">التقارير وسجل التقفيلات</div>
              <div className="module-sub">{state.batches.length} يوم مقفول</div>
            </div>
          </div>
        </button>
      </div>

      {/* Cloud Sync (Built-in Firebase Auth + Firestore Real-Time) */}
      <div className="card" style={{ borderColor: 'rgba(52,211,153,0.4)' }}>
        <div className="card-header">
          <span className="card-title"><Cloud size={18} color="var(--green)" /> الحساب والمزامنة أونلاين (Firebase)</span>
          <span className={`pill-badge ${syncStatus?.state === 'synced' ? 'green' : 'gold'}`}>
            {syncStatus?.label || 'محلي فقط'}
          </span>
        </div>
        <div className="stat-row">
          <span className="text-muted">الحساب الحالي</span>
          <strong>{state.account?.username || 'غير مسجل'}</strong>
        </div>
        <div className="stat-row">
          <span className="text-muted">نوع الاتصال</span>
          <span className={cloudUid ? 'text-green' : 'text-gold'}>
            {cloudUid ? 'متصل بالسحابة — مزامنة سجل بسجل' : 'محلي فقط (سجّل حساب سحابي للمزامنة)'}
          </span>
        </div>
        {pendingSyncCount > 0 && (
          <div className="stat-row">
            <span className="text-muted">طابور الرفع الأوفلاين</span>
            <strong className="text-gold">{pendingSyncCount} تعديل بالانتظار</strong>
          </div>
        )}
        <div className="stat-row">
          <span className="text-muted">آخر رفع ناجح للسحابة</span>
          <strong>
            {syncDiag?.lastSuccessAt
              ? new Date(syncDiag.lastSuccessAt).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })
              : 'لسه ما حصلش'}
          </strong>
        </div>
        {failedSyncItems.length > 0 ? (
          <div style={{ marginTop: 6 }}>
            <div className="stat-row">
              <span className="text-muted">سجلات رفضتها السحابة</span>
              <strong className="text-red">{failedSyncItems.length}</strong>
            </div>
            {failedSyncItems.slice(0, 3).map((entry) => (
              <div key={`${entry.col}_${entry.id}`} className="tx-sub" style={{ fontSize: '0.76rem' }}>
                {{
                  transactions: 'حركة',
                  vaults: 'خزنة',
                  employees: 'موظف',
                  products: 'صنف',
                  parties: 'عميل/مورد',
                  repairs: 'تذكرة صيانة',
                  batches: 'تقفيل',
                  damages: 'تالف'
                }[entry.col] || entry.col}{' '}
                <span dir="ltr">{entry.id}</span> — {String(entry.reason).slice(0, 90)}
              </div>
            ))}
            <button className="btn btn-secondary btn-block" style={{ marginTop: 8 }} onClick={onRetryFailedSync}>
              إعادة محاولة رفع السجلات دي
            </button>
          </div>
        ) : null}
        {syncDiag?.lastError ? (
          <div className="stat-row">
            <span className="text-muted">آخر مشكلة في المزامنة</span>
            <strong className="text-red" style={{ fontSize: '0.8rem', textAlign: 'left' }}>{syncDiag.lastError}</strong>
          </div>
        ) : null}
        <div className="stat-row">
          <span className="text-muted">سجل المزامنة (تشخيص)</span>
          <button type="button" className="mini-btn" onClick={onOpenConflicts}>
            {conflictsCount > 0 ? `عرض السجل (${conflictsCount})` : 'السجل فاضي'}
          </button>
        </div>
        <p style={{ fontSize: '0.79rem', color: 'var(--muted)', margin: '8px 0 12px' }}>
          افتح نفس الرابط من موبايلك أو أي جهاز تاني واختار «تسجيل دخول» بنفس اسم المستخدم والباسورد — كل حركة هتظهر لحظياً بين الأجهزة على أي شبكة إنترنت.
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {cloudUid ? (
            <>
              <button className="btn btn-primary" style={{ flex: 1 }} onClick={onManualSyncNow}>
                <RefreshCw size={15} /> مزامنة فورية الآن
              </button>
              {isOwner ? (
                <button className="btn btn-secondary" style={{ flex: 1 }} onClick={onRequestLogout}>
                  <LogOut size={15} /> تبديل الحساب / خروج
                </button>
              ) : null}
            </>
          ) : (
            <>
              {isOwner ? (
                <>
                  <button className="btn btn-primary" style={{ flex: 1 }} onClick={onOpenCloudLink}>
                    <Cloud size={15} /> تسجيل بحساب سحابي
                  </button>
                  <button className="btn btn-secondary" style={{ flex: 1 }} onClick={onRequestLogout}>
                    <LogOut size={15} /> خروج من الحساب
                  </button>
                </>
              ) : null}
            </>
          )}
        </div>
      </div>

      {/* Support & Technical Assistance (WhatsApp) */}
      <div className="card" style={{ borderColor: 'rgba(52,211,153,0.45)' }}>
        <div className="card-header">
          <span className="card-title"><MessageCircle size={18} color="var(--green)" /> الدعم الفني — {DEFAULT_DEVELOPER_NAME}</span>
          <span className="pill-badge green" dir="ltr">{DEFAULT_SUPPORT_DISPLAY}</span>
        </div>
        <p style={{ fontSize: '0.82rem', color: 'var(--muted)', marginBottom: 12 }}>
          محتاج مساعدة أو تجديد تفعيل أو استفسار عن البرنامج؟ تواصل معنا مباشرة على واتساب الدعم الفني.
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            className="btn btn-success"
            style={{ flex: 1 }}
            onClick={() => {
              const wa = String(getSupportConfig().developerWhatsapp || '201002507970').replace(/[^\d]/g, '');
              const msg = encodeURIComponent(
                `السلام عليكم، محتاج دعم فني لبرنامج البحر برو.\nالمحل: ${state.settings.shopName}\nكود الجهاز: ${getOrCreateDeviceCode()}`
              );
              window.open(`https://wa.me/${wa}?text=${msg}`, '_blank', 'noopener,noreferrer');
            }}
          >
            <MessageCircle size={16} /> تواصل واتساب ({DEFAULT_SUPPORT_DISPLAY})
          </button>
          <a
            href={`tel:${DEFAULT_SUPPORT_DISPLAY}`}
            className="btn btn-secondary"
            style={{ textDecoration: 'none' }}
          >
            <PhoneCall size={15} /> اتصال
          </a>
        </div>
      </div>

      {/* Activation — the licence is the owner's business */}
      {isOwner ? (
      <div className="card" style={{ borderColor: 'var(--border-accent)' }}>
        <div className="card-header">
          <span className="card-title"><Shield size={18} color="var(--primary)" /> التفعيل</span>
          <span className="pill-badge green">{formatExpiryArabic(licenseStatus?.license?.expiresAt)}</span>
        </div>
        <div className="stat-row">
          <span className="text-muted">كود الجهاز الحالي</span>
          <span dir="ltr" style={{ fontFamily: 'Consolas, monospace', color: 'var(--primary)', fontWeight: 700 }}>
            {getOrCreateDeviceCode()}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          <button className="btn btn-secondary" style={{ flex: 1 }} onClick={onLockLicense}>
            <LogOut size={15} /> فتح شاشة التفعيل
          </button>
        </div>
      </div>
      ) : null}

      {/* Themes */}
      <div className="card">
        <div className="card-title" style={{ marginBottom: 10 }}>
          <Palette size={18} color="var(--primary)" /> الألوان والثيم
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
          {THEMES.map((t) => (
            <button
              key={t.id}
              className={`chip-btn ${state.settings.theme === t.id ? 'active' : ''}`}
              style={{ justifyContent: 'flex-start', padding: '10px 12px', borderRadius: 12 }}
              onClick={() => onUpdateSettings({ theme: t.id, themeChosen: true })}
            >
              <span style={{ width: 14, height: 14, borderRadius: 99, background: t.swatch, display: 'inline-block' }} />
              {t.name}
            </button>
          ))}
        </div>
      </div>

      {/* Shop Settings */}
      {canManageSettings ? (
      <div className="card">
        <div className="card-title" style={{ marginBottom: 10 }}>إعدادات المحل</div>
        <form onSubmit={handleSaveShop}>
          <div className="form-row">
            <div className="form-group">
              <label className="form-label">اسم المحل</label>
              <input className="input" value={shopName} onChange={(e) => setShopName(e.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label">العملة</label>
              <input className="input" value={currency} onChange={(e) => setCurrency(e.target.value)} />
            </div>
          </div>
          <div className="form-group">
            <label className="form-label">هدف الربح الشهري ({currency})</label>
            <input type="number" className="input" value={monthlyGoal} onChange={(e) => setMonthlyGoal(e.target.value)} />
          </div>
          <button type="submit" className="btn btn-primary btn-block">حفظ إعدادات المحل</button>
        </form>
      </div>
      ) : null}

      {/* Backup */}
      {canBackup ? (
      <div className="card">
        <div className="card-header">
          <span className="card-title">النسخ الاحتياطي للبيانات</span>
          <span className="pill-badge">
            {state.settings.lastBackupAt
              ? `آخر نسخة: ${new Date(state.settings.lastBackupAt).toLocaleDateString('ar-EG')}`
              : 'مفيش نسخة محفوظة'}
          </span>
        </div>
        <p style={{ fontSize: '0.8rem', color: 'var(--red)', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
          <AlertTriangle size={15} style={{ flexShrink: 0 }} />
          تنبيه: مسح بيانات المتصفح أو الكاش بيمسح بيانات المحل المحلية — صدّر نسخة احتياطية بانتظام.
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-secondary" style={{ flex: 1 }} onClick={onExportBackup}>
            <Download size={15} /> تصدير نسخة (JSON)
          </button>
          <label className="btn btn-secondary" style={{ flex: 1, cursor: 'pointer' }}>
            <Upload size={15} /> استيراد نسخة
            <input type="file" accept=".json" style={{ display: 'none' }} onChange={handleImportFile} />
          </label>
        </div>
      </div>
      ) : null}
    </div>
  );
}
