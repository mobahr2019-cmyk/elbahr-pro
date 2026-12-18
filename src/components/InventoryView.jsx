import React, { useState } from 'react';
import { Package, Plus, AlertTriangle, ShoppingCart, PackagePlus, Trash2, Edit3, Search } from 'lucide-react';
import { formatMoney, fromMinor, moneyFromInput, uid } from '../data/accountingEngine';

import { useAppBack } from '../utils/backNavigation';

export default function InventoryView({
  state,
  onSaveProduct,
  onDeleteProduct,
  onRecordDamage,
  onDeleteDamage,
  onOpenPos,
  onOpenPurchase,
  onNotify,
  readOnly = false
}) {
  const hide = state.settings.hideAmounts;

  useAppBack(() => {
    if (typeof showAdd !== 'undefined' && showAdd) {
      setShowAdd(false);
      return true;
    }
    return false;
  });
  const cur = state.settings.currency;

  const [subTab, setSubTab] = useState('stock'); // 'stock' | 'damages'
  const [query, setQuery] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [editingProd, setEditingProd] = useState(null);

  // Product form
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [category, setCategory] = useState('اكسسوارات');
  const [buyPrice, setBuyPrice] = useState('');
  const [sellPrice, setSellPrice] = useState('');
  const [qty, setQty] = useState('');
  const [minQty, setMinQty] = useState('3');

  // Damage form
  const [dmgProductId, setDmgProductId] = useState(state.products[0]?.id || '');
  const [dmgQty, setDmgQty] = useState('1');
  const [dmgReason, setDmgReason] = useState('');
  const [error, setError] = useState('');

  const totalBuyVal = state.products.reduce((s, p) => s + p.qty * p.buyPrice, 0);
  const totalSellVal = state.products.reduce((s, p) => s + p.qty * p.sellPrice, 0);
  const totalDamagesVal = state.damages.reduce((s, d) => s + (d.totalLoss || 0), 0);

  const filteredProducts = state.products.filter((p) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      (p.brand || '').toLowerCase().includes(q) ||
      (p.category || '').toLowerCase().includes(q)
    );
  });

  const openCreate = () => {
    setEditingProd(null);
    setName('');
    setBrand('');
    setCategory('اكسسوارات');
    setBuyPrice('');
    setSellPrice('');
    setQty('0');
    setMinQty('3');
    setError('');
    setShowAdd(true);
  };

  const openEdit = (p) => {
    setEditingProd(p);
    setName(p.name);
    setBrand(p.brand || '');
    setCategory(p.category || 'اكسسوارات');
    setBuyPrice(String(fromMinor(p.buyPrice)));
    setSellPrice(String(fromMinor(p.sellPrice)));
    setQty(String(p.qty));
    setMinQty(String(p.minQty || 3));
    setError('');
    setShowAdd(true);
  };

  const handleSaveProduct = (e) => {
    e.preventDefault();
    setError('');
    if (!name.trim()) return setError('اكتب اسم الصنف');
    // Typed in pounds, stored once as piastres.
    const bp = moneyFromInput(buyPrice);
    const sp = moneyFromInput(sellPrice);
    const qVal = Math.max(0, Number(qty) || 0);
    onSaveProduct({
      id: editingProd ? editingProd.id : uid('prod'),
      name: name.trim(),
      brand: brand.trim(),
      category,
      buyPrice: bp,
      sellPrice: sp,
      qty: qVal,
      totalBought: editingProd ? editingProd.totalBought : qVal,
      totalSold: editingProd ? editingProd.totalSold : 0,
      minQty: Number(minQty) || 3,
      createdAt: editingProd ? editingProd.createdAt : new Date().toISOString()
    });
    setShowAdd(false);
    onNotify?.(editingProd ? 'تم تعديل الصنف' : 'تم إضافة الصنف للمخزن', 'success');
  };

  const handleRecordDamage = (e) => {
    e.preventDefault();
    setError('');
    try {
      onRecordDamage({ productId: dmgProductId, qty: Number(dmgQty), reason: dmgReason });
      setDmgQty('1');
      setDmgReason('');
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div>
      <div className="kpi-grid">
        {readOnly ? null : (
          <div className="kpi-card">
            <span className="kpi-label">قيمة البضاعة (شراء)</span>
            <span className="kpi-val text-gold">{formatMoney(totalBuyVal, cur, hide)}</span>
          </div>
        )}
        <div className="kpi-card">
          <span className="kpi-label">قيمة البضاعة (بيع)</span>
          <span className="kpi-val text-green">{formatMoney(totalSellVal, cur, hide)}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">إجمالي التوالف</span>
          <span className="kpi-val text-red">{formatMoney(totalDamagesVal, cur, hide)}</span>
        </div>
      </div>

      <div className="tab-strip">
        <button className={subTab === 'stock' ? 'active' : ''} onClick={() => setSubTab('stock')}>
          <Package size={14} style={{ verticalAlign: 'middle', marginLeft: 5 }} />
          بضاعة المحل ({state.products.length})
        </button>
        <button className={subTab === 'damages' ? 'active' : ''} onClick={() => setSubTab('damages')}>
          <AlertTriangle size={14} style={{ verticalAlign: 'middle', marginLeft: 5 }} />
          التوالف ({state.damages.length})
        </button>
      </div>

      {subTab === 'stock' && (
        <>
          <div className="actions-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
            {!readOnly && (
              <button className="action-btn primary" onClick={openCreate}>
                <Plus size={15} /> صنف جديد
              </button>
            )}
            <button className="action-btn" onClick={onOpenPos}>
              <ShoppingCart size={15} color="var(--green)" /> بيع (خارج)
            </button>
            {!readOnly && (
              <button className="action-btn" onClick={onOpenPurchase}>
                <PackagePlus size={15} color="var(--cyan)" /> شراء (داخل)
              </button>
            )}
          </div>

          {showAdd && (
            <div className="card" style={{ borderColor: 'var(--border-accent)' }}>
              <div className="card-header">
                <span className="card-title">{editingProd ? 'تعديل صنف' : 'إضافة صنف جديد للمخزن'}</span>
                <button className="mini-btn" onClick={() => setShowAdd(false)}>إغلاق</button>
              </div>
              <form onSubmit={handleSaveProduct}>
                <div className="form-row">
                  <div className="form-group">
                    <label className="form-label">اسم الصنف</label>
                    <input className="input" placeholder="مثال: شاحن سامسونج 25W أصلي" value={name} onChange={(e) => setName(e.target.value)} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">البراند</label>
                    <input className="input" placeholder="سامسونج / آيفون / أنكر..." value={brand} onChange={(e) => setBrand(e.target.value)} />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label className="form-label">القسم</label>
                    <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
                      <option value="موبايلات">موبايلات</option>
                      <option value="اكسسوارات">اكسسوارات</option>
                      <option value="قطع غيار صيانة">قطع غيار صيانة</option>
                      <option value="شواحن وسماعات">شواحن وسماعات</option>
                      <option value="جرابات واسكرينات">جرابات واسكرينات</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">الكمية الحالية</label>
                    <input type="number" min="0" className="input" value={qty} onChange={(e) => setQty(e.target.value)} />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label className="form-label">سعر الشراء</label>
                    <input type="number" step="any" className="input" value={buyPrice} onChange={(e) => setBuyPrice(e.target.value)} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">سعر البيع</label>
                    <input type="number" step="any" className="input" value={sellPrice} onChange={(e) => setSellPrice(e.target.value)} />
                  </div>
                </div>
                {error && <p style={{ color: 'var(--red)', fontSize: '0.82rem', marginBottom: 8 }}>{error}</p>}
                <button type="submit" className="btn btn-primary btn-block">حفظ الصنف</button>
              </form>
            </div>
          )}

          <div className="search-box">
            <Search size={17} color="var(--muted)" />
            <input placeholder="ابحث باسم الصنف أو البراند..." value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>

          <div className="tx-list">
            {filteredProducts.length === 0 ? (
              <div className="empty-state">مفيش أصناف في المخزن لسه — اضغط «صنف جديد» وابدأ</div>
            ) : (
              filteredProducts.map((p) => (
                <div key={p.id} className="tx-item">
                  <div className="tx-left">
                    <div className="tx-title-row">
                      <span className="tx-title">{p.name}</span>
                      {p.brand && <span className="pill-badge">{p.brand}</span>}
                      <span className={`pill-badge ${p.qty <= (p.minQty || 3) ? 'red' : 'green'}`}>
                        متبقي: {p.qty}
                      </span>
                    </div>
                    <div className="tx-sub">
                      {readOnly ? null : <span>شراء: {formatMoney(p.buyPrice, cur, hide)} • </span>}
                      <span>بيع: {formatMoney(p.sellPrice, cur, hide)}</span>
                      <span>• مباعة: {p.totalSold || 0}</span>
                    </div>
                  </div>
                  <div className="tx-right">
                    {readOnly ? null : (
                      <span className="tx-amount text-gold">{formatMoney(p.qty * p.buyPrice, cur, hide)}</span>
                    )}
                    <div className="tx-actions">
                      {readOnly ? null : (
                        <button className="mini-btn" onClick={() => openEdit(p)}><Edit3 size={12} /> تعديل</button>
                      )}
                      {!readOnly && (
                        <button className="mini-btn danger" onClick={() => onDeleteProduct(p.id)}><Trash2 size={12} /></button>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}

      {subTab === 'damages' && (
        <>
          <div className="card" style={{ borderColor: 'rgba(248,113,113,0.35)' }}>
            <div className="card-header">
              <span className="card-title"><AlertTriangle size={17} color="var(--red)" /> تسجيل تالف جديد</span>
            </div>
            <p style={{ fontSize: '0.8rem', color: 'var(--muted)', marginBottom: 10 }}>
              التالف بيتخصم من المخزن وتتحسب قيمته تلقائياً بسعر الشراء، ومابيأثرش على رصيد الخزنة ولا الدخل.
            </p>
            <form onSubmit={handleRecordDamage}>
              <div className="form-group">
                <label className="form-label">الصنف التالف</label>
                <select className="select" value={dmgProductId} onChange={(e) => setDmgProductId(e.target.value)}>
                  <option value="">-- اختار صنف --</option>
                  {state.products.filter((p) => p.qty > 0).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (متبقي: {p.qty} — تكلفة الوحدة: {p.buyPrice} {cur})
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">الكمية التالفة</label>
                  <input type="number" min="1" className="input" value={dmgQty} onChange={(e) => setDmgQty(e.target.value)} />
                </div>
                <div className="form-group">
                  <label className="form-label">السبب</label>
                  <input className="input" placeholder="كسر / عيب صناعة / تلف بالصيانة" value={dmgReason} onChange={(e) => setDmgReason(e.target.value)} />
                </div>
              </div>
              {error && <p style={{ color: 'var(--red)', fontSize: '0.82rem', marginBottom: 8 }}>{error}</p>}
              <button type="submit" className="btn btn-danger btn-block">تسجيل التالف</button>
            </form>
          </div>

          <div className="tx-list">
            {state.damages.length === 0 ? (
              <div className="empty-state">مفيش توالف مسجلة</div>
            ) : (
              state.damages.map((d) => (
                <div key={d.id} className="tx-item">
                  <div className="tx-left">
                    <div className="tx-title-row">
                      <span className="tx-title">{d.productName} × {d.qty}</span>
                      {d.batchId && <span className="pill-badge gold">مقفول</span>}
                    </div>
                    <div className="tx-sub">
                      <span>السبب: {d.reason}</span>
                      <span>• {d.dateKey}</span>
                    </div>
                  </div>
                  <div className="tx-right">
                    <span className="tx-amount text-red">{formatMoney(d.totalLoss, cur, hide)}</span>
                    {!d.batchId && (
                      <button className="mini-btn danger" onClick={() => onDeleteDamage(d.id)}>
                        <Trash2 size={12} /> تراجع
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}
