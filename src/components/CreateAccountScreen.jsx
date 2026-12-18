import React, { useState } from 'react';
import { UserPlus, LogIn, Cloud, WifiOff, ArrowRight } from 'lucide-react';
import { loginCloudAccount, registerCloudAccount } from '../utils/firebaseSync';
import { fetchRemoteShopForLogin } from '../utils/syncEngineV2';
import { hasShopData } from '../data/accountingEngine';

export default function CreateAccountScreen({
  existingState = null,
  isLinkingOverlay = false,
  onAuthSuccess,
  onOfflineAccount,
  onCancel
}) {
  const localHasData = hasShopData(existingState);
  const existingShopName = existingState?.settings?.shopName && existingState.settings.shopName !== 'محلي'
    ? existingState.settings.shopName
    : '';

  const [mode, setMode] = useState('register'); // 'register' | 'login'
  const [shopName, setShopName] = useState(existingShopName);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!username.trim()) return setError('اكتب اسم المستخدم أو الإيميل');
    if (password.length < 6) return setError('الباسورد لازم يكون 6 حروف أو أرقام على الأقل');
    if (mode === 'register' && password !== confirm) {
      return setError('الباسورد وتأكيد الباسورد مش متطابقين');
    }

    setLoading(true);
    try {
      if (mode === 'register') {
        const cloud = await registerCloudAccount({ username, password });
        await onAuthSuccess({
          mode: 'register',
          uid: cloud.uid,
          email: cloud.email,
          username: cloud.username,
          shopName: shopName.trim() || existingShopName || cloud.username
        });
      } else {
        const cloud = await loginCloudAccount({ username, password });
        const remoteFetch = await fetchRemoteShopForLogin(cloud.uid);
        await onAuthSuccess({
          mode: 'login',
          uid: cloud.uid,
          email: cloud.email,
          username: cloud.username,
          remoteState: remoteFetch.remoteState,
          remoteSource: remoteFetch.source,
          migratedV2: remoteFetch.migratedV2
        });
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleOfflineContinue = () => {
    setError('');
    if (!username.trim() && !localHasData) return setError('اكتب اسم المستخدم الأول');
    onOfflineAccount({
      username: username.trim() || 'حساب محلي',
      shopName: shopName.trim() || existingShopName || username.trim() || 'محلي'
    });
  };

  return (
    <div className="center-screen">
      <div className="auth-box">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <h2 style={{ fontSize: '1.3rem', fontWeight: 800 }}>
            {mode === 'register' ? 'إنشاء حساب سحابي' : 'تسجيل الدخول والمزامنة'}
          </h2>
          <span className="pill-badge green">
            <Cloud size={12} /> مزامنة أونلاين
          </span>
        </div>

        <p style={{ fontSize: '0.83rem', color: 'var(--muted)', marginBottom: 12, lineHeight: 1.7 }}>
          {mode === 'register'
            ? 'اعمل حسابك مرة واحدة وافتحه بنفس الاسم والباسورد على الكمبيوتر والموبايل من أي شبكة إنترنت — البيانات بتتزامن لحظة بلحظة.'
            : 'ادخل بنفس اسم المستخدم والباسورد للمزامنة بين الموبايل والكمبيوتر من أي شبكة.'}
        </p>

        {localHasData && (
          <div
            style={{
              background: 'var(--success-bg)',
              color: 'var(--green)',
              border: '1px solid rgba(52,211,153,0.35)',
              borderRadius: 11,
              padding: '8px 11px',
              fontSize: '0.8rem',
              fontWeight: 700,
              marginBottom: 12
            }}
          >
            بيانات محلك الحالية محفوظة على الجهاز ({existingState.transactions.length} حركة · {existingState.products.length} صنف) ومش هتتمسح — عند إنشاء حساب جديد هتترفع معاك تلقائياً.
          </div>
        )}

        {localHasData && !existingState?.account?.uid ? (
          <div
            style={{
              background: 'var(--gold-bg)',
              border: '1px solid var(--border-accent)',
              borderRadius: 11,
              padding: '8px 11px',
              fontSize: '0.8rem',
              fontWeight: 700,
              marginBottom: 12
            }}
          >
            الجهاز ده ما اتزامنش مع السحابة قبل كده. أي حذف اتعمل عليه قبل ما تدخل بحساب مش موجود في السحابة،
            وأي حاجة متسجلة على جهاز تاني في نفس الحساب هتتشال لما ترفع بيانات الجهاز ده.
          </div>
        ) : null}

        <div className="tab-strip">
          <button type="button" className={mode === 'register' ? 'active' : ''} onClick={() => { setMode('register'); setError(''); }}>
            <UserPlus size={14} style={{ verticalAlign: 'middle', marginLeft: 5 }} />
            حساب جديد
          </button>
          <button type="button" className={mode === 'login' ? 'active' : ''} onClick={() => { setMode('login'); setError(''); }}>
            <LogIn size={14} style={{ verticalAlign: 'middle', marginLeft: 5 }} />
            تسجيل دخول
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          {mode === 'register' && (
            <div className="form-group">
              <label className="form-label">اسم المحل</label>
              <input
                className="input"
                placeholder="مثال: محل النور للموبايلات"
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
              />
            </div>
          )}

          <div className="form-group">
            <label className="form-label">اسم المستخدم أو الإيميل</label>
            <input
              className="input"
              placeholder="مثال: nour_mobile"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label className="form-label">الباسورد (6 حروف أو أرقام على الأقل)</label>
            <input
              type="password"
              className="input"
              placeholder="••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          {mode === 'register' && (
            <div className="form-group">
              <label className="form-label">تأكيد الباسورد</label>
              <input
                type="password"
                className="input"
                placeholder="••••••"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </div>
          )}

          {error && (
            <div
              style={{
                background: 'var(--danger-bg)',
                color: 'var(--red)',
                padding: '8px 11px',
                borderRadius: 10,
                fontSize: '0.82rem',
                fontWeight: 700,
                marginBottom: 10
              }}
            >
              {error}
            </div>
          )}

          <button type="submit" disabled={loading} className="btn btn-primary btn-block" style={{ padding: '12px' }}>
            {mode === 'register' ? <UserPlus size={17} /> : <LogIn size={17} />}
            {loading
              ? 'جاري الاتصال بـ Firebase...'
              : mode === 'register'
                ? (localHasData ? 'إنشاء الحساب ورفع بيانات المحل' : 'إنشاء الحساب والبدء أونلاين')
                : 'دخول ومزامنة البيانات'}
          </button>
        </form>

        <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)', display: 'flex', justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
          {isLinkingOverlay ? (
            <button type="button" className="mini-btn" style={{ padding: '7px 14px' }} onClick={onCancel}>
              <ArrowRight size={13} />
              رجوع للمحل بدون تغيير
            </button>
          ) : (
            <button type="button" className="mini-btn" style={{ padding: '6px 12px' }} onClick={handleOfflineContinue}>
              <WifiOff size={13} />
              {localHasData ? 'الرجوع لبيانات المحل (أوفلاين)' : 'الدخول محلياً بدون إنترنت (أوفلاين)'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
