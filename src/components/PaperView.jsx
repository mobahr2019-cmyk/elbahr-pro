import React, { useState } from 'react';
import { Printer, Share2, Copy, X, Check, ReceiptText } from 'lucide-react';
import { dayCloseReportText, formatMoney, receiptText } from '../data/accountingEngine';

// One paper, printed or shared. The print stylesheet hides everything except
// #paper-print, so what comes out of the printer is the receipt and nothing else.
function PaperShell({ title, text, children, onClose, extraActions }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard can be refused; the print path still works */
    }
  };

  const share = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ text });
        return;
      } catch {
        /* the shop cancelled the share sheet */
      }
    }
    copy();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ReceiptText size={18} color="var(--primary)" /> {title}
          </h3>
          <button className="icon-square-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div id="paper-print" className="paper-sheet">
          {children}
        </div>

        <div className="paper-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
          <button type="button" className="btn btn-primary" onClick={() => window.print()}>
            <Printer size={15} /> طباعة
          </button>
          <button type="button" className="btn btn-secondary" onClick={share}>
            <Share2 size={15} /> مشاركة
          </button>
          <button type="button" className="btn btn-secondary" onClick={copy}>
            {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'اتنسخ' : 'نسخ النص'}
          </button>
          {extraActions}
        </div>
        <textarea className="paper-text" readOnly value={text} rows={6} />
      </div>
    </div>
  );
}

export function ReceiptSheet({ state, tx, onClose, onIssue }) {
  const cur = state.settings?.currency || 'ج.م';
  const hide = Boolean(state.settings?.hideAmounts);
  const text = receiptText(state, tx);
  const shop = (tx.receiptShopName || state.settings?.shopName || '').trim();
  const items = Array.isArray(tx.items) ? tx.items : [];
  const repair = tx.repairId ? (state.repairs || []).find((r) => r.id === tx.repairId) : null;

  return (
    <PaperShell
      title={tx.receiptNumber ? `إيصال رقم ${tx.receiptNumber}` : 'إيصال جديد'}
      text={text}
      onClose={onClose}
      extraActions={
        !tx.receiptNumber && onIssue ? (
          <button type="button" className="btn btn-success" onClick={() => onIssue(tx)}>
            <Check size={15} /> إصدار رقم إيصال
          </button>
        ) : null
      }
    >
      {shop ? <div className="paper-shop">{shop}</div> : null}
      <div className="paper-line">
        <span>إيصال رقم</span>
        <strong>{tx.receiptNumber || 'لسه ما اتصدرش'}</strong>
      </div>
      <div className="paper-line">
        <span>التاريخ</span>
        <span>{tx.dateKey}</span>
      </div>
      {tx.partyName ? (
        <div className="paper-line">
          <span>العميل</span>
          <span>{tx.partyName}</span>
        </div>
      ) : null}
      {repair ? (
        <>
          <div className="paper-line">
            <span>تذكرة صيانة</span>
            <span>#{repair.ticketNumber} — {repair.device}</span>
          </div>
          {repair.fault ? (
            <div className="paper-line">
              <span>العيب</span>
              <span>{repair.fault}</span>
            </div>
          ) : null}
        </>
      ) : null}

      {items.length ? (
        <table className="paper-table">
          <thead>
            <tr>
              <th>الصنف</th>
              <th>كمية</th>
              <th>الإجمالي</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => (
              <tr key={`${item.productId || item.name}_${index}`}>
                <td>{item.name}</td>
                <td>{item.qty}</td>
                <td>{formatMoney(Number(item.lineTotal) || (Number(item.unitPrice) || 0) * (Number(item.qty) || 0), cur, hide)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="paper-line">
          <span>البيان</span>
          <span>{tx.title}</span>
        </div>
      )}

      <div className="paper-total">
        <span>الإجمالي</span>
        <strong>{formatMoney(tx.amount, cur, hide)}</strong>
      </div>
      <div className="paper-line">
        <span>طريقة الدفع</span>
        <span>{tx.paymentMethod === 'credit' ? 'على الحساب (آجل)' : state.vaults.find((v) => v.id === tx.vaultId)?.name || 'نقدي'}</span>
      </div>
      <div className="paper-foot">شكراً لتعاملكم معنا</div>
    </PaperShell>
  );
}

export function DayCloseSheet({ state, batch, onClose }) {
  const cur = state.settings?.currency || 'ج.م';
  const hide = Boolean(state.settings?.hideAmounts);
  const text = dayCloseReportText(state, batch);
  const shop = (state.settings?.shopName || '').trim();
  const txs = (state.transactions || []).filter((t) => t.batchId === batch.id);
  const partsOfDay = txs
    .filter((t) => t.type === 'maintenance')
    .reduce((sum, t) => sum + (Number(t.partsCost) || 0), 0);

  return (
    <PaperShell title={`تقرير تقفيل اليوم #${batch.number}`} text={text} onClose={onClose}>
      {shop ? <div className="paper-shop">{shop}</div> : null}
      <div className="paper-line">
        <span>دفعة رقم</span>
        <strong>{batch.number}</strong>
      </div>
      <div className="paper-line">
        <span>التاريخ</span>
        <span>{batch.dateKey}</span>
      </div>
      <div className="paper-line">
        <span>عدد الحركات</span>
        <span>{batch.txCount}</span>
      </div>
      <div className="paper-line">
        <span>الداخل</span>
        <span className="text-green">{formatMoney(batch.totalIncome, cur, hide)}</span>
      </div>
      <div className="paper-line">
        <span>الخارج</span>
        <span className="text-red">{formatMoney(batch.totalExpense, cur, hide)}</span>
      </div>
      <div className="paper-total">
        <span>الصافي</span>
        <strong>{formatMoney(batch.netProfit, cur, hide)}</strong>
      </div>
      {partsOfDay > 0 ? (
        <div className="paper-line">
          <span>تكلفة قطع الغيار</span>
          <span>{formatMoney(partsOfDay, cur, hide)}</span>
        </div>
      ) : null}
      <div className="paper-line">
        <span>الكاش في الخزنة</span>
        <span>{formatMoney(batch.cashSnapshot, cur, hide)}</span>
      </div>
      <div className="paper-line">
        <span>البنوك والمحافظ</span>
        <span>{formatMoney(batch.banksSnapshot, cur, hide)}</span>
      </div>
      {batch.note ? (
        <div className="paper-line">
          <span>ملاحظة</span>
          <span>{batch.note}</span>
        </div>
      ) : null}
      {txs.length ? (
        <table className="paper-table">
          <thead>
            <tr>
              <th>الحركة</th>
              <th>المبلغ</th>
            </tr>
          </thead>
          <tbody>
            {txs.map((tx) => (
              <tr key={tx.id}>
                <td>{tx.title}</td>
                <td>{formatMoney(tx.amount, cur, hide)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </PaperShell>
  );
}
