import React, { useEffect, useRef, useState } from 'react';
import { Copy, MessageCircle, ShieldCheck, RefreshCw, Check, WifiOff } from 'lucide-react';
import {
  activateWithToken,
  describeLicenceProblem,
  getOrCreateDeviceCode,
  getSupportConfig,
  refreshLicense
} from '../utils/licensing';

const AUTO_CHECK_MS = 20000;

export default function ActivationScreen({ reason, onActivated, onNotify }) {
  const deviceCode = getOrCreateDeviceCode();
  const support = getSupportConfig();
  const [status, setStatus] = useState({ checking: false, message: '', kind: 'info' });
  const [copied, setCopied] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const [tokenBusy, setTokenBusy] = useState(false);
  const timerRef = useRef(null);

  const check = async ({ quiet = false } = {}) => {
    if (!quiet) setStatus({ checking: true, message: 'جاري التحقق من الترخيص...', kind: 'info' });
    const result = await refreshLicense();
    if (result.active) {
      setStatus({ checking: false, message: 'تم التفعيل بنجاح', kind: 'success' });
      onNotify?.(`تم تفعيل البرنامج (${result.license?.planLabel || 'مفعّل'})`, 'success');
      onActivated?.(result);
      return result;
    }
    if (result.offline) {
      setStatus({ checking: false, message: describeLicenceProblem('offline'), kind: 'warn' });
      return result;
    }
    setStatus({ checking: false, message: describeLicenceProblem(result.reason), kind: 'warn' });
    return result;
  };

  useEffect(() => {
    check({ quiet: true });
    timerRef.current = setInterval(() => {
      check({ quiet: true });
    }, AUTO_CHECK_MS);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleToken = async (event) => {
    event.preventDefault();
    if (!tokenInput.trim()) {
      setStatus({ checking: false, message: 'الصق كود التفعيل أولاً', kind: 'warn' });
      return;
    }
    setTokenBusy(true);
    const result = await activateWithToken(tokenInput);
    setTokenBusy(false);
    if (!result.valid) {
      setStatus({ checking: false, message: result.error || 'كود التفعيل غير صحيح', kind: 'warn' });
      return;
    }
    setTokenInput('');
    setStatus({ checking: false, message: 'تم التفعيل بكود المطور', kind: 'success' });
    onNotify?.('تم تفعيل البرنامج بكود المطور', 'success');
    onActivated?.(result.status);
  };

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
    const phone = String(support.developerWhatsapp || '').replace(/[^\d]/g, '');
    const message = encodeURIComponent(
      `السلام عليكم، محتاج تفعيل برنامج البحر برو.\nكود الجهاز:\n${deviceCode}`
    );
    const url = phone ? `https://wa.me/${phone}?text=${message}` : `https://wa.me/?text=${message}`;
    window.open(url, '_blank', 'noopener,noreferrer');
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

        <p className="text-muted" style={{ marginBottom: 12, lineHeight: 1.7 }}>
          التفعيل مرتبط بكود الجهاز ده. ابعت الكود للمطور على واتساب، وأول ما يتم التفعيل البرنامج هيفتح
          لوحده — مفيش كود تدخله بنفسك.
        </p>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            background: 'var(--surface-2, rgba(255,255,255,0.04))',
            border: '1px solid var(--border, rgba(255,255,255,0.12))',
            borderRadius: 10,
            padding: '10px 12px',
            marginBottom: 12
          }}
        >
          <span dir="ltr" style={{ fontFamily: 'monospace', fontSize: '1.05rem', letterSpacing: 1 }}>
            {deviceCode}
          </span>
          <button className="btn btn-secondary" type="button" onClick={handleCopy} style={{ padding: '6px 10px' }}>
            {copied ? <Check size={16} color="var(--green)" /> : <Copy size={16} />}
          </button>
        </div>

        <button className="btn btn-primary btn-block" type="button" onClick={handleWhatsApp} style={{ marginBottom: 10 }}>
          <MessageCircle size={16} /> إرسال الكود للمطور على واتساب
        </button>

        <button
          className="btn btn-secondary btn-block"
          type="button"
          onClick={() => check()}
          disabled={status.checking}
          style={{ marginBottom: 12 }}
        >
          <RefreshCw size={16} /> {status.checking ? 'جاري التحقق...' : 'تحقق من التفعيل الآن'}
        </button>

        <form onSubmit={handleToken} style={{ marginBottom: 12 }}>
          <label style={{ display: 'block', fontSize: '0.82rem', color: 'var(--muted)', marginBottom: 6 }}>
            عندك كود تفعيل من المطور؟ الصقه هنا (يشتغل من غير إنترنت)
          </label>
          <textarea
            dir="ltr"
            rows={3}
            value={tokenInput}
            onChange={(event) => setTokenInput(event.target.value)}
            placeholder="v1...."
            style={{
              width: '100%',
              boxSizing: 'border-box',
              fontFamily: 'monospace',
              fontSize: '0.8rem',
              borderRadius: 10,
              padding: 10,
              background: 'var(--surface-2, rgba(255,255,255,0.04))',
              color: 'inherit',
              border: '1px solid var(--border, rgba(255,255,255,0.12))'
            }}
          />
          <button className="btn btn-primary btn-block" type="submit" disabled={tokenBusy} style={{ marginTop: 8 }}>
            <ShieldCheck size={16} /> {tokenBusy ? 'جاري التحقق...' : 'تفعيل بالكود'}
          </button>
        </form>

        {status.message ? (
          <div
            className="text-muted"
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              lineHeight: 1.7,
              color: status.kind === 'success' ? 'var(--green)' : undefined
            }}
          >
            {status.kind === 'warn' ? <WifiOff size={16} /> : <ShieldCheck size={16} />}
            <span>{status.message}</span>
          </div>
        ) : null}

        {reason && !status.message ? (
          <div className="text-muted" style={{ lineHeight: 1.7 }}>
            {describeLicenceProblem(reason)}
          </div>
        ) : null}

        <div className="text-muted" style={{ marginTop: 14, fontSize: '0.85rem' }}>
          تنبيه: البيانات محفوظة جوه المتصفح، ومسح بيانات المتصفح بيمسح بيانات المحل — احرص على المزامنة
          السحابية أو حفظ نسخة احتياطية باستمرار.
        </div>
      </div>
    </div>
  );
}
