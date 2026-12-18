import React, { useEffect, useMemo, useState } from 'react';
import { Wrench, Plus, MessageCircle, Check, X, Phone, Package } from 'lucide-react';
import { useAppBack } from '../utils/backNavigation';
import {
  REPAIR_STATUSES,
  createRepair,
  cancelRepair,
  deliverRepair,
  planRepairCancellation,
  formatMoney,
  repairOutstanding,
  repairStatusLabel,
  repairWhatsAppMessage,
  repairsForStatus,
  setRepairStatus
} from '../data/accountingEngine';

const FILTERS = [{ id: 'all', label: 'الكل' }, ...REPAIR_STATUSES];

export default function RepairDeskView({ state, onCommit, onNotify, employeeId = '', canDeliver = true, canCancel = true, openFormSignal = 0 }) {
  const cur = state.settings?.currency || 'ج.م';
  const hide = Boolean(state.settings?.hideAmounts);
  const [filter, setFilter] = useState('all');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ customerName: '', customerPhone: '', device: '', fault: '', quotedPrice: '', deposit: '', notes: '' });
  const [delivering, setDelivering] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [deliveryVault, setDeliveryVault] = useState('');
  const [partLines, setPartLines] = useState([]);
  const [error, setError] = useState('');

  // Asked for from the home screen: open the ticket form straight away.
  useEffect(() => {
    if (!openFormSignal) return;
    setError('');
    setShowForm(true);
  }, [openFormSignal]);

  const repairs = useMemo(() => repairsForStatus(state, filter), [state, filter]);
  const readyCount = useMemo(() => (state.repairs || []).filter((r) => r.status === 'ready').length, [state]);
  const openCount = useMemo(
    () => (state.repairs || []).filter((r) => r.status === 'new' || r.status === 'in_progress').length,
    [state]
  );

  const products = state.products || [];

  // Back closes the delivery panel before it moves a screen.
  useAppBack(() => {
    if (cancelling) {
      setCancelling(null);
      return true;
    }
    if (delivering) {
      setDelivering(null);
      return true;
    }
    if (showForm) {
      setShowForm(false);
      return true;
    }
    return false;
  });

  const addPartLine = () => setPartLines((lines) => [...lines, { productId: products[0]?.id || '', qty: 1 }]);
  const updatePartLine = (index, patch) =>
    setPartLines((lines) => lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  const removePartLine = (index) => setPartLines((lines) => lines.filter((_, i) => i !== index));

  const submit = (event) => {
    event.preventDefault();
    setError('');
    try {
      const next = createRepair(state, { ...form, parts: partLines, employeeId });
      onCommit(next);
      const ticket = next.repairs[0];
      onNotify?.(`تم فتح تذكرة رقم ${ticket.ticketNumber}`, 'success');
      setForm({ customerName: '', customerPhone: '', device: '', fault: '', quotedPrice: '', deposit: '', notes: '' });
      setPartLines([]);
      setShowForm(false);
    } catch (err) {
      setError(err.message);
    }
  };

  const changeStatus = (repair, statusId) => {
    try {
      onCommit(setRepairStatus(state, repair.id, statusId));
      onNotify?.(`تذكرة ${repair.ticketNumber}: ${repairStatusLabel(statusId)}`, 'success');
    } catch (err) {
      onNotify?.(err.message, 'error');
    }
  };

  const confirmDelivery = () => {
    if (!delivering) return;
    try {
      const next = deliverRepair(state, delivering.id, { vaultId: deliveryVault || state.vaults[0]?.id });
      onCommit(next);
      onNotify?.(`تذكرة ${delivering.ticketNumber} اتسلمت والحركة اتسجلت`, 'success');
      setDelivering(null);
    } catch (err) {
      onNotify?.(err.message, 'error');
    }
  };

  const cancel = (repair) => {
    try {
      // A delivered ticket already posted money: show the reversal before it happens.
      const plan = planRepairCancellation(state, repair.id);
      if (plan.delivered) {
        setCancelling(plan);
        return;
      }
      onCommit(cancelRepair(state, repair.id));
      onNotify?.(`تم إلغاء تذكرة ${repair.ticketNumber} وإرجاع القطع للمخزن`, 'success');
    } catch (err) {
      onNotify?.(err.message, 'error');
    }
  };

  const confirmCancel = () => {
    if (!cancelling) return;
    try {
      onCommit(cancelRepair(state, cancelling.repair.id));
      onNotify?.(`تم إلغاء تذكرة ${cancelling.repair.ticketNumber} وعكس مبلغها`, 'success');
    } catch (err) {
      onNotify?.(err.message, 'error');
    }
    setCancelling(null);
  };

  const sendWhatsApp = (repair) => {
    const phone = String(repair.customerPhone || '').replace(/\D/g, '');
    const text = encodeURIComponent(repairWhatsAppMessage(repair, state.settings?.shopName));
    const intl = phone.startsWith('0') ? `2${phone}` : phone;
    window.open(`https://wa.me/${intl}?text=${text}`, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="view-stack">
      <div className="card">
        <div className="card-header">
          <span className="card-title">
            <Wrench size={18} color="var(--primary)" /> ورشة الصيانة
          </span>
          <span className="pill-badge gold">
            {openCount} شغّال · {readyCount} جاهز
          </span>
        </div>
        <div className="stat-row">
          <span className="text-muted">تذاكر مفتوحة</span>
          <strong>{openCount}</strong>
        </div>
        <div className="stat-row">
          <span className="text-muted">جاهزة للتسليم</span>
          <strong className="text-green">{readyCount}</strong>
        </div>
        <button className="btn btn-primary btn-block" style={{ marginTop: 10 }} onClick={() => setShowForm((v) => !v)}>
          <Plus size={16} /> تذكرة جديدة
        </button>
      </div>

      {showForm ? (
        <form className="card" onSubmit={submit}>
          <div className="card-header">
            <span className="card-title">تذكرة جديدة</span>
          </div>
          <label className="form-label">اسم العميل</label>
          <input className="form-input" value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} />
          <label className="form-label">تليفون العميل *</label>
          <input
            className="form-input"
            dir="ltr"
            inputMode="tel"
            required
            value={form.customerPhone}
            onChange={(e) => setForm({ ...form, customerPhone: e.target.value })}
            placeholder="01xxxxxxxxx"
          />
          <label className="form-label">الجهاز *</label>
          <input
            className="form-input"
            required
            value={form.device}
            onChange={(e) => setForm({ ...form, device: e.target.value })}
            placeholder="مثال: Samsung A52"
          />
          <label className="form-label">العيب</label>
          <input className="form-input" value={form.fault} onChange={(e) => setForm({ ...form, fault: e.target.value })} />
          <label className="form-label">السعر المتفق عليه ({cur})</label>
          <input
            className="form-input"
            type="number"
            step="0.01"
            min="0"
            value={form.quotedPrice}
            onChange={(e) => setForm({ ...form, quotedPrice: e.target.value })}
          />

          <label className="form-label">دفعة مقدمة عند الاستلام ({cur}) — اختياري</label>
          <input
            className="form-input"
            type="number"
            step="0.01"
            min="0"
            value={form.deposit}
            onChange={(e) => setForm({ ...form, deposit: e.target.value })}
          />
          <p className="text-muted" style={{ fontSize: '0.75rem', marginTop: -4 }}>
            سجّل الدفعة المقدمة كحركة دخل وقت ما تستلمها. الورشة بتحاسب الباقي وقت التسليم، مش الاتنين.
          </p>

          <label className="form-label">
            <Package size={14} /> قطع غيار من المخزن
          </label>
          {partLines.map((line, index) => (
            <div key={index} style={{ display: 'flex', gap: 8, marginBottom: 6 }}>
              <select
                className="form-input"
                value={line.productId}
                onChange={(e) => updatePartLine(index, { productId: e.target.value })}
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (متاح {p.qty})
                  </option>
                ))}
              </select>
              <input
                className="form-input"
                style={{ width: 80 }}
                type="number"
                min="1"
                value={line.qty}
                onChange={(e) => updatePartLine(index, { qty: Number(e.target.value) })}
              />
              <button type="button" className="btn btn-secondary" onClick={() => removePartLine(index)}>
                <X size={14} />
              </button>
            </div>
          ))}
          {products.length > 0 ? (
            <button type="button" className="btn btn-secondary btn-block" onClick={addPartLine} style={{ marginBottom: 8 }}>
              <Plus size={14} /> إضافة قطعة
            </button>
          ) : (
            <p className="text-muted" style={{ fontSize: '0.8rem' }}>المخزن فاضي — أضف قطع غيار من شاشة المخزن الأول.</p>
          )}

          {error ? <p className="text-red" style={{ fontSize: '0.85rem' }}>{error}</p> : null}
          <button className="btn btn-primary btn-block" type="submit">
            <Check size={16} /> فتح التذكرة
          </button>
        </form>
      ) : null}

      <div className="card">
        <div className="card-header">
          <span className="card-title">قائمة التذاكر</span>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`chip-btn ${filter === f.id ? 'active' : ''}`}
              style={{ padding: '8px 12px', borderRadius: 12 }}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>

        {repairs.length === 0 ? (
          <p className="text-muted">مفيش تذاكر في القسم ده.</p>
        ) : (
          repairs.map((repair) => (
            <div
              key={repair.id}
              style={{
                border: '1px solid var(--border)',
                borderRadius: 12,
                padding: 12,
                marginBottom: 10,
                background: repair.status === 'ready' ? 'var(--success-bg, rgba(52,211,153,0.08))' : 'transparent'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <strong>
                  #{repair.ticketNumber} — {repair.device}
                </strong>
                <span className={`pill-badge ${repair.status === 'ready' ? 'green' : 'gold'}`}>{repairStatusLabel(repair.status)}</span>
              </div>
              <div className="text-muted" style={{ fontSize: '0.85rem', marginTop: 4 }}>
                {repair.customerName || 'بدون اسم'} · <span dir="ltr">{repair.customerPhone}</span>
                {repair.fault ? ` · ${repair.fault}` : ''}
              </div>
              <div className="text-muted" style={{ fontSize: '0.85rem' }}>
                السعر: {formatMoney(repair.quotedPrice, cur, hide)} · قطع: {formatMoney(repair.partsCost, cur, hide)}
                {repair.parts?.length ? ` (${repair.parts.map((p) => `${p.name}×${p.qty}`).join('، ')})` : ''}
              </div>
              {repair.deposit > 0 ? (
                <div className="text-muted" style={{ fontSize: '0.85rem' }}>
                  مقدمة: {formatMoney(repair.deposit, cur, hide)} · الباقي: {formatMoney(repairOutstanding(repair), cur, hide)}
                </div>
              ) : null}
              {repair.settlementTxId ? (
                <div className="text-green" style={{ fontSize: '0.85rem' }}>
                  اتسجلت حركة صيانة بقيمة {formatMoney(repair.settledAmount, cur, hide)}
                </div>
              ) : null}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                {repair.status !== 'delivered' && repair.status !== 'canceled' ? (
                  <>
                    <button type="button" className="btn btn-secondary" onClick={() => changeStatus(repair, 'in_progress')}>
                      بدء الإصلاح
                    </button>
                    <button type="button" className="btn btn-success" onClick={() => changeStatus(repair, 'ready')}>
                      <Check size={14} /> جاهز
                    </button>
                    {canDeliver ? (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => {
                          setDelivering(repair);
                          setDeliveryVault(state.vaults[0]?.id || '');
                        }}
                      >
                        تم التسليم
                      </button>
                    ) : null}
                  </>
                ) : null}
                <button type="button" className="btn btn-success" onClick={() => sendWhatsApp(repair)}>
                  <MessageCircle size={14} /> واتساب
                </button>
                <a className="btn btn-secondary" href={`tel:${repair.customerPhone}`} style={{ textDecoration: 'none' }}>
                  <Phone size={14} /> اتصال
                </a>
                {canCancel && repair.status !== 'canceled' ? (
                  <button type="button" className="btn btn-danger" onClick={() => cancel(repair)}>
                    <X size={14} /> إلغاء
                  </button>
                ) : null}
              </div>
              {cancelling?.repair?.id === repair.id ? (
                <div style={{ marginTop: 8, padding: 10, border: '1px dashed var(--border)', borderRadius: 10 }}>
                  <p style={{ fontSize: '0.85rem', marginTop: 0 }}>
                    التذكرة دي اتسلمت واتسجلت حركة صيانة. لو أكدت الإلغاء، الحركة هتتشال والفلوس هترجع زي ما كانت، والقطع هترجع للمخزن.
                  </p>
                  {cancelling.rows.map((row) => (
                    <div className="stat-row" key={row.vaultId}>
                      <span>{row.name}</span>
                      <span>
                        من <strong>{formatMoney(row.from, cur, hide)}</strong> إلى{' '}
                        <strong className={row.to < row.from ? 'text-red' : 'text-green'}>{formatMoney(row.to, cur, hide)}</strong>
                      </span>
                    </div>
                  ))}
                  {cancelling.rows.some((row) => row.negative) ? (
                    <p className="text-red" style={{ fontSize: '0.8rem' }}>تنبيه: الخزنة هتنزل تحت الصفر.</p>
                  ) : null}
                  <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                    <button type="button" className="btn btn-danger" onClick={confirmCancel}>
                      تأكيد الإلغاء
                    </button>
                    <button type="button" className="btn btn-secondary" onClick={() => setCancelling(null)}>
                      رجوع
                    </button>
                  </div>
                </div>
              ) : null}
              {delivering?.id === repair.id ? (
                <div style={{ marginTop: 8, padding: 10, border: '1px dashed var(--border)', borderRadius: 10 }}>
                  <p style={{ fontSize: '0.85rem', marginTop: 0 }}>
                    هتتسجل حركة صيانة بقيمة {formatMoney(repairOutstanding(repair), cur, hide)} على الخزنة اللي تختارها.
                  </p>
                  <select className="form-input" value={deliveryVault} onChange={(e) => setDeliveryVault(e.target.value)}>
                    {state.vaults.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                  <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                    <button type="button" className="btn btn-primary" onClick={confirmDelivery}>
                      <Check size={14} /> تأكيد التسليم
                    </button>
                    <button type="button" className="btn btn-secondary" onClick={() => setDelivering(null)}>
                      رجوع
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
