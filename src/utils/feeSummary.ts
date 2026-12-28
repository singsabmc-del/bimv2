import type { StudentFeeRecord, StudentFeePaymentItem, StudentFeeSummaryRow } from '../types';
import { caseRate, DEFAULT_FULL_FEE_USD } from './tuition';

const MONTH_INDEX: Record<string, number> = {
  january: 0,
  february: 1,
  march: 2,
  april: 3,
  may: 4,
  june: 5,
  july: 6,
  august: 7,
  september: 8,
  october: 9,
  november: 10,
  december: 11,
};

const recordMonths = (rec: StudentFeePaymentItem): string[] =>
  rec.months && rec.months.length > 0
    ? rec.months
    : (rec.month || '').split(',').map((m) => m.trim()).filter(Boolean);

const isTargetMonthEntry = (entry: string, monthLower: string, yearStr: string): boolean => {
  const e = entry.trim().toLowerCase();
  if (!e) return false;
  if (e === `${monthLower} ${yearStr}` || e === monthLower) return true;
  const parts = e.split(/\s+/);
  if (parts.length >= 2) {
    const first = parts[0];
    const last = parts[parts.length - 1];
    if (last === yearStr && (first === monthLower || (first.length >= 3 && monthLower.startsWith(first)))) {
      return true;
    }
  }
  const mIdx = MONTH_INDEX[monthLower];
  if (mIdx !== undefined) {
    const shortMon = monthLower.slice(0, 3);
    if (e === shortMon || e === `${shortMon} ${yearStr}`) return true;
    const numStr = String(mIdx + 1);
    const padStr = numStr.padStart(2, '0');
    if (e === numStr || e === padStr || e === `${padStr}/${yearStr}` || e === `${yearStr}-${padStr}`) {
      return true;
    }
  }
  return false;
};

/**
 * Check if a student's payment history already covers a given month string (e.g. "December 2026" or "December").
 */
export function isMonthPaidInHistory(
  history: StudentFeePaymentItem[] | undefined,
  monthWithOptionalYear: string,
  fallbackYear?: number | string
): boolean {
  if (!history || history.length === 0) return false;
  const parts = monthWithOptionalYear.trim().split(/\s+/);
  const monthLower = (parts[0] || '').toLowerCase();
  const yearStr = parts.length >= 2 ? parts[parts.length - 1] : String(fallbackYear || '');
  if (!monthLower) return false;
  return history.some((r) => {
    const st = String(r.status || '').toLowerCase();
    return (
      st !== 'pending' &&
      st !== 'unpaid' &&
      st !== 'cancelled' &&
      recordMonths(r).some((entry) => isTargetMonthEntry(entry, monthLower, yearStr))
    );
  });
}

const isDateInMonth = (dateStr: string | undefined, monthLower: string, yearStr: string): boolean => {
  if (!dateStr) return false;
  const iso = dateStr.trim().match(/^(\d{4})-(\d{2})-/);
  if (iso) {
    const mIdx = MONTH_INDEX[monthLower];
    return iso[1] === yearStr && mIdx !== undefined && parseInt(iso[2], 10) === mIdx + 1;
  }
  const shortMon = dateStr.trim().toLowerCase().match(/^\d{1,2}-([a-z]{3})-(\d{2,4})$/);
  if (shortMon) {
    const yr = shortMon[2].length === 2 ? `20${shortMon[2]}` : shortMon[2];
    return yr === yearStr && monthLower.startsWith(shortMon[1]);
  }
  return false;
};

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export interface StudentMonthStatus {
  status: 'paid' | 'prepaid' | 'unpaid' | 'stopped' | 'free';
  label: string;
  cash: number;
  expectedCash: number;
  paidBy: '$ -' | 'ABA' | 'AC' | 'Cash';
  paymentDate: string;
  monthsCount: number;
  receipt?: StudentFeePaymentItem;
}

