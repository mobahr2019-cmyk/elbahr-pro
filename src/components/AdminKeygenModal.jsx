import React, { useState } from 'react';
import { X, KeyRound, Copy, MessageCircle, Check, Lock, Shield, History, Settings } from 'lucide-react';
import {
  LICENSE_DURATIONS,
  activateDeviceWithKey,
  appendGeneratedKeyLog,
  formatExpiryArabic,
  generateActivationKey,
  getAdminConfig,
  getGeneratedKeysLog,
  getOrCreateDeviceCode,
  saveAdminConfig
} from '../utils/licensing';

export default function AdminKeygenModal({ onClose, onDeviceActivated, onNotify }) {
  const [cfg, setCfg] = useState(() => getAdminConfig());
  const [unlocked, setUnlocked] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');

  const [tab, setTab] = useState('generate'); // 'generate' | 'history' | 'settings'
  const currentDeviceCode = getOrCreateDeviceCode();
  const [targetCode, setTargetCode] = useState('');
  const [durationId, setDurationId] = useState('1M');
  const [generated, setGenerated] = useState(null);
  const [genError, setGenError] = useState('');
  const [log, setLog] = useState(() => getGeneratedKeysLog());
  const [copied, setCopied] = useState(false);

  // Admin settings form
  const [devName, setDevName] = useState(cfg.developerName);
  const [devWa, setDevWa] = useState(cfg.developerWhatsapp);
  const [newPin, setNewPin] = useState(cfg.pin);

  const handleUnlock = (e) => {
    e.preventDefault();
    if (pinInput.trim() === String(cfg.pin)) {
      setUnlocked(true);
      setPinError('');
    } else {
      setPinError('الرمز السري غلط (الافتراضي: 2026)');
    }
  };

  const handleGenerate = (e) => {
    e.preventDefault();
    setGenError('');
    try {
      const result = generateActivationKey(targetCode, durationId, cfg.signingSecret);
      setGenerated(result);
      setLog(appendGeneratedKeyLog(result));
      onNotify?.('تم توليد كود التفعيل بنجاح', 'success');
    } catch (err) {
      setGenError(err.message);
    }
  };

  const handleCopyKey = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      onNotify?.('تم نسخ كود التفعيل', 'success');
      setTimeout(() => setCopied(false), 1600);
    } catch {
      onNotify?.('انسخ الكود يدوياً', 'error');
    }
  };

  const handleSendWhatsApp = (entry) => {
    const msg = encodeURIComponent(
      `كود تفعيل برنامج البحر برو (${entry.durationLabel}):\n${entry.key}\nصالح للجهاز: ${entry.deviceCode}`
    );
    window.open(`https://wa.me/?text=${msg}`, '_blank', 'noopener,noreferrer');
  };

  const handleActivateSelf = () => {
    if (!generated) return;
    const res = activateDeviceWithKey(generated.key);
    if (res.valid) {
      onNotify?.(`تم تفعيل جهازك الحالي (${res.license.durationLabel})`, 'success');
      onDeviceActivated?.(res.license);
      onClose?.();
    } else {
      onNotify?.(res.error, 'error');
    }
  };

  const handleSaveSettings = (e) => {
    e.preventDefault();
    const updated = saveAdminConfig({
      developerName: devName.trim() || 'محمد البحر',
      developerWhatsapp: devWa.trim(),
      pin: newPin.trim() || '2026'
    });
    setCfg(updated);
    onNotify?.('تم حفظ إعدادات المطور', 'success');
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Shield size={19} color="var(--primary)" />
            لوحة المطور — نظام التفعيل
          </h3>
          <button className="icon-square-btn" onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        {!unlocked ? (
          <form onSubmit={handleUnlock}>
            <p style={{ fontSize: '0.84rem', color: 'var(--muted)', marginBottom: 12 }}>
              ادخل الرمز السري للوحة المطور لتوليد أكواد التفعيل لعملائك (الرمز الافتراضي: <strong style={{ color: 'var(--primary)' }}>2026</strong>).
            </p>
            <div className="form-group">
              <label className="form-label">الرمز السري (PIN)</label>
              <input
                type="password"
                className="input"
                dir="ltr"
                style={{ textAlign: 'center', letterSpacing: 4, fontSize: '1.1rem' }}
                placeholder="••••"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                autoFocus
              />
            </div>
            {pinError && <p style={{ color: 'var(--red)', fontSize: '0.82rem', marginBottom: 10 }}>{pinError}</p>}
            <button type="submit" className="btn btn-primary btn-block">
              <Lock size={16} />
              دخول لوحة المطور
            </button>
          </form>
        ) : (
          <>
            <div className="tab-strip">
              <button className={tab === 'generate' ? 'active' : ''} onClick={() => setTab('generate')}>
                <KeyRound size={14} style={{ verticalAlign: 'middle', marginLeft: 4 }} />
                توليد كود
              </button>
              <button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>
                <History size={14} style={{ verticalAlign: 'middle', marginLeft: 4 }} />
                السجل ({log.length})
              </button>
              <button className={tab === 'settings' ? 'active' : ''} onClick={() => setTab('settings')}>
                <Settings size={14} style={{ verticalAlign: 'middle', marginLeft: 4 }} />
                الإعدادات
              </button>
            </div>

            {tab === 'generate' && (
              <form onSubmit={handleGenerate}>
                <div className="form-group">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                    <label className="form-label" style={{ marginBottom: 0 }}>كود جهاز العميل</label>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => setTargetCode(currentDeviceCode)}
                    >
                      استخدام كود جهازي الحالي
                    </button>
                  </div>
                  <input
                    className="input"
                    dir="ltr"
                    style={{ textAlign: 'center', fontFamily: 'Consolas, monospace', letterSpacing: 1 }}
                    placeholder="XXXX-XXXX-XXXX-XXXX"
                    value={targetCode}
                    onChange={(e) => setTargetCode(e.target.value.toUpperCase())}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">مدة التفعيل</label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 7 }}>
                    {LICENSE_DURATIONS.map((d) => (
                      <button
                        type="button"
                        key={d.id}
                        className={`chip-btn ${durationId === d.id ? 'active' : ''}`}
                        style={{ justifyContent: 'center', borderRadius: 11, padding: '9px 8px' }}
                        onClick={() => setDurationId(d.id)}
                      >
                        {d.label}
                      </button>
                    ))}
                  </div>
                </div>

                {genError && <p style={{ color: 'var(--red)', fontSize: '0.82rem', marginBottom: 10 }}>{genError}</p>}

                <button type="submit" className="btn btn-primary btn-block">
                  <KeyRound size={16} />
                  توليد كود التفعيل
                </button>

                {generated && (
                  <div className="card" style={{ marginTop: 14, marginBottom: 0, borderColor: 'var(--border-accent)' }}>
                    <div style={{ fontSize: '0.8rem', color: 'var(--muted)', display: 'flex', justifyContent: 'space-between' }}>
                      <span>كود التفعيل الجاهز ({generated.durationLabel})</span>
                      <span className="text-gold">{formatExpiryArabic(generated.expiresAt)}</span>
                    </div>
                    <div className="device-code-box" style={{ fontSize: '1.02rem', padding: 10 }}>
                      {generated.key}
                    </div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => handleCopyKey(generated.key)}>
                        {copied ? <Check size={15} color="var(--green)" /> : <Copy size={15} />}
                        نسخ
                      </button>
                      <button type="button" className="btn btn-success" style={{ flex: 1 }} onClick={() => handleSendWhatsApp(generated)}>
                        <MessageCircle size={15} />
                        إرسال واتساب
                      </button>
                      {generated.deviceCode === currentDeviceCode && (
                        <button type="button" className="btn btn-primary btn-block" onClick={handleActivateSelf}>
                          تفعيل جهازي الحالي فوراً بهذا الكود
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </form>
            )}

            {tab === 'history' && (
              <div className="tx-list" style={{ maxHeight: 340, overflowY: 'auto' }}>
                {log.length === 0 ? (
                  <div className="empty-state">لسه مفيش أكواد اتولّدت</div>
                ) : (
                  log.map((item, idx) => (
                    <div key={`${item.key}_${idx}`} className="tx-item">
                      <div className="tx-left">
                        <span className="tx-title" dir="ltr" style={{ fontFamily: 'Consolas, monospace', fontSize: '0.84rem', textAlign: 'right' }}>
                          {item.key}
                        </span>
                        <span className="tx-sub">
                          <span>الجهاز: {item.deviceCode}</span>
                          <span>• {item.durationLabel}</span>
                        </span>
                      </div>
                      <button className="mini-btn" onClick={() => handleCopyKey(item.key)}>
                        <Copy size={13} /> نسخ
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}

            {tab === 'settings' && (
              <form onSubmit={handleSaveSettings}>
                <div className="form-group">
                  <label className="form-label">اسم المطور / الإدارة (يظهر للعميل في شاشة التفعيل)</label>
                  <input className="input" value={devName} onChange={(e) => setDevName(e.target.value)} />
                </div>
                <div className="form-group">
                  <label className="form-label">رقم الواتساب بتاعك (بالكود الدولي مثل 2010xxxxxxxx)</label>
                  <input className="input" dir="ltr" value={devWa} onChange={(e) => setDevWa(e.target.value)} />
                </div>
                <div className="form-group">
                  <label className="form-label">الرمز السري للوحة المطور (PIN)</label>
                  <input className="input" dir="ltr" value={newPin} onChange={(e) => setNewPin(e.target.value)} />
                </div>
                <button type="submit" className="btn btn-primary btn-block">حفظ الإعدادات</button>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}
