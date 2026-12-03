import { APPROVAL_SECTIONS, APPROVAL_STEPS } from './constants';
import type { ApprovalSection, MatrixRecord, UserRecord } from './types';

export type ExpenseClassification = 'OPEX' | 'CAPEX';

export function validateExpenseClassification(value: unknown): ExpenseClassification {
  const clean = String(value ?? '').trim().toUpperCase();
  if (clean !== 'OPEX' && clean !== 'CAPEX') throw new Error('Expense Classification must be OPEX or CAPEX.');
  return clean as ExpenseClassification;
}

export function parseExpenseClassificationOptional(value: unknown): ExpenseClassification | '' {
  const clean = String(value ?? '').trim().toUpperCase();
  if (!clean) return '';
  if (clean !== 'OPEX' && clean !== 'CAPEX') throw new Error('Expense Classification must be OPEX or CAPEX.');
  return clean as ExpenseClassification;
}

export function isValidFiscalYear(value: unknown): boolean {
  return /^\d{4}$/.test(String(value ?? '').trim());
}

export function parsePresidentThresholdCents(value: unknown): number {
  const raw = String(value ?? '').trim().replace(/,/g, '');
  if (!raw) return 5_000_000; // ₱50,000 default
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) throw new Error('Presidential threshold must be a valid PHP amount.');
  const [whole, fraction = ''] = raw.split('.');
  const cents = Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents) || cents < 0) throw new Error('Presidential threshold must be non-negative.');
  return cents;
}

export function isJhsOrShsDepartment(department: { DEPARTMENT_CODE?: unknown; DEPARTMENT_NAME?: unknown } | null | undefined): boolean {
  if (!department) return false;
  const code = String(department.DEPARTMENT_CODE ?? '').trim().toUpperCase();
  const name = String(department.DEPARTMENT_NAME ?? '').trim().toUpperCase();
  if (code === 'JHS' || code === 'SHS') return true;
  if (name === 'JHS' || name === 'SHS') return true;
  if (name.includes('JUNIOR HIGH') || name.includes('SENIOR HIGH')) return true;
  return false;
}

export function isOrStageCompleted(assignedCount: number, approvedCount: number): boolean {
  return assignedCount > 0 && approvedCount >= 1;
}

export function formatRfaNumber(year: number, sequence: number): string {
  if (!Number.isInteger(year) || !Number.isInteger(sequence) || sequence < 1) {
    throw new Error('Invalid RFA numbering input.');
  }
  return `RFA-${year}-${String(sequence).padStart(4, '0')}`;
}

export function normalizeEmail(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

/** Keeps HTML-date and persisted ISO timestamps in the canonical date-only form. */
export function canonicalIsoDate(value: unknown): string {
  const raw = String(value ?? '').trim();
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})(?:T.*)?$/);
  return match ? match[1] : raw;
}

/** Parse a PHP amount exactly into integer centavos for financial persistence. */
export function parseCentavos(value: unknown, label = 'Amount', allowZero = false): number {
  const raw = String(value ?? '').trim().replace(/,/g, '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) throw new Error(`${label} must be a valid PHP amount.`);
  const [whole, fraction = ''] = raw.split('.');
  const cents = Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents) || (!allowZero && cents <= 0) || (allowZero && cents < 0)) throw new Error(`${label} must be ${allowZero ? 'non-negative' : 'greater than zero'}.`);
  return cents;
}

export function centavosToPhp(value: unknown): number { return Number(value || 0) / 100; }

export function toBoolean(value: unknown): boolean {
  return value === true || String(value).toUpperCase() === 'TRUE' || value === 1 || value === '1';
}

export function stepRank(step: string): number {
  return APPROVAL_STEPS.indexOf(step as (typeof APPROVAL_STEPS)[number]);
}

export function orderedMatrix(rows: MatrixRecord[]): MatrixRecord[] {
  return rows
    .filter((row) => toBoolean(row.ACTIVE) && toBoolean(row.REQUIRED) && stepRank(row.APPROVAL_STEP) > 0)
    .sort((a, b) => stepRank(a.APPROVAL_STEP) - stepRank(b.APPROVAL_STEP) || Number(a.SEQUENCE) - Number(b.SEQUENCE));
}

export interface RoutingResult {
  next?: { matrix: MatrixRecord; user: UserRecord };
  skipped: Array<{ matrix: MatrixRecord; reason: string; user?: UserRecord }>;
}