/**
 * Single source of truth for a student's fee status in ONE specific month (e.g. "October", 2026).
 * Shared by the main student tuition table, filters, KPI pills, and Official Fee Summary Breakdown.
 */
export function resolveStudentMonthStatus(
  s: StudentFeeRecord,
  month: string,
  year: number | string,
  fullFee: number = DEFAULT_FULL_FEE_USD
): StudentMonthStatus {
  const m = month.trim().toLowerCase();
  const y = String(year).trim();
  const group = (s.feesGroup || '').trim().toLowerCase();
  const expected = caseRate(s.caseType, fullFee);

  // 1. Check payment history for this specific month first (paid/prepaid receipts win even if student later stopped)
  const history = s.feeHistory || [];
  const rec = history.find((r) => {
    const st = String(r.status || '').toLowerCase();
    return (
      st !== 'pending' &&
      st !== 'unpaid' &&
      st !== 'cancelled' &&
      recordMonths(r).some((entry) => isTargetMonthEntry(entry, m, y))
    );
  });

  if (rec) {
    const list = recordMonths(rec);
    const count = rec.monthsCount || list.length || 1;
    const perMonth =
      rec.feePerMonthUSD != null
        ? Math.max(0, rec.feePerMonthUSD - (rec.discountUSD || 0) / count)
        : (rec.amountUSD || 0) / count;
    const idx = list.findIndex((entry) => isTargetMonthEntry(entry, m, y));
    const isPrepaid = rec.status === 'prepaid' || idx > 0;
    const paidBy = (rec.paidBy && rec.paidBy !== '$ -' ? rec.paidBy : 'Cash') as '$ -' | 'ABA' | 'AC' | 'Cash';

    return {
      status: isPrepaid ? 'prepaid' : 'paid',
      label: isPrepaid ? 'Already Paid' : month,
      cash: round2(perMonth),
      expectedCash: expected,
      paidBy,
      paymentDate: rec.date || '',
      monthsCount: count,
      receipt: rec,
    };
  }

  // 2. Stopped students without a payment covering this month
  if (group.includes('stop')) {
    return {
      status: 'stopped',
      label: s.feesGroup || 'Stopped',
      cash: 0,
      expectedCash: expected,
      paidBy: '$ -',
      paymentDate: s.paymentDate || '',
      monthsCount: 0,
    };
  }

  // 3. Free students study without paying
  if (s.caseType === 'Free') {
    return {
      status: 'free',
      label: 'Free',
      cash: 0,
      expectedCash: 0,
      paidBy: '$ -',
      paymentDate: '',
      monthsCount: 0,
    };
  }

  // 4. Legacy single-month fallback (when no feeHistory entry covers this month)
  if (isTargetMonthEntry(group, m, y) && (Number(s.cash) || 0) > 0) {
    return {
      status: 'paid',
      label: month,
      cash: round2(s.cash),
      expectedCash: expected,
      paidBy: s.paidBy || '$ -',
      paymentDate: s.paymentDate || '',
      monthsCount: 1,
    };
  }

  if (history.length === 0 && group === 'paid' && (Number(s.cash) || 0) > 0 && isDateInMonth(s.paymentDate, m, y)) {
    return {
      status: 'paid',
      label: month,
      cash: round2(s.cash),
      expectedCash: expected,
      paidBy: s.paidBy || '$ -',
      paymentDate: s.paymentDate || '',
      monthsCount: 1,
    };
  }

  if (history.length === 0 && group.includes('already')) {
    const prepaidAmount = (Number(s.cash) || 0) > 0 ? s.cash : expected;
    return {
      status: 'prepaid',
      label: s.feesGroup || 'Already Paid',
      cash: round2(prepaidAmount),
      expectedCash: expected,
      paidBy: s.paidBy || '$ -',
      paymentDate: s.paymentDate || '',
      monthsCount: 1,
    };
  }

  // 5. Default: unpaid for this month
  return {
    status: 'unpaid',
    label: `Unpaid (${month})`,
    cash: 0,
    expectedCash: expected,
    paidBy: '$ -',
    paymentDate: '',
    monthsCount: 0,
  };
}

