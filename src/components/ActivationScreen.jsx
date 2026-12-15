import React, { useState } from 'react';
import { Copy, MessageCircle, KeyRound, ShieldCheck, Check, Settings2 } from 'lucide-react';
import {
  activateDeviceWithKey,
  getAdminConfig,
  getOrCreateDeviceCode
} from '../utils/licensing';

export default function ActivationScreen({ reason, onActivated, onOpenAdmin, onNotify }) {
  const deviceCode = getOrCreateDeviceCode();
  const adminCfg = getAdminConfig();
  const [keyInput, setKeyInput] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(deviceCode);
      setCopied(true);
      onNotify?.('تم نسخ كود الجهاز', 'success');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify?.('انسخ الكود يدوياً من المربع', 'error');
    }
  };

  const handleWhatsApp = () => {
    const phone = String(adminCfg.developerWhatsapp || '').replace(/[^\d]/g, '');
    const msg = encodeURIComponent(
      `السلام عليكم، محتاج كود تفعيل برنامج البحر برو.\nكود الجهاز:\n${deviceCode}`
    );
    const url = phone ? `https://wa.me/${phone}?text=${msg}` : `https://wa.me/?text=${msg}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleActivate = (e) => {
    e.preventDefault();
    setError('');
    if (!keyInput.trim()) {
      setError('الصق كود التفعيل أولاً');
      return;
    }
    const res = activateDeviceWithKey(keyInput);
    if (!res.valid) {
      setError(res.error || 'كود التفعيل غير صحيح');
      return;
    }
    onNotify?.(`تم تفعيل البرنامج بنجاح (${res.license.durationLabel})`, 'success');
    onActivated?.(res.license);
  };

  return (
    <div className="center-screen">
      <div className="auth-box">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <h2 style={{ fontSize: '1.3rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldCheck size={22} color="var(--primary)" />
            تفعيل البرنامج
          </h2>
          <span className="pill-badge gold">البحر برو</span>
        </div>

        <p style={{ fontSize: '0.84rem', color: 'var(--muted)', marginBottom: 14, lineHeight: 1.7 }}>
          <strong style={{ color: 'var(--red)' }}>تنبيه مهم:</strong> البيانات المحلية محفوظة جوه المتصفح، ومسح بيانات المتصفح أو الكاش بيمسح بيانات المحل — احرص على المزامنة السحابية أو حفظ نسخة احتياطية باستمرار. ابعت كود الجهاز اللي تحت لـ{' '}
          <strong style={{ color: 'var(--text)' }}>{adminCfg.developerName}</strong> على واتساب، وهيبعتلك كود التفعيل تحطه في الخانة اللي تحت.
        </p>

        {reason && reason !== 'not_activated' && (
          <div
            style={{
              background: 'var(--danger-bg)',
              color: 'var(--red)',
              border: '1px solid rgba(248,113,113,0.3)',
              borderRadius: 11,
              padding: '8px 12px',
              fontSize: '0.82rem',
              marginBottom: 12,
              fontWeight: 700
            }}
          >
            {reason}
          </div>
        )}

        <div className="form-group">
          <label className="form-label">كود الجهاز</label>
          <div className="device-code-box">{deviceCode}</div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-start' }}>
            <button type="button" className="chip-btn" onClick={handleCopy}>
              {copied ? <Check size={15} color="var(--green)" /> : <Copy size={15} />}
              {copied ? 'تم النسخ' : 'نسخ الكود'}
            </button>
            <button
              type="button"
              className="chip-btn"
              style={{ borderColor: 'rgba(52,211,153,0.45)', color: 'var(--green)' }}
              onClick={handleWhatsApp}
            >
              <MessageCircle size={15} />
              ابعته واتساب
            </button>
          </div>
        </div>

        <form onSubmit={handleActivate} style={{ marginTop: 14 }}>
          <div className="form-group">
            <label className="form-label">كود التفعيل</label>
            <input
              className="input"
              dir="ltr"
              style={{ textAlign: 'center', fontFamily: 'Consolas, monospace', letterSpacing: 1 }}
              placeholder="الصق الكود هنا (HP-...)"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
            />
          </div>

          {error && (
            <div style={{ color: 'var(--red)', fontSize: '0.82rem', fontWeight: 700, marginBottom: 10 }}>
              {error}
            </div>
          )}

          <button type="submit" className="btn btn-primary btn-block" style={{ padding: '12px' }}>
            <KeyRound size={17} />
            تفعيل
          </button>
        </form>

        <div style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--border)', textAlign: 'center' }}>
          <button
            type="button"
            className="mini-btn"
            style={{ margin: '0 auto', padding: '6px 12px' }}
            onClick={onOpenAdmin}
          >
            <Settings2 size={14} />
            لوحة المطور (توليد أكواد التفعيل)
          </button>
        </div>
      </div>
    </div>
  );
}
