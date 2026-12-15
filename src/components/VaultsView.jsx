import React, { useState } from 'react';
import { Wallet, Landmark, Smartphone, Plus, ArrowDownLeft, ArrowUpRight, ArrowLeftRight } from 'lucide-react';
import { formatMoney, uid } from '../data/accountingEngine';

export default function VaultsView({ state, onAddVault, onVaultAction, onNotify }) {
  const hide = state.settings.hideAmounts;
  const cur = state.settings.currency;

  const [actionMode, setActionMode] = useState(null); // 'vault_deposit' | 'vault_withdraw' | 'vault_transfer' | 'new_vault'
  const [vaultId, setVaultId] = useState(state.vaults[0]?.id || '');
  const [toVaultId, setToVaultId] = useState(state.vaults[1]?.id || '');
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');

  // New vault form
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState('cash');
  const [newOpening, setNewOpening] = useState('0');
  const [error, setError] = useState('');

  const totalCash = state.vaults.filter((v) => v.type === 'cash').reduce((s, v) => s + v.balance, 0);
  const totalBanks = state.vaults.filter((v) => v.type !== 'cash').reduce((s, v) => s + v.balance, 0);

  const handleActionSubmit = (e) => {
    e.preventDefault();
    setError('');
    try {
      if (actionMode === 'new_vault') {
        if (!newName.trim()) return setError('اكتب اسم الخزنة أو البنك');
        onAddVault({
          id: uid('v'),
          name: newName.trim(),
          type: newType,
          balance: Math.max(0, Number(newOpening) || 0),
          createdAt: new Date().toISOString()
        });
        setNewName('');
        setNewOpening('0');
        setActionMode(null);
        onNotify?.('تم إضافة الحساب بنجاح', 'success');
        return;
      }

      const amt = Number(amount);
      if (!Number.isFinite(amt) || amt <= 0) return setError('المبلغ لازم يكون أكبر من صفر');
      const fromV = state.vaults.find((v) => v.id === vaultId);
      const toV = state.vaults.find((v) => v.id === toVaultId);
      const title =
        actionMode === 'vault_deposit'
          ? `إيداع في ${fromV?.name || 'الخزنة'}`
          : actionMode === 'vault_withdraw'
            ? `سحب من ${fromV?.name || 'الخزنة'}`
            : `تحويل من ${fromV?.name || ''} إلى ${toV?.name || ''}`;

      onVaultAction({
        type: actionMode,
        title,
        amount: amt,
        vaultId,
        toVaultId: actionMode === 'vault_transfer' ? toVaultId : '',
        notes
      });
      setAmount('');
      setNotes('');
      setActionMode(null);
    } catch (err) {
      setError(err.message);
    }
  };

  const renderIcon = (type) => {
    if (type === 'bank') return <Landmark size={19} />;
    if (type === 'wallet') return <Smartphone size={19} />;
    return <Wallet size={19} />;
  };

  const typeLabel = (type) => (type === 'bank' ? 'بنك' : type === 'wallet' ? 'محفظة إلكترونية' : 'خزنة كاش');

  return (
    <div>
      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">إجمالي الخزن (كاش)</span>
          <span className="kpi-val text-green">{formatMoney(totalCash, cur, hide)}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">البنوك والمحافظ</span>
          <span className="kpi-val text-gold">{formatMoney(totalBanks, cur, hide)}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">إجمالي السيولة</span>
          <span className="kpi-val text-cyan">{formatMoney(totalCash + totalBanks, cur, hide)}</span>
        </div>
      </div>

      <div className="actions-grid">
        <button className="action-btn primary" onClick={() => { setActionMode('vault_deposit'); setError(''); }}>
          <ArrowDownLeft size={16} /> إيداع
        </button>
        <button className="action-btn" onClick={() => { setActionMode('vault_withdraw'); setError(''); }}>
          <ArrowUpRight size={16} color="var(--red)" /> سحب
        </button>
        <button className="action-btn" onClick={() => { setActionMode('vault_transfer'); setError(''); }}>
          <ArrowLeftRight size={16} color="var(--cyan)" /> تحويل بينهم
        </button>
        <button className="action-btn" onClick={() => { setActionMode('new_vault'); setError(''); }}>
          <Plus size={16} color="var(--primary)" /> إضافة خزنة/بنك
        </button>
      </div>

      {actionMode && (
        <div className="card" style={{ borderColor: 'var(--border-accent)' }}>
          <div className="card-header">
            <span className="card-title">
              {actionMode === 'vault_deposit' && 'إيداع رصيد جديد'}
              {actionMode === 'vault_withdraw' && 'سحب من الرصيد (محمي ضد السحب الزائد)'}
              {actionMode === 'vault_transfer' && 'تحويل بين الخزن والبنوك'}
              {actionMode === 'new_vault' && 'إضافة خزنة أو بنك أو محفظة'}
            </span>
            <button className="mini-btn" onClick={() => setActionMode(null)}>إلغاء</button>
          </div>

          <form onSubmit={handleActionSubmit}>
            {actionMode === 'new_vault' ? (
              <>
                <div className="form-row">
                  <div className="form-group">
                    <label className="form-label">الاسم</label>
                    <input className="input" placeholder="انستا باي / بنك مصر / درج الكاش" value={newName} onChange={(e) => setNewName(e.target.value)} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">النوع</label>
                    <select className="select" value={newType} onChange={(e) => setNewType(e.target.value)}>
                      <option value="cash">خزنة كاش</option>
                      <option value="wallet">محفظة إلكترونية</option>
                      <option value="bank">حساب بنكي</option>
                    </select>
                  </div>
                </div>
                <div className="form-group">
                  <label className="form-label">الرصيد الافتتاحي</label>
                  <input type="number" step="any" className="input" value={newOpening} onChange={(e) => setNewOpening(e.target.value)} />
                </div>
              </>
            ) : (
              <>
                <div className="form-row">
                  <div className="form-group">
                    <label className="form-label">{actionMode === 'vault_transfer' ? 'من حساب' : 'الحساب'}</label>
                    <select className="select" value={vaultId} onChange={(e) => setVaultId(e.target.value)}>
                      {state.vaults.map((v) => (
                        <option key={v.id} value={v.id}>{v.name} ({v.balance} {cur})</option>
                      ))}
                    </select>
                  </div>
                  {actionMode === 'vault_transfer' && (
                    <div className="form-group">
                      <label className="form-label">إلى حساب</label>
                      <select className="select" value={toVaultId} onChange={(e) => setToVaultId(e.target.value)}>
                        {state.vaults.map((v) => (
                          <option key={v.id} value={v.id}>{v.name} ({v.balance} {cur})</option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className="form-group">
                    <label className="form-label">المبلغ</label>
                    <input type="number" step="any" className="input" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
                  </div>
                </div>
                <div className="form-group">
                  <label className="form-label">ملاحظة</label>
                  <input className="input" placeholder="سبب الإيداع / السحب / التحويل" value={notes} onChange={(e) => setNotes(e.target.value)} />
                </div>
              </>
            )}

            {error && <p style={{ color: 'var(--red)', fontSize: '0.84rem', fontWeight: 700, marginBottom: 10 }}>{error}</p>}
            <button type="submit" className="btn btn-primary btn-block">تأكيد التنفيذ</button>
          </form>
        </div>
      )}

      <div className="tx-list">
        {state.vaults.map((v) => (
          <div key={v.id} className="tx-item">
            <div className="module-card-info">
              <div className="module-icon">{renderIcon(v.type)}</div>
              <div>
                <div className="tx-title">{v.name}</div>
                <div className="tx-sub">{typeLabel(v.type)}</div>
              </div>
            </div>
            <div className="tx-amount text-gold">{formatMoney(v.balance, cur, hide)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
