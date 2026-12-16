import React, { useState } from 'react';
import { UserCircle2, Lock, ArrowLeft, ShieldCheck } from 'lucide-react';
import { resolveAccessRole, roleLabel } from '../data/accountingEngine';
import { verifyPin } from '../utils/users';

// The shop phone is shared. When the owner has given anyone a PIN, the app asks who is
// using it before it shows a single number.
export default function UserGate({ state, onSignedIn, onNotify }) {
  const people = (state.employees || []).filter((e) => e.active !== false);
  const [picked, setPicked] = useState(null);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const choose = (employee) => {
    setError('');
    setPin('');
    if (!employee.pinHash) {
      onSignedIn(employee);
      return;
    }
    setPicked(employee);
  };

  const submit = async (event) => {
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
                      {employee.pinHash ? ' · برقم سري' : ''}
                    </div>
                  </div>
                </div>
              </button>
            ))}
            {people.length === 0 ? <p className="text-muted">مفيش مستخدمين مفعّلين.</p> : null}
          </div>
        ) : (
          <form onSubmit={submit}>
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
            <button
              type="button"
              className="btn btn-secondary btn-block"
              style={{ marginTop: 8 }}
              onClick={() => {
                setPicked(null);
                setPin('');
                setError('');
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
