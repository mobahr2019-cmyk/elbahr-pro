import React, { useState, useMemo } from 'react';
import { BarChart3, Lock, Calculator, ChevronRight, ChevronLeft } from 'lucide-react';
import { computeMonthlyReport, computeZakat, formatMoney, fromMinor, moneyFromInput } from '../data/accountingEngine';

export default function ReportsZakatView({
  state,
  mode = 'reports', // 'reports' | 'zakat'
  onUpdateGoldPrice,
  onCloseDay
}) {
  const hide = state.settings.hideAmounts;
  const cur = state.settings.currency;

  const months = useMemo(() => {
    const set = new Set();
    state.transactions.forEach((t) => set.add(t.monthKey));
    state.damages.forEach((d) => set.add(d.monthKey));
    return ['all', ...Array.from(set).sort().reverse()];
  }, [state.transactions, state.damages]);

  const [monthIdx, setMonthIdx] = useState(0);
  const selectedMonth = months[monthIdx] || 'all';
  const [subTab, setSubTab] = useState('monthly'); // 'monthly' | 'batches'
  const [selectedBatchId, setSelectedBatchId] = useState(null);
  const [goldInput, setGoldInput] = useState(String(fromMinor(state.settings.goldPricePerGram || 410000)));

  const report = useMemo(() => computeMonthlyReport(state, selectedMonth), [state, selectedMonth]);
  const zakat = useMemo(() => computeZakat(state), [state]);

  if (mode === 'zakat') {
    return (
      <div>
        <div className="card" style={{ borderColor: 'var(--border-accent)' }}>
          <div className="card-header">
            <span className="card-title"><Calculator size={19} color="var(--primary)" /> حاسبة الزكاة التلقائية</span>
            <span className={`pill-badge ${zakat.eligible ? 'green' : 'gold'}`}>
              {zakat.eligible ? 'بلغ النصاب' : 'أقل من النصاب'}
            </span>
          </div>

          <div className="form-group">
            <label className="form-label">سعر جرام الذهب عيار 24 اليوم ({cur}) — لحساب النصاب (85 جرام)</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="number"
                className="input"
                value={goldInput}
                onChange={(e) => setGoldInput(e.target.value)}
              />
              <button
                className="btn btn-primary"
                onClick={() => onUpdateGoldPrice(moneyFromInput(goldInput) || 410000)}
              >
                تحديث
              </button>
            </div>
          </div>

          <div className="stat-row">
            <span className="text-muted">السيولة في الخزن الكاش</span>
            <strong>{formatMoney(zakat.totalCash, cur, hide)}</strong>
          </div>
          <div className="stat-row">
            <span className="text-muted">الأرصدة في البنوك والمحافظ</span>
            <strong>{formatMoney(zakat.totalBanks, cur, hide)}</strong>
          </div>
          <div className="stat-row">
            <span className="text-muted">قيمة البضاعة بالمخزن (سعر الشراء)</span>
            <strong>{formatMoney(zakat.stockBuyValue, cur, hide)}</strong>
          </div>
          <div className="stat-row">
            <span className="text-muted">+ ديون لنا عند العملاء</span>
            <strong className="text-green">{formatMoney(zakat.customerReceivables, cur, hide)}</strong>
          </div>
          <div className="stat-row">
            <span className="text-muted">- ديون علينا للموردين</span>
            <strong className="text-red">{formatMoney(zakat.supplierPayables, cur, hide)}</strong>
          </div>
          <div className="stat-row" style={{ fontSize: '1rem', borderTop: '1px solid var(--border-accent)', marginTop: 6 }}>
            <strong>إجمالي وعاء الزكاة</strong>
            <strong className="text-gold">{formatMoney(zakat.zakatBase, cur, hide)}</strong>
          </div>
          <div className="stat-row">
            <span className="text-muted">قيمة النصاب (85 جم ذهب)</span>
            <span>{formatMoney(zakat.nisab, cur, hide)}</span>
          </div>

          <div
            className="card"
            style={{
              marginTop: 12,
              marginBottom: 0,
              textAlign: 'center',
              background: zakat.eligible ? 'var(--success-bg)' : 'var(--surface-2)',
              borderColor: zakat.eligible ? 'var(--green)' : 'var(--border)'
            }}
          >
            <div style={{ fontSize: '0.85rem', color: 'var(--muted)' }}>الزكاة المستحقة (2.5%)</div>
            <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginTop: 4 }}>
              {!zakat.eligible
                ? 'الوعاء أقل من النصاب — مفيش زكاة ولا عدّاد حول'
                : zakat.hawlComplete
                  ? 'تم الحول — الزكاة واجبة الآن'
                  : zakat.hawlStart
                    ? `الحول بدأ ${new Date(zakat.hawlStart).toLocaleDateString('ar-EG')} — باقي ${zakat.hawlDaysRemaining} يوم`
                    : 'جاري بدء عدّاد الحول (سنة قمرية)'}
            </div>
            <div style={{ fontSize: '1.6rem', fontWeight: 800, color: zakat.eligible ? 'var(--green)' : 'var(--muted)' }}>
              {formatMoney(zakat.zakatDue, cur, hide)}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const selectedBatch = state.batches.find((b) => b.id === selectedBatchId);
  const batchTxs = selectedBatch ? state.transactions.filter((t) => t.batchId === selectedBatch.id) : [];

  return (
    <div>
      <div className="tab-strip">
        <button className={subTab === 'monthly' ? 'active' : ''} onClick={() => setSubTab('monthly')}>
          <BarChart3 size={14} style={{ verticalAlign: 'middle', marginLeft: 5 }} />
          التقرير الشهري الكامل
        </button>
        <button className={subTab === 'batches' ? 'active' : ''} onClick={() => setSubTab('batches')}>
          <Lock size={14} style={{ verticalAlign: 'middle', marginLeft: 5 }} />
          سجل التقفيلات ({state.batches.length})
        </button>
      </div>

      {subTab === 'monthly' ? (
        <>
          <div className="month-bar">
            <button
              className="icon-square-btn"
              disabled={monthIdx >= months.length - 1}
              onClick={() => setMonthIdx((i) => Math.min(months.length - 1, i + 1))}
            >
              <ChevronRight size={17} />
            </button>
            <span>{selectedMonth === 'all' ? 'كل الشهور' : `شهر ${selectedMonth}`}</span>
            <button
              className="icon-square-btn"
              disabled={monthIdx <= 0}
              onClick={() => setMonthIdx((i) => Math.max(0, i - 1))}
            >
              <ChevronLeft size={17} />
            </button>
          </div>

          <div className="kpi-grid">
            <div className="kpi-card">
              <span className="kpi-label">إجمالي الدخل</span>
              <span className="kpi-val text-green">{formatMoney(report.income, cur, hide)}</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">إجمالي المصروف</span>
              <span className="kpi-val text-red">{formatMoney(report.expense, cur, hide)}</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">صافي الفترة</span>
              <span className="kpi-val text-gold">{formatMoney(report.net, cur, hide)}</span>
            </div>
          </div>

          <div className="card">
            <div className="card-title" style={{ marginBottom: 8 }}>ملخص العمليات التفصيلي</div>
            <div className="stat-row">
              <span className="text-muted">إيرادات الصيانة ({report.maintenanceCount} جهاز)</span>
              <strong className="text-gold">{formatMoney(report.maintenanceTotal, cur, hide)}</strong>
            </div>
            <div className="stat-row">
              <span className="text-muted">تكلفة قطع الغيار المستخدمة في الصيانة</span>
              <strong className="text-red">{formatMoney(report.maintenancePartsCost, cur, hide)}</strong>
            </div>
            <div className="stat-row">
              <span className="text-muted">ربح الصيانة بعد قطع الغيار</span>
              <strong className="text-green">{formatMoney(report.maintenanceProfit, cur, hide)}</strong>
            </div>
            <div className="stat-row">
              <span className="text-muted">مبيعات البضاعة والاكسسوار</span>
              <strong className="text-green">{formatMoney(report.goodsSales, cur, hide)}</strong>
            </div>
            <div className="stat-row">
              <span className="text-muted">ربح البضاعة المباعة</span>
              <strong className="text-green">{formatMoney(report.goodsSalesProfit, cur, hide)}</strong>
            </div>
            <div className="stat-row">
              <span className="text-muted">مشتريات البضاعة</span>
              <strong>{formatMoney(report.goodsPurchases, cur, hide)}</strong>
            </div>
            <div className="stat-row">
              <span className="text-muted">التوالف ({report.damagesCount})</span>
              <strong className="text-red">{formatMoney(report.damagesTotal, cur, hide)}</strong>
            </div>
            <div className="stat-row">
              <span className="text-muted">تحصيل من العملاء (قبض)</span>
              <strong className="text-cyan">{formatMoney(report.collected, cur, hide)}</strong>
            </div>
            <div className="stat-row">
              <span className="text-muted">سداد للموردين</span>
              <strong className="text-red">{formatMoney(report.paidSuppliers, cur, hide)}</strong>
            </div>
            <div className="stat-row">
              <span className="text-muted">الزكاة المقدّرة حالياً</span>
              <strong className="text-gold">{formatMoney(report.zakat.zakatDue, cur, hide)}</strong>
            </div>
          </div>

          <div className="card">
            <div className="card-title" style={{ marginBottom: 8 }}>أكثر الخدمات والأصناف تحقيقاً للدخل</div>
            {report.topServices.length === 0 ? (
              <div className="empty-state" style={{ padding: 12 }}>مفيش بيانات كافية في الفترة دي</div>
            ) : (
              report.topServices.map((s) => (
                <div key={s.name} className="stat-row">
                  <span>{s.name}</span>
                  <strong className="text-gold">{formatMoney(s.total, cur, hide)}</strong>
                </div>
              ))
            )}
          </div>

          <div className="card">
            <div className="card-title" style={{ marginBottom: 8 }}>ملخص حركات الموظفين</div>
            {report.employeesSummary.length === 0 ? (
              <div className="empty-state" style={{ padding: 12 }}>مفيش حركات مربوطة بموظفين لسه</div>
            ) : (
              report.employeesSummary.map((e) => (
                <div key={e.name} className="stat-row">
                  <span>{e.name} ({e.count} حركة)</span>
                  <span className="text-green">مبيعات: {formatMoney(e.sales, cur, hide)}</span>
                </div>
              ))
            )}
          </div>
        </>
      ) : (
        <>
          <button className="close-day-btn" style={{ marginBottom: 12 }} onClick={onCloseDay}>
            <Lock size={17} /> تقفيل اليوم الحالي وبدء دفعة جديدة
          </button>

          {selectedBatch && (
            <div className="card" style={{ borderColor: 'var(--border-accent)' }}>
              <div className="card-header">
                <span className="card-title">دفعة تقفيل #{selectedBatch.number} ({selectedBatch.dateKey})</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  {onOpenBatchReport ? (
                    <button className="mini-btn" onClick={() => onOpenBatchReport(selectedBatch)}>تقرير / طباعة</button>
                  ) : null}
                  <button className="mini-btn" onClick={() => setSelectedBatchId(null)}>إغلاق</button>
                </div>
              </div>
              <div className="pill-badge gold" style={{ marginBottom: 10 }}>
                <Lock size={12} /> محفوظة ومحمية من التعديل أو الحذف
              </div>
              <div className="tx-list">
                {batchTxs.map((t) => (
                  <div key={t.id} className="tx-item" style={{ padding: '8px 10px' }}>
                    <div className="tx-left">
                      <span className="tx-title" style={{ fontSize: '0.86rem' }}>{t.title}</span>
                      <span className="tx-sub">{t.dateKey} {t.employeeName ? `• ${t.employeeName}` : ''}</span>
                    </div>
                    <span className="tx-amount text-gold">{formatMoney(t.amount, cur, hide)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="tx-list">
            {state.batches.length === 0 ? (
              <div className="empty-state">مفيش تقفيلات مسجلة لسه — لما تقفل اليوم هتظهر هنا محمية</div>
            ) : (
              state.batches.map((b) => (
                <div key={b.id} className="tx-item" style={{ cursor: 'pointer' }} onClick={() => setSelectedBatchId(b.id)}>
                  <div className="tx-left">
                    <div className="tx-title-row">
                      <span className="tx-title">تقفيل #{b.number} — {b.dateKey}</span>
                      <span className="pill-badge gold"><Lock size={11} /> مقفول</span>
                    </div>
                    <div className="tx-sub">
                      <span>{b.txCount} حركة</span>
                      <span>• دخل: {formatMoney(b.totalIncome, cur, hide)}</span>
                      <span>• مصروف: {formatMoney(b.totalExpense, cur, hide)}</span>
                    </div>
                  </div>
                  <div className="tx-right">
                    <span className={`tx-amount ${b.netProfit >= 0 ? 'text-green' : 'text-red'}`}>
                      {formatMoney(b.netProfit, cur, hide)}
                    </span>
                    <span className="mini-btn">عرض التفاصيل</span>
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
