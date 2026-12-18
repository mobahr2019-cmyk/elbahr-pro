import React, { useState } from 'react';
import { Users, UserCheck, Plus, ArrowDownLeft, ArrowUpRight, Trash2, CheckCircle2 } from 'lucide-react';
import {
  formatMoney,
  fromMinor,
  moneyFromInput,
  planPartyRemoval,
  resolveAccessRole,
  roleLabel,
  uid,
  USER_ROLES
} from '../data/accountingEngine';
import { verifyPin } from '../utils/users';
import { useAppBack } from '../utils/backNavigation';

export default function PartiesView({
  state,
  initialSubTab = 'customer', // 'customer' | 'supplier' | 'employee'
  activeEmployeeId,
  onSelectActiveEmployee,
  onSaveParty,
  onSaveEmployee,
  onDeleteEmployee,
  onPartyPayment,
  onUpdatePartyBalance,
  onRemoveParty,
  onNotify,
  canManageUsers = false,
  onSetUserAccess,
  currentUserId = '',
  canActivateOthers = false,
  canSetOwnerPin = false
}) {
  const hide = state.settings.hideAmounts;
  const cur = state.settings.currency;

  const [subTab, setSubTab] = useState(initialSubTab);
  const [showAdd, setShowAdd] = useState(false);
  const [selectedPartyId, setSelectedPartyId] = useState(null);

  // Add party / employee form
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [empRole, setEmpRole] = useState('موظف مبيعات وصيانة');
  const [notes, setNotes] = useState('');

  // Quick collect / pay form
  const [payAmount, setPayAmount] = useState('');
  const [payVaultId, setPayVaultId] = useState(state.vaults[0]?.id || '');
  const [payNotes, setPayNotes] = useState('');
  const [error, setError] = useState('');
  // Correcting a balance he typed wrong, and the way out of a card he made by mistake.
  const [editBalance, setEditBalance] = useState(null);
  const [removePlan, setRemovePlan] = useState(null);
  const [removeMode, setRemoveMode] = useState('archive');
  const [showArchived, setShowArchived] = useState(false);
  // Which user's access is being edited, and the PIN being typed for him
  const [pinFor, setPinFor] = useState('');
  const [pinValue, setPinValue] = useState('');
  // Taking over someone else's shift needs that person's own PIN.
  const [shiftFor, setShiftFor] = useState('');
  const [shiftPin, setShiftPin] = useState('');
  const [shiftError, setShiftError] = useState('');

  const startShiftFor = (emp) => {
    setShiftError('');
    setShiftPin('');
    if (emp.id === currentUserId) return;
    if (!canActivateOthers) {
      setShiftError('مش من حقك تفتح وردية لحد تاني — الوردية بتاعتك بس');
      setShiftFor(emp.id);
      return;
    }
    setShiftFor(emp.id);
  };

  const confirmShift = async (emp) => {
    setShiftError('');
    if (emp.pinHash) {
      const ok = await verifyPin(shiftPin, emp);
      if (!ok) {
        setShiftError('الرقم السري غلط');
        return;
      }
    } else if (!canManageUsers) {
      setShiftError('الموظف ده ملوش رقم سري — صاحب المحل لازم يحدده الأول');
      return;
    }
    setShiftFor('');
    setShiftPin('');
    onSelectActiveEmployee?.(emp.id);
  };

  // Back closes whatever this screen has open before it moves anywhere.
  useAppBack(() => {
    if (shiftFor) {
      setShiftFor('');
      setShiftPin('');
      setShiftError('');
      return true;
    }
    if (pinFor) {
      setPinFor('');
      setPinValue('');
      return true;
    }
    if (selectedPartyId) {
      setSelectedPartyId(null);
      return true;
    }
    if (showAdd) {
      setShowAdd(false);
      return true;
    }
    return false;
  });

  const visibleParties = state.parties.filter((p) => showArchived || !p.archived);
  const archivedCount = state.parties.filter((p) => p.archived).length;
  const customers = visibleParties.filter((p) => p.role === 'customer');
  const suppliers = visibleParties.filter((p) => p.role === 'supplier');
  // Archived cards leave the lists but not the books: what is owed is still owed.
  const totalCustomerDebt = state.parties.filter((p) => p.role === 'customer').reduce((s, p) => s + Math.max(0, p.balance), 0);
  const totalSupplierDebt = state.parties.filter((p) => p.role === 'supplier').reduce((s, p) => s + Math.max(0, p.balance), 0);

  const selectedParty = state.parties.find((p) => p.id === selectedPartyId);
  const partyTxs = selectedParty
    ? state.transactions.filter((t) => t.partyId === selectedParty.id)
    : [];

  const handleAddSubmit = (e) => {
    e.preventDefault();
    setError('');
    if (!name.trim()) return setError('اكتب الاسم الأول');
    if (subTab === 'employee') {
      onSaveEmployee({
        id: uid('emp'),
        name: name.trim(),
        role: empRole.trim() || 'موظف',
        phone: phone.trim(),
        active: true,
        createdAt: new Date().toISOString()
      });
      onNotify?.('تم إضافة الموظف بنجاح', 'success');
    } else {
      // Typed in pounds, stored once as piastres: 100 is 100.00, not 1.00.
      const openBal = moneyFromInput(openingBalance);
      onSaveParty({
        id: uid('party'),
        role: subTab,
        name: name.trim(),
        phone: phone.trim(),
        openingBalance: openBal,
        balance: openBal,
        notes: notes.trim(),
        createdAt: new Date().toISOString()
      });
      onNotify?.(subTab === 'customer' ? 'تم إضافة العميل' : 'تم إضافة المورد', 'success');
    }
    setName('');
    setPhone('');
    setOpeningBalance('0');
    setNotes('');
    setShowAdd(false);
  };

  const handlePaymentSubmit = (e) => {
    e.preventDefault();
    setError('');
    if (!selectedParty) return;
    const amt = Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0) return setError('اكتب مبلغ صحيح');
    try {
      const isCust = selectedParty.role === 'customer';
      onPartyPayment({
        type: isCust ? 'debt_collect' : 'debt_pay',
        title: isCust ? `قبض من العميل: ${selectedParty.name}` : `سداد للمورد: ${selectedParty.name}`,
        amount: amt,
        partyId: selectedParty.id,
        partyName: selectedParty.name,
        vaultId: payVaultId,
        employeeId: activeEmployeeId,
        notes: payNotes
      });
      setPayAmount('');
      setPayNotes('');
    } catch (err) {
      setError(err.message);
    }
  };

  const submitBalanceEdit = (e) => {
    e.preventDefault();
    setError('');
    try {
      onUpdatePartyBalance?.(selectedParty.id, editBalance);
      setEditBalance(null);
      onNotify?.(`تم تعديل رصيد ${selectedParty.name}`, 'success');
    } catch (err) {
      setError(err.message);
    }
  };

  const confirmRemoval = () => {
    setError('');
    try {
      const mode = removePlan?.hasMovements ? (removeMode || 'archive') : 'delete';
      onRemoveParty?.(selectedParty.id, mode);
      setRemovePlan(null);
      setSelectedPartyId(null);
      onNotify?.(mode === 'archive' ? 'تم أرشفة العميل — حركاته زي ما هي' : 'تم حذف العميل', 'success');
    } catch (err) {
      setError(err.message);
    }
  };

  const list = subTab === 'customer' ? customers : suppliers;

  return (
    <div>
      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">لنا عند العملاء</span>
          <span className="kpi-val text-green">{formatMoney(totalCustomerDebt, cur, hide)}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">للموردين عندنا</span>
          <span className="kpi-val text-red">{formatMoney(totalSupplierDebt, cur, hide)}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">الموظفين</span>
          <span className="kpi-val text-gold">{state.employees.length}</span>
        </div>
      </div>

      <div className="tab-strip">
        <button className={subTab === 'customer' ? 'active' : ''} onClick={() => { setSubTab('customer'); setSelectedPartyId(null); }}>
          العملاء ({customers.length})
        </button>
        <button className={subTab === 'supplier' ? 'active' : ''} onClick={() => { setSubTab('supplier'); setSelectedPartyId(null); }}>
          الموردين ({suppliers.length})
        </button>
        <button className={subTab === 'employee' ? 'active' : ''} onClick={() => { setSubTab('employee'); setSelectedPartyId(null); }}>
          الموظفين ({state.employees.length})
        </button>
      </div>

      <button className="btn btn-primary btn-block" style={{ marginBottom: 12 }} onClick={() => { setShowAdd(!showAdd); setError(''); }}>
        <Plus size={16} />
        {subTab === 'customer' ? 'إضافة عميل جديد' : subTab === 'supplier' ? 'إضافة مورد جديد' : 'إضافة موظف جديد'}
      </button>

      {showAdd && (
        <div className="card" style={{ borderColor: 'var(--border-accent)' }}>
          <form onSubmit={handleAddSubmit}>
            <div className="form-row">
              <div className="form-group">
                <label className="form-label">الاسم</label>
                <input className="input" placeholder="الاسم بالكامل" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">رقم الموبايل (اختياري)</label>
                <input className="input" dir="ltr" placeholder="010..." value={phone} onChange={(e) => setPhone(e.target.value)} />
              </div>
            </div>
            {subTab === 'employee' ? (
              <div className="form-group">
                <label className="form-label">الوظيفة / الدور</label>
                <input className="input" placeholder="فني صيانة / مبيعات / كاشير" value={empRole} onChange={(e) => setEmpRole(e.target.value)} />
              </div>
            ) : (
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">
                    {subTab === 'customer' ? 'رصيد افتتاحي (عليه لنا)' : 'رصيد افتتاحي (له عندنا)'}
                  </label>
                  <input type="number" step="any" className="input" value={openingBalance} onChange={(e) => setOpeningBalance(e.target.value)} />
                </div>
                <div className="form-group">
                  <label className="form-label">ملاحظات</label>
                  <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
                </div>
              </div>
            )}
            {error && <p style={{ color: 'var(--red)', fontSize: '0.82rem', marginBottom: 8 }}>{error}</p>}
            <button type="submit" className="btn btn-primary btn-block">حفظ</button>
          </form>
        </div>
      )}

      {/* Selected Party Ledger Modal / Card */}
      {selectedParty && (
        <div className="card" style={{ borderColor: 'var(--border-accent)' }}>
          <div className="card-header">
            <span className="card-title">
              دفتر {selectedParty.role === 'customer' ? 'العميل' : 'المورد'}: {selectedParty.name}
            </span>
            <button className="mini-btn" onClick={() => setSelectedPartyId(null)}>إغلاق الدفتر</button>
          </div>
          <div className="stat-row">
            <span className="text-muted">الرصيد الافتتاحي</span>
            <strong>{formatMoney(selectedParty.openingBalance, cur, hide)}</strong>
          </div>
          <div className="stat-row">
            <span className="text-muted">الرصيد الحالي</span>
            <strong className={selectedParty.role === 'customer' ? 'text-green' : 'text-red'}>
              {formatMoney(selectedParty.balance, cur, hide)}
            </strong>
          </div>

          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <button
              className="mini-btn"
              onClick={() => {
                setRemovePlan(null);
                setError('');
                setEditBalance(String(fromMinor(selectedParty.balance)));
              }}
            >
              تعديل الرصيد
            </button>
            <button
              className="mini-btn danger"
              onClick={() => {
                setEditBalance(null);
                setError('');
                setRemoveMode('archive');
                setRemovePlan(planPartyRemoval(state, selectedParty.id));
              }}
            >
              حذف / أرشفة
            </button>
          </div>

          {editBalance !== null && (
            <form onSubmit={submitBalanceEdit} style={{ marginTop: 10, padding: 10, background: 'var(--surface-2)', borderRadius: 10 }}>
              <div className="form-group">
                <label className="form-label">الرصيد الصحيح (بالجنيه)</label>
                <input
                  type="number"
                  step="any"
                  className="input"
                  value={editBalance}
                  onChange={(e) => setEditBalance(e.target.value)}
                />
              </div>
              <p className="text-muted" style={{ fontSize: '0.78rem' }}>
                اكتب المبلغ زي ما هو بالجنيه: 100 يعني 100 جنيه، و12.75 يعني 12 جنيه و75 قرش. الحركات المسجلة مش هتتغير.
              </p>
              {error && <p style={{ color: 'var(--red)', fontSize: '0.82rem', marginBottom: 8 }}>{error}</p>}
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="submit" className="mini-btn" style={{ flex: 1, justifyContent: 'center' }}>حفظ الرصيد</button>
                <button type="button" className="mini-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={() => setEditBalance(null)}>إلغاء</button>
              </div>
            </form>
          )}

          {removePlan && (
            <div className="card" style={{ marginTop: 10, background: 'var(--surface-2)', borderColor: 'var(--red)' }}>
              <div className="card-header">
                <span className="card-title">حذف {removePlan.name}؟</span>
              </div>
              {removePlan.hasMovements ? (
                <>
                  <p className="text-muted" style={{ fontSize: '0.82rem' }}>
                    {removePlan.name} عليه {removePlan.movementsCount} حركة بإجمالي {formatMoney(removePlan.movementsTotal, cur, hide)}.
                    الحركات دي متسجلة في الدفتر ومش هتتمسح.
                  </p>
                  <div className="stat-row">
                    <span className="text-muted">الرصيد الحالي</span>
                    <strong>{formatMoney(removePlan.balance, cur, hide)}</strong>
                  </div>
                  <div className="stat-row">
                    <span className="text-muted">المطلوب منه/له</span>
                    <strong>{removePlan.balance === 0 ? 'مفيش' : formatMoney(Math.abs(removePlan.balance), cur, hide)}</strong>
                  </div>
                  <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', margin: '10px 0', fontSize: '0.82rem' }}>
                    <input type="radio" name="removeMode" checked={removeMode === 'archive'} onChange={() => setRemoveMode('archive')} />
                    <span>أرشفة (المقترح): يختفي من القوايم، وحركاته ورصيده يفضلوا زي ما هما.</span>
                  </label>
                  <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', margin: '10px 0', fontSize: '0.82rem' }}>
                    <input type="radio" name="removeMode" checked={removeMode === 'unassign'} onChange={() => setRemoveMode('unassign')} />
                    <span>حذف نهائي: الكارت يتشال، والحركات تفضل في الدفتر من غير عميل.</span>
                  </label>
                </>
              ) : (
                <p className="text-muted" style={{ fontSize: '0.82rem' }}>
                  {removePlan.name} مالوش أي حركات، فالرصيد اللي عليه {formatMoney(removePlan.balance, cur, hide)} مش مرتبط بأي فلوس متسجلة.
                  لو حذفته هيتشال من الدفتر نهائي ومفيش أي مبلغ هيتغير.
                </p>
              )}
              {error && <p style={{ color: 'var(--red)', fontSize: '0.82rem', marginBottom: 8 }}>{error}</p>}
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="mini-btn danger" style={{ flex: 1, justifyContent: 'center' }} onClick={confirmRemoval}>
                  {removePlan.hasMovements && removeMode === 'archive' ? 'أرشفة' : 'حذف نهائي'}
                </button>
                <button className="mini-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={() => setRemovePlan(null)}>إلغاء</button>
              </div>
            </div>
          )}

          <form onSubmit={handlePaymentSubmit} style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
            <div className="form-row">
              <div className="form-group">
                <label className="form-label">
                  {selectedParty.role === 'customer' ? 'مبلغ القبض من العميل' : 'مبلغ السداد للمورد'}
                </label>
                <input type="number" step="any" className="input" placeholder="0" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">الخزنة / البنك</label>
                <select className="select" value={payVaultId} onChange={(e) => setPayVaultId(e.target.value)}>
                  {state.vaults.map((v) => (
                    <option key={v.id} value={v.id}>{v.name} ({formatMoney(v.balance, cur)})</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="form-group">
              <input className="input" placeholder="ملاحظة السداد / القبض (اختياري)" value={payNotes} onChange={(e) => setPayNotes(e.target.value)} />
            </div>
            {error && <p style={{ color: 'var(--red)', fontSize: '0.82rem', marginBottom: 8 }}>{error}</p>}
            <button type="submit" className={`btn btn-block ${selectedParty.role === 'customer' ? 'btn-success' : 'btn-danger'}`}>
              {selectedParty.role === 'customer' ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}
              {selectedParty.role === 'customer' ? 'تسجيل قبض' : 'تسجيل سداد'}
            </button>
          </form>

          <div style={{ marginTop: 14 }}>
            <div className="form-label">حركات الدفتر ({partyTxs.length})</div>
            {partyTxs.length === 0 ? (
              <div className="empty-state" style={{ padding: 12 }}>مفيش حركات مسجلة بعد</div>
            ) : (
              <div className="tx-list">
                {partyTxs.map((t) => (
                  <div key={t.id} className="tx-item" style={{ padding: '8px 10px' }}>
                    <div className="tx-left">
                      <span className="tx-title" style={{ fontSize: '0.85rem' }}>{t.title}</span>
                      <span className="tx-sub">{t.dateKey} {t.employeeName ? `• الموظف: ${t.employeeName}` : ''}</span>
                    </div>
                    <span className="tx-amount text-gold">{formatMoney(t.amount, cur, hide)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'employee' ? (
        <div className="tx-list">
          {state.employees.map((emp) => {
            const isCurrent = emp.id === activeEmployeeId;
            return (
              <div key={emp.id} className="tx-item" style={{ borderColor: isCurrent ? 'var(--primary)' : undefined }}>
                <div className="tx-left">
                  <div className="tx-title-row">
                    <span className="tx-title">{emp.name}</span>
                    <span className="pill-badge">{emp.role}</span>
                    {isCurrent && <span className="pill-badge green">الموظف النشط حالياً</span>}
                  </div>
                  {emp.phone && <span className="tx-sub">{emp.phone}</span>}
                </div>
                <div className="tx-actions">
                  {!isCurrent && (
                    <button className="mini-btn" onClick={() => startShiftFor(emp)}>
                      <CheckCircle2 size={13} color="var(--green)" /> تفعيل الوردية
                    </button>
                  )}
                  {canManageUsers && state.employees.length > 1 && emp.id !== currentUserId && (
                    <button className="mini-btn danger" onClick={() => onDeleteEmployee(emp.id)}>
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
                {shiftFor === emp.id && !isCurrent ? (
                  <div style={{ width: '100%', marginTop: 8 }}>
                    <div className="tx-sub" style={{ marginBottom: 4 }}>
                      لفتح وردية {emp.name} اكتب رقمه السري هو.
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <input
                        className="form-input"
                        style={{ maxWidth: 120 }}
                        type="password"
                        inputMode="numeric"
                        placeholder="••••"
                        value={shiftPin}
                        onChange={(e) => setShiftPin(e.target.value)}
                      />
                      <button className="mini-btn" onClick={() => confirmShift(emp)}>تأكيد</button>
                      <button className="mini-btn" onClick={() => { setShiftFor(''); setShiftPin(''); setShiftError(''); }}>
                        إلغاء
                      </button>
                    </div>
                    {shiftError ? <p className="text-red" style={{ fontSize: '0.78rem', margin: '4px 0 0' }}>{shiftError}</p> : null}
                  </div>
                ) : null}
                <div style={{ width: '100%', marginTop: 8 }}>
                  <div className="tx-sub" style={{ marginBottom: 6 }}>
                    الصلاحية: {roleLabel(resolveAccessRole(state, emp))}
                    {emp.pinHash ? ' · محمي برقم سري' : ' · بدون رقم سري'}
                  </div>
                  {canManageUsers && resolveAccessRole(state, emp) === 'owner' && !canSetOwnerPin ? (
                    <p className="text-muted" style={{ fontSize: '0.75rem', margin: 0 }}>
                      صاحب المحل بيدخل من غير رقم سري لأن المحل ملوش حساب سحابي (الحساب السحابي هو طريق الاستعادة).
                    </p>
                  ) : null}
                  {canManageUsers ? (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                      <select
                        className="select"
                        style={{ maxWidth: 160, padding: '6px 8px', fontSize: '0.8rem' }}
                        value={resolveAccessRole(state, emp)}
                        onChange={(e) => onSetUserAccess?.(emp, { accessRole: e.target.value })}
                      >
                        {USER_ROLES.map((r) => (
                          <option key={r.id} value={r.id}>{r.label}</option>
                        ))}
                      </select>
                      {resolveAccessRole(state, emp) === 'owner' && !canSetOwnerPin ? null : pinFor === emp.id ? (
                        <>
                          <input
                            className="form-input"
                            style={{ maxWidth: 120 }}
                            type="password"
                            inputMode="numeric"
                            placeholder="4 أرقام"
                            value={pinValue}
                            onChange={(e) => setPinValue(e.target.value)}
                          />
                          <button
                            className="mini-btn"
                            onClick={() => {
                              onSetUserAccess?.(emp, { pin: pinValue.trim() });
                              setPinFor('');
                              setPinValue('');
                            }}
                          >
                            حفظ الرقم
                          </button>
                          <button className="mini-btn" onClick={() => { setPinFor(''); setPinValue(''); }}>
                            إلغاء
                          </button>
                        </>
                      ) : (
                        <button className="mini-btn" onClick={() => { setPinFor(emp.id); setPinValue(''); }}>
                          {emp.pinHash ? 'تغيير الرقم السري' : 'تعيين رقم سري'}
                        </button>
                      )}
                      {emp.pinHash ? (
                        <button className="mini-btn danger" onClick={() => onSetUserAccess?.(emp, { pin: '' })}>
                          إزالة الرقم السري
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="tx-list">
          {archivedCount > 0 && (
            <button className="mini-btn" style={{ marginBottom: 8 }} onClick={() => setShowArchived((v) => !v)}>
              {showArchived ? 'إخفاء المؤرشف' : `عرض المؤرشف (${archivedCount})`}
            </button>
          )}
          {list.length === 0 ? (
            <div className="empty-state">
              {subTab === 'customer' ? 'مفيش عملاء مسجلين لسه' : 'مفيش موردين مسجلين لسه'}
            </div>
          ) : (
            list.map((p) => (
              <div key={p.id} className="tx-item" style={{ cursor: 'pointer' }} onClick={() => { setSelectedPartyId(p.id); setError(''); }}>
                <div className="module-card-info">
                  <div className="module-icon">
                    {subTab === 'customer' ? <Users size={18} /> : <UserCheck size={18} />}
                  </div>
                  <div>
                    <div className="tx-title">
                      {p.name}
                      {p.archived ? <span className="pill-badge" style={{ marginInlineStart: 6 }}>مؤرشف</span> : null}
                    </div>
                    <div className="tx-sub">
                      {p.phone && <span>{p.phone}</span>}
                      <span>• افتتاحي: {formatMoney(p.openingBalance, cur, hide)}</span>
                    </div>
                  </div>
                </div>
                <div className="tx-right">
                  <span className={`tx-amount ${p.balance > 0 ? (subTab === 'customer' ? 'text-green' : 'text-red') : 'text-muted'}`}>
                    {formatMoney(p.balance, cur, hide)}
                  </span>
                  <span className="mini-btn">فتح الدفتر</span>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
