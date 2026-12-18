import React, { useState, useMemo } from 'react';
import { X, Plus, Trash2, ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { formatMoney, fromMinor, todayDateKey } from '../data/accountingEngine';

export default function TransactionModal({
  mode, // 'income' | 'expense' | 'maintenance' | 'accessory' | 'purchase'
  editTx = null,
  state,
  activeEmployeeId,
  onSave,
  onClose
}) {
  const initialType = editTx ? editTx.type : (mode || 'income');
  const [type, setType] = useState(initialType);
  const [title, setTitle] = useState(editTx?.title || '');
  // Stored money is piastres; every field the shop types or reads is pounds.
  const [amount, setAmount] = useState(editTx ? String(fromMinor(editTx.amount)) : '');
  const [paymentMethod, setPaymentMethod] = useState(editTx?.paymentMethod || 'cash');
  const [vaultId, setVaultId] = useState(editTx?.vaultId || state.vaults[0]?.id || '');
  const [partyId, setPartyId] = useState(editTx?.partyId || '');
  const [partyName, setPartyName] = useState(editTx?.partyName || '');
  const [brand, setBrand] = useState(editTx?.brand || '');
  const [deviceModel, setDeviceModel] = useState(editTx?.deviceModel || '');
  const [fault, setFault] = useState(editTx?.fault || '');
  const [partsCost, setPartsCost] = useState(editTx?.partsCost ? String(fromMinor(editTx.partsCost)) : '');
  const [maintenanceStatus, setMaintenanceStatus] = useState(editTx?.maintenanceStatus || 'delivered');
  const [employeeId, setEmployeeId] = useState(editTx?.employeeId || activeEmployeeId || state.employees[0]?.id || '');
  const [dateKey, setDateKey] = useState(editTx?.dateKey || todayDateKey());
  const [notes, setNotes] = useState(editTx?.notes || '');
  const [error, setError] = useState('');

  // Line items for POS ('accessory') & Purchase ('purchase')
  const [lines, setLines] = useState(() => {
    if (editTx?.items?.length) {
      return editTx.items.map((item) => ({
        ...item,
        unitPrice: fromMinor(item.unitPrice),
        lineTotal: fromMinor(item.lineTotal),
        buyPrice: fromMinor(item.buyPrice)
      }));
    }
    return [];
  });
  const [pickProductId, setPickProductId] = useState(state.products[0]?.id || '');
  const [pickQty, setPickQty] = useState('1');
  const [pickPrice, setPickPrice] = useState('');

  const isMultiLine = type === 'accessory' || type === 'purchase';
  // An archived card keeps its history but cannot be picked for a new movement.
  const customers = useMemo(() => state.parties.filter((p) => p.role === 'customer' && !p.archived), [state.parties]);
  const suppliers = useMemo(() => state.parties.filter((p) => p.role === 'supplier' && !p.archived), [state.parties]);
  const selectedVault = state.vaults.find((v) => v.id === vaultId);
  const linesTotal = useMemo(() => lines.reduce((s, l) => s + l.qty * l.unitPrice, 0), [lines]);

  const handleSelectProduct = (pid) => {
    setPickProductId(pid);
    const prod = state.products.find((p) => p.id === pid);
    if (prod) {
      setPickPrice(String(fromMinor(type === 'purchase' ? prod.buyPrice : prod.sellPrice)));
    }
  };

  const handleAddLine = () => {
    setError('');
    const prod = state.products.find((p) => p.id === pickProductId);
    if (!prod) return setError('ضيف صنف في بضاعة المحل الأول أو اكتب المبلغ مباشرة');
    const q = Number(pickQty);
    const pr = Number(pickPrice !== '' ? pickPrice : (type === 'purchase' ? prod.buyPrice : prod.sellPrice));
    if (!Number.isFinite(q) || q <= 0) return setError('الكمية لازم تكون أكبر من صفر');
    if (!Number.isFinite(pr) || pr < 0) return setError('السعر غير صحيح');
    if (type === 'accessory' && q > prod.qty) {
      return setError(`المتاح في المخزن من "${prod.name}" هو ${prod.qty} فقط`);
    }
    setLines((prev) => [
      ...prev,
      {
        productId: prod.id,
        name: prod.name,
        brand: prod.brand || '',
        qty: q,
        unitPrice: pr,
        buyPrice: fromMinor(prod.buyPrice || 0),
        lineTotal: Number((q * pr).toFixed(2))
      }
    ]);
    setPickQty('1');
    setPickPrice('');
  };

  const handleRemoveLine = (idx) => {
    setLines((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    const finalAmount = lines.length > 0 ? linesTotal : Number(amount);
    if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
      return setError('اكتب مبلغ صحيح أكبر من صفر');
    }
    const chosenParty = state.parties.find((p) => p.id === partyId);
    const autoBrand = brand || lines[0]?.brand || '';
    const autoTitle =
      title.trim() ||
      (lines.length > 0
        ? lines.map((l) => `${l.name} ×${l.qty}`).join(' + ')
        : type === 'maintenance'
          ? `صيانة ${brand || deviceModel || 'جهاز'}${fault ? ` - ${fault}` : ''}`
          : '');

    try {
      onSave({
        type,
        title: autoTitle,
        amount: finalAmount,
        paymentMethod,
        vaultId: paymentMethod === 'cash' ? vaultId : '',
        partyId,
        partyName: chosenParty ? chosenParty.name : partyName.trim(),
        brand: autoBrand,
        deviceModel,
        fault,
        partsCost: Number(partsCost) || 0,
        maintenanceStatus,
        employeeId,
        dateKey,
        items: lines,
        notes
      });
    } catch (err) {
      setError(err.message);
    }
  };

  const isOutgoing = type === 'expense' || type === 'purchase';

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {isOutgoing ? (
              <ArrowUpRight size={19} color="var(--red)" />
            ) : (
              <ArrowDownLeft size={19} color="var(--green)" />
            )}
            {editTx ? 'تعديل حركة' : 'تسجيل حركة جديدة'}
          </h3>
          <button className="icon-square-btn" onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        {!editTx && (
          <div className="filter-pills" style={{ marginBottom: 12 }}>
            {[
              { id: 'income', label: '+ دخل (داخل)' },
              { id: 'maintenance', label: 'صيانة موبايل' },
              { id: 'accessory', label: 'بيع / اكسسوار' },
              { id: 'expense', label: '- مصروف (خارج)' },
              { id: 'purchase', label: 'شراء بضاعة' }
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                className={`filter-pill ${type === t.id ? 'active' : ''}`}
                onClick={() => {
                  setType(t.id);
                  setLines([]);
                  setPaymentMethod('cash');
                  setPartyId('');
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          {/* Maintenance specific fields */}
          {type === 'maintenance' && (
            <div className="card" style={{ padding: 12, background: 'var(--surface-2)' }}>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">البراند / الماركة</label>
                  <input className="input" placeholder="سامسونج / آيفون / شاومي..." value={brand} onChange={(e) => setBrand(e.target.value)} />
                </div>
                <div className="form-group">
                  <label className="form-label">موديل الجهاز</label>
                  <input className="input" placeholder="مثال: A54 / iPhone 13" value={deviceModel} onChange={(e) => setDeviceModel(e.target.value)} />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">العطل / الخدمة</label>
                  <input className="input" placeholder="شاشة / بطارية / سوفت وير..." value={fault} onChange={(e) => setFault(e.target.value)} />
                </div>
                <div className="form-group">
                  <label className="form-label">تكلفة قطعة الغيار (اختياري)</label>
                  <input type="number" step="any" className="input" placeholder="0" value={partsCost} onChange={(e) => setPartsCost(e.target.value)} />
                </div>
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">حالة الصيانة</label>
                <select className="select" value={maintenanceStatus} onChange={(e) => setMaintenanceStatus(e.target.value)}>
                  <option value="delivered">تم التسليم والتحصيل (الفلوس اتقبضت)</option>
                </select>
                <p className="text-muted" style={{ fontSize: '0.75rem', margin: '4px 0 0' }}>
                  الحركة هنا بتزوّد الخزنة على طول. لو الجهاز لسه ما اتسلمش، سجّله تذكرة في ورشة الصيانة — التذكرة مش بتحرك فلوس لحد ما تسلّم.
                </p>
              </div>
            </div>
          )}

          {/* Multi-line items builder for POS & Purchases */}
          {isMultiLine && state.products.length > 0 && (
            <div className="card" style={{ padding: 12, background: 'var(--surface-2)' }}>
              <label className="form-label">
                {type === 'purchase' ? 'أصناف فاتورة الشراء (بسطور — بتتضاف للمخزن تلقائياً)' : 'أصناف البيع (بتتخصم من المخزن تلقائياً)'}
              </label>
              <div className="form-group">
                <select className="select" value={pickProductId} onChange={(e) => handleSelectProduct(e.target.value)}>
                  <option value="">-- اختار صنف من المخزن --</option>
                  {state.products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} {p.brand ? `(${p.brand})` : ''} — متبقي: {p.qty} | {type === 'purchase' ? `شراء ${fromMinor(p.buyPrice)}` : `بيع ${fromMinor(p.sellPrice)}`}
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-row">
                <div className="form-group" style={{ marginBottom: 8 }}>
                  <label className="form-label">الكمية</label>
                  <input type="number" min="1" className="input" value={pickQty} onChange={(e) => setPickQty(e.target.value)} />
                </div>
                <div className="form-group" style={{ marginBottom: 8 }}>
                  <label className="form-label">سعر الوحدة</label>
                  <input
                    type="number"
                    step="any"
                    className="input"
                    placeholder="تلقائي"
                    value={pickPrice}
                    onChange={(e) => setPickPrice(e.target.value)}
                  />
                </div>
              </div>
              <button type="button" className="btn btn-secondary btn-block" onClick={handleAddLine}>
                <Plus size={15} /> إضافة السطر للفاتورة
              </button>

              {lines.length > 0 && (
                <div className="tx-list" style={{ marginTop: 10 }}>
                  {lines.map((l, idx) => (
                    <div key={`${l.productId}_${idx}`} className="tx-item" style={{ padding: '8px 10px' }}>
                      <div className="tx-left">
                        <span className="tx-title" style={{ fontSize: '0.84rem' }}>{l.name}</span>
                        <span className="tx-sub">{l.qty} × {l.unitPrice} = {l.lineTotal} {state.settings.currency}</span>
                      </div>
                      <button type="button" className="mini-btn danger" onClick={() => handleRemoveLine(idx)}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, color: 'var(--primary)', padding: '4px 4px 0' }}>
                    <span>إجمالي الفاتورة:</span>
                    <span>{formatMoney(linesTotal, state.settings.currency)}</span>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="form-row">
            <div className="form-group">
              <label className="form-label">الوصف / البيان</label>
              <input
                className="input"
                placeholder={type === 'expense' ? 'إيجار / كهرباء / نقل...' : 'بيان الحركة'}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label className="form-label">المبلغ ({state.settings.currency})</label>
              <input
                type="number"
                step="any"
                className="input"
                dir="ltr"
                style={{ fontWeight: 800, fontSize: '1rem' }}
                placeholder="0"
                disabled={lines.length > 0}
                value={lines.length > 0 ? String(linesTotal) : amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
          </div>

          {/* Payment method (cash vs credit) */}
          {type !== 'expense' && (
            <div className="form-group">
              <label className="form-label">طريقة الدفع</label>
              <div className="tab-strip" style={{ marginBottom: 0 }}>
                <button type="button" className={paymentMethod === 'cash' ? 'active' : ''} onClick={() => setPaymentMethod('cash')}>
                  نقدي / خزنة / محفظة
                </button>
                <button type="button" className={paymentMethod === 'credit' ? 'active' : ''} onClick={() => setPaymentMethod('credit')}>
                  آجل (على الحساب)
                </button>
              </div>
            </div>
          )}

          {paymentMethod === 'cash' ? (
            <div className="form-group">
              <label className="form-label">
                الخزنة / البنك {selectedVault ? `(المتاح: ${formatMoney(selectedVault.balance, state.settings.currency)})` : ''}
              </label>
              <select className="select" value={vaultId} onChange={(e) => setVaultId(e.target.value)}>
                {state.vaults.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} — الرصيد: {formatMoney(v.balance, state.settings.currency)}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="form-group">
              <label className="form-label">{type === 'purchase' ? 'اختار المورد (آجل)' : 'اختار العميل (آجل)'}</label>
              <select className="select" value={partyId} onChange={(e) => setPartyId(e.target.value)}>
                <option value="">-- اختار من القائمة --</option>
                {(type === 'purchase' ? suppliers : customers).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (الرصيد الحالي: {formatMoney(p.balance, state.settings.currency)})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="form-row">
            {paymentMethod === 'cash' && type !== 'expense' && (
              <div className="form-group">
                <label className="form-label">{type === 'purchase' ? 'اسم المورد (اختياري)' : 'اسم العميل (اختياري)'}</label>
                <input
                  className="input"
                  placeholder="اسم العميل للبحث"
                  value={partyName}
                  onChange={(e) => setPartyName(e.target.value)}
                />
              </div>
            )}
            <div className="form-group">
              <label className="form-label">الموظف المسؤول</label>
              <select className="select" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
                <option value="">بدون تحديد</option>
                {state.employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>{emp.name}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">التاريخ</label>
              <input type="date" className="input" value={dateKey} onChange={(e) => setDateKey(e.target.value)} />
            </div>
          </div>

          {type !== 'maintenance' && (
            <div className="form-row">
              <div className="form-group">
                <label className="form-label">البراند / التصنيف (اختياري)</label>
                <input className="input" placeholder="مثال: آيفون / سامسونج / شواحن" value={brand} onChange={(e) => setBrand(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">ملاحظات</label>
                <input className="input" placeholder="ملاحظة سريعة" value={notes} onChange={(e) => setNotes(e.target.value)} />
              </div>
            </div>
          )}

          {error && (
            <div
              style={{
                background: 'var(--danger-bg)',
                color: 'var(--red)',
                padding: '9px 12px',
                borderRadius: 10,
                fontSize: '0.84rem',
                fontWeight: 700,
                marginBottom: 10
              }}
            >
              {error}
            </div>
          )}

          <button type="submit" className="btn btn-primary btn-block" style={{ padding: '12px' }}>
            {editTx ? 'حفظ التعديل' : 'حفظ الحركة'}
          </button>
        </form>
      </div>
    </div>
  );
}