export function selectNextApprover(
  matrixRows: MatrixRecord[],
  users: UserRecord[],
  requesterEmail: string,
  startIndex = 0
): RoutingResult {
  const matrix = orderedMatrix(matrixRows);
  const skipped: RoutingResult['skipped'] = [];
  const requester = normalizeEmail(requesterEmail);

  for (let index = Math.max(0, startIndex); index < matrix.length; index += 1) {
    const row = matrix[index];
    const user = users.find((candidate) => candidate.USER_ID === row.APPROVER_USER_ID);
    if (!user) {
      skipped.push({ matrix: row, reason: 'Configured approver does not exist.' });
      continue;
    }
    if (!toBoolean(user.ACTIVE) || !toBoolean(user.CAN_APPROVE_RFA)) {
      skipped.push({ matrix: row, user, reason: 'Configured approver is inactive or lacks approval permission.' });
      continue;
    }
    if (normalizeEmail(user.EMAIL) === requester) {
      skipped.push({ matrix: row, user, reason: 'Self-approval conflict.' });
      continue;
    }
    return { next: { matrix: row, user }, skipped };
  }
  return { skipped };
}

/** A Target Date must be at least this many days after the day the RFA is submitted. */
export const TARGET_DATE_LEAD_DAYS = 14;

/** The earliest Target Date allowed for an RFA submitted on todayIso (yyyy-MM-dd). */
export function earliestTargetDate(todayIso: string, leadDays = TARGET_DATE_LEAD_DAYS): string {
  const day = new Date(`${todayIso}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + leadDays);
  return day.toISOString().slice(0, 10);
}

function longDate(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number);
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${months[month - 1]} ${day}, ${year}`;
}

/** todayIso (Manila date) turns on the 2-week Target Date rule; drafts are saved without it. */
export function validateRfaInput(payload: Record<string, unknown>, forSubmission: boolean, todayIso = ''): Record<string, string | number> {
  const clean = {
    requestTitle: String(payload.requestTitle ?? '').trim(),
    purpose: String(payload.purpose ?? '').trim(),
    budgetAllocation: Number(payload.budgetAllocation ?? 0),
    targetDate: canonicalIsoDate(payload.targetDate),
    justification: String(payload.justification ?? '').trim()
  };
  if (forSubmission) {
    if (clean.requestTitle.length < 3) throw new Error('Project / Activity / Request Title is required.');
    if (clean.purpose.length < 10) throw new Error('Purpose and Justification must contain at least 10 characters.');
    if (!Number.isFinite(clean.budgetAllocation) || clean.budgetAllocation < 0) throw new Error('Budget Allocation must be a valid non-negative amount.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(clean.targetDate)) throw new Error('Target Date is required.');
    if (todayIso) {
      const earliest = earliestTargetDate(todayIso);
      if (clean.targetDate < earliest) throw new Error(`Target Date must be at least 2 weeks from today: ${longDate(earliest)} or later. Please file RFAs ahead of time.`);
    }
  }
  return clean;
}

export function nextAssignedSection(counts: Record<string, number>, startIndex = 0, sections: readonly ApprovalSection[] = APPROVAL_SECTIONS): ApprovalSection | undefined {
  for (let index = Math.max(0, startIndex); index < sections.length; index += 1) {
    const section = sections[index];
    if ((counts[section] ?? 0) > 0) return section;
  }
  return undefined;
}

export function isAssignedSectionComplete(assignedCount: number, approvedCount: number): boolean {
  return assignedCount > 0 && approvedCount === assignedCount;
}

/** Returns the current incomplete stage, the next stage, or undefined only after all assigned stages finish. */
export function nextAssignedStageAfterAction(
  assignedCounts: Record<string, number>,
  approvedCounts: Record<string, number>,
  currentIndex: number,
  sections: readonly ApprovalSection[] = APPROVAL_SECTIONS
): ApprovalSection | undefined {
  const current = sections[currentIndex];
  if (current && !isAssignedSectionComplete(assignedCounts[current] ?? 0, approvedCounts[current] ?? 0)) return current;
  return nextAssignedSection(assignedCounts, currentIndex + 1, sections);
}

/** A real PDF starts with "%PDF" (bytes 37 80 68 70); this stops a renamed picture or Word file. */
export function looksLikePdf(bytes: ArrayLike<number>): boolean {
  return bytes.length >= 4 && bytes[0] === 37 && bytes[1] === 80 && bytes[2] === 68 && bytes[3] === 70;
}
