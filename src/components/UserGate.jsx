import React, { useState } from 'react';
import { UserCircle2, Lock, ArrowLeft, ShieldCheck, KeyRound, LifeBuoy } from 'lucide-react';
import { resolveAccessRole, roleLabel } from '../data/accountingEngine';
import { verifyPin } from '../utils/users';

// The shop phone is shared. When the owner has given anyone a PIN, the app asks who is
// using it before it shows a single number.
//
// The owner sets his own PIN the first time he opens the app after this change, without
// being blocked, and if he forgets it he recovers it with the shop's own cloud account -
// the credential he already has - so nobody has to send him a reset.
export default function UserGate({
  state,
  onSignedIn,
  onNotify,
  onSetPin,
  onClearOwnerPin,
  canRecover = false,
  shopEmail = ''
}) {
  const people = (state.employees || []).filter((e) => e.active !== false);
  const [picked, setPicked] = useState(null);
  const [pin, setPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [recovering, setRecovering] = useState(false);
  const [recoverEmail, setRecoverEmail] = useState(shopEmail || '');
  const [recoverPassword, setRecoverPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const isOwner = (employee) => resolveAccessRole(state, employee) === 'owner';
  const needsFirstPin = (employee) => isOwner(employee) && canRecover && !employee.pinHash;

  const reset = () => {
    setPin('');
    setNewPin('');
    setConfirmPin('');
    setRecovering(false);
    setRecoverPassword('');
    setError('');
  };

  const choose = (employee) => {
    setError('');
    reset();
    if (employee.pinHash || needsFirstPin(employee)) {
      setPicked(employee);
      return;
    }
    onSignedIn(employee);
  };

  const submitPin = async (event) => {
    event.preventDefault();
    if (!picked || busy) return;
    setBusy(true);
    const ok = await verifyPin(pin, picked);
    setBusy(false);
    if (!ok) {
      setError('الرقم السري غلط');
      setPin('');
      return;
    }
    onSignedIn(picked);
  };

  // First entry for the owner: choose a PIN, then carry on into the shop.
  const submitFirstPin = async (event) => {
    event.preventDefault();
    if (!picked || busy) return;
    if (newPin.trim().length < 4) {
      setError('الرقم السري لازم 4 أرقام على الأقل');
      return;
    }
    if (newPin.trim() !== confirmPin.trim()) {
      setError('الرقمين مش زي بعض');
      return;
    }
    setBusy(true);
    try {
      await onSetPin?.(picked, newPin.trim());
      onSignedIn(picked);
    } catch (err) {
      setError(err?.message || 'مش قادر أحفظ الرقم السري');
    } finally {
      setBusy(false);
    }
  };

  const submitRecovery = async (event) => {
    event.preventDefault();
    if (!picked || busy) return;
    setBusy(true);
    try {
      const result = await onClearOwnerPin?.(picked, {
        email: recoverEmail.trim(),
        password: recoverPassword
      });
      if (!result?.ok) {
        setError(
          result?.reason === 'network'
            ? 'محتاج إنترنت مرة واحدة للاستعادة'
            : 'البريد أو كلمة المرور مش صح لحساب المحل'
        );
        return;
      }
      setRecovering(false);
      setRecoverPassword('');
      setNewPin('');
      setConfirmPin('');
      onNotify?.('اتأكدت من حساب المحل — اختار رقم سري جديد', 'success');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app-shell" style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div className="card" style={{ maxWidth: 420, width: '100%' }}>
        <div className="card-header">
          <span className="card-title">
            <ShieldCheck size={18} color="var(--primary)" /> مين اللي بيشتغل دلوقتي؟
          </span>
        </div>

        {!picked ? (
          <div className="tx-list">
            {people.map((employee) => (
              <button
                key={employee.id}
                type="button"
                className="module-card"
                style={{ width: '100%' }}
                onClick={() => choose(employee)}
              >
                <div className="module-card-info">
                  <div className="module-icon">
                    <UserCircle2 size={18} />
                  </div>
                  <div>
                    <div className="module-title">{employee.name}</div>
                    <div className="module-sub">
                      {roleLabel(resolveAccessRole(state, employee))}
                      {employee.pinHash ? ' · برقم سري' : needsFirstPin(employee) ? ' · هتختار رقم سري' : ''}
                    </div>
                  </div>
                </div>
              </button>
            ))}
            {people.length === 0 ? <p className="text-muted">مفيش مستخدمين مفعّلين.</p> : null}
          </div>
        ) : recovering ? (
          <form onSubmit={submitRecovery}>
            <div className="stat-row">
              <span className="text-muted">استعادة رقم صاحب المحل</span>
              <strong>{picked.name}</strong>
            </div>
            <p className="text-muted" style={{ fontSize: '0.8rem' }}>
              اكتب بريد وكلمة مرور حساب المحل السحابي. لو صح، الرقم السري القديم يتشال وتختار واحد جديد.
            </p>
            <label className="form-label">بريد حساب المحل</label>
            <input
              className="form-input"
              dir="ltr"
              type="email"
              autoComplete="username"
              value={recoverEmail}
              onChange={(e) => setRecoverEmail(e.target.value)}
            />
            <label className="form-label">كلمة مرور حساب المحل</label>
            <input
              className="form-input"
              dir="ltr"
              type="password"
              autoComplete="current-password"
              value={recoverPassword}
              onChange={(e) => setRecoverPassword(e.target.value)}
            />
            {error ? <p className="text-red" style={{ fontSize: '0.85rem' }}>{error}</p> : null}
            <button className="btn btn-primary btn-block" type="submit" disabled={busy}>
              {busy ? 'بنتأكد…' : 'تأكيد واختيار رقم جديد'}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-block"
              style={{ marginTop: 8 }}
              onClick={() => {
                setRecovering(false);
                setError('');
              }}
            >
              <ArrowLeft size={15} /> رجوع
            </button>
          </form>
        ) : picked.pinHash ? (
          <form onSubmit={submitPin}>
            <div className="stat-row">
              <span className="text-muted">المستخدم</span>
              <strong>{picked.name}</strong>
            </div>
            <label className="form-label">
              <Lock size={13} /> الرقم السري
            </label>
            <input
              className="form-input"
              type="password"
              inputMode="numeric"
              autoFocus
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="••••"
            />
            {error ? <p className="text-red" style={{ fontSize: '0.85rem' }}>{error}</p> : null}
            <button className="btn btn-primary btn-block" type="submit" disabled={busy}>
              {busy ? 'بنتأكد…' : 'دخول'}
            </button>
            {isOwner(picked) && canRecover ? (
              <button
                type="button"
                className="btn btn-secondary btn-block"
                style={{ marginTop: 8 }}
                onClick={() => {
                  setError('');
                  setRecovering(true);
                }}
              >
                <LifeBuoy size={15} /> نسيت الرقم السري
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-secondary btn-block"
              style={{ marginTop: 8 }}
              onClick={() => {
                setPicked(null);
                reset();
              }}
            >
              <ArrowLeft size={15} /> رجوع
            </button>
          </form>
        ) : (
          <form onSubmit={submitFirstPin}>
            <div className="stat-row">
              <span className="text-muted">أول دخول لـ</span>
              <strong>{picked.name}</strong>
            </div>
            <p className="text-muted" style={{ fontSize: '0.8rem' }}>
              اختار رقم سري لصاحب المحل. لو نسيته بعد كده، بترجعه بحساب المحل السحابي.
            </p>
            <label className="form-label">
              <KeyRound size={13} /> رقم سري جديد
            </label>
            <input
              className="form-input"
              type="password"
              inputMode="numeric"
              autoFocus
              value={newPin}
              onChange={(e) => setNewPin(e.target.value)}
              placeholder="••••"
            />
            <label className="form-label">تأكيد الرقم</label>
            <input
              className="form-input"
              type="password"
              inputMode="numeric"
              value={confirmPin}
              onChange={(e) => setConfirmPin(e.target.value)}
              placeholder="••••"
            />
            {error ? <p className="text-red" style={{ fontSize: '0.85rem' }}>{error}</p> : null}
            <button className="btn btn-primary btn-block" type="submit" disabled={busy}>
              {busy ? 'بنحفظ…' : 'حفظ ودخول'}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-block"
              style={{ marginTop: 8 }}
              onClick={() => {
                setPicked(null);
                reset();
              }}
            >
              <ArrowLeft size={15} /> رجوع
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