export interface MonthlyFeeSummaryResult {
  rows: StudentFeeSummaryRow[];
  totalCollected: number;
  prepaidCash: number;
  unpaidCash: number;
  stoppedCash: number;
  totalCovered: number;
  expectedActive: number;
  collectionRate: number;
  freeCount: number;
}

/**
 * Fee summary (5 official rows) for ONE month, e.g. "November" + 2026.
 * Built via `resolveStudentMonthStatus` so the summary ALWAYS matches the student table above it.
 */
export function computeMonthlyFeeSummary(
  students: StudentFeeRecord[],
  month: string,
  year: number | string,
  fullFee: number = DEFAULT_FULL_FEE_USD
): MonthlyFeeSummaryResult {
  const blank = () => ({ general: 0, contribute: 0, fiftyPercent: 0, free: 0, cash: 0 });
  const due = blank(), stopped = blank(), prepaid = blank(), unpaid = blank(), paid = blank();
  let freeCount = 0;

  const add = (b: ReturnType<typeof blank>, s: StudentFeeRecord, cash: number) => {
    if (s.caseType === 'Full') b.general++;
    else if (s.caseType === 'Contribute') b.contribute++;
    else if (s.caseType === '50%') b.fiftyPercent++;
    else if (s.caseType === 'Free') b.free++;
    b.cash += cash;
  };

  students.forEach((s) => {
    const ms = resolveStudentMonthStatus(s, month, year, fullFee);
    if (s.caseType === 'Free') {
      if (ms.status === 'free') freeCount++;
      return;
    }

    add(due, s, 0);

    if (ms.status === 'stopped') {
      add(stopped, s, ms.expectedCash);
    } else if (ms.status === 'prepaid') {
      add(prepaid, s, ms.cash);
    } else if (ms.status === 'paid') {
      add(paid, s, ms.cash);
    } else {
      add(unpaid, s, ms.expectedCash);
    }
  });

  const total = (b: ReturnType<typeof blank>) => b.general + b.contribute + b.fiftyPercent + b.free;
  const row = (id: number, caseKhmer: string, b: ReturnType<typeof blank>, cash = b.cash): StudentFeeSummaryRow => ({
    id,
    caseKhmer,
    general: b.general,
    contribute: b.contribute,
    fiftyPercent: b.fiftyPercent,
    free: b.free,
    totalStudents: total(b),
    totalCash: round2(cash),
  });

  const totalCollected = round2(paid.cash);
  const prepaidCash = round2(prepaid.cash);
  const unpaidCash = round2(unpaid.cash);
  const stoppedCash = round2(stopped.cash);
  const totalCovered = round2(paid.cash + prepaid.cash);
  const expectedActive = round2(paid.cash + prepaid.cash + unpaid.cash);
  const collectionRate = expectedActive > 0 ? Math.round((totalCovered / expectedActive) * 100) : 0;

  const rows: StudentFeeSummaryRow[] = [
    row(1, `ចំនួនសិស្សត្រូវបង់ខែ ${month} ${year}`, due, expectedActive),
    row(2, `សិស្សឈប់រៀនក្នុងខែ ${month} ${year}`, stopped),
    row(3, 'សិស្សបានបង់ពីខែមុនរួច', prepaid),
    row(4, `សិស្សមិនទាន់បង់ខែ ${month} ${year}`, unpaid),
    row(5, `សិស្សបានបង់ខែ ${month} ${year}`, paid),
  ];

  return {
    rows,
    totalCollected,
    prepaidCash,
    unpaidCash,
    stoppedCash,
    totalCovered,
    expectedActive,
    collectionRate,
    freeCount,
  };
}
