import { describe, expect, it } from 'vitest';
import { canonicalIsoDate, earliestTargetDate, formatRfaNumber, looksLikePdf, isAssignedSectionComplete, nextAssignedSection, nextAssignedStageAfterAction, selectNextApprover, validateExpenseClassification, validateRfaInput } from '../src/core';
import { LEGACY_APPROVAL_SECTIONS } from '../src/constants';
import type { MatrixRecord, UserRecord } from '../src/types';

const baseUser = (id: string, email: string, overrides: Partial<UserRecord> = {}): UserRecord => ({
  USER_ID: id, FULL_NAME: id, EMAIL: email, DEPARTMENT_ID: 'dep', POSITION: '', CAN_CREATE_RFA: true,
  CAN_APPROVE_RFA: true, CAN_IMPLEMENT_RFA: false, IS_ADMIN: false, ACTIVE: true, CREATED_AT: '', UPDATED_AT: '', ...overrides
});
const matrix = (id: string, userId: string, step: MatrixRecord['APPROVAL_STEP'], sequence: number): MatrixRecord => ({
  MATRIX_ID: id, DEPARTMENT_ID: 'dep', APPROVAL_STEP: step, APPROVER_USER_ID: userId, SEQUENCE: sequence,
  REQUIRED: true, ACTIVE: true, CREATED_AT: '', UPDATED_AT: ''
});

describe('eRFA workflow core', () => {
  it('formats concurrency-managed RFA numbers', () => expect(formatRfaNumber(2026, 7)).toBe('RFA-2026-0007'));

  it('orders approval steps and skips self approval', () => {
    const rows = [matrix('m2', 'reviewer', 'REVIEWED_AND_NOTED', 1), matrix('m1', 'requester', 'RECOMMENDING_APPROVAL', 1), matrix('m3', 'authority', 'APPROVED_BY', 1)];
    const users = [baseUser('requester', 'juan@example.edu'), baseUser('reviewer', 'reviewer@example.edu'), baseUser('authority', 'authority@example.edu')];
    const result = selectNextApprover(rows, users, 'juan@example.edu');
    expect(result.skipped[0].reason).toBe('Self-approval conflict.');
    expect(result.next?.user.USER_ID).toBe('reviewer');
  });

  it('skips inactive and unauthorized approvers', () => {
    const rows = [matrix('m1', 'inactive', 'RECOMMENDING_APPROVAL', 1), matrix('m2', 'valid', 'RECOMMENDING_APPROVAL', 2)];
    const users = [baseUser('inactive', 'a@example.edu', { ACTIVE: false }), baseUser('valid', 'b@example.edu')];
    expect(selectNextApprover(rows, users, 'owner@example.edu').next?.user.USER_ID).toBe('valid');
  });

  it('reports no route when every candidate conflicts', () => {
    const rows = [matrix('m1', 'owner', 'RECOMMENDING_APPROVAL', 1)];
    const result = selectNextApprover(rows, [baseUser('owner', 'owner@example.edu')], 'owner@example.edu');
    expect(result.next).toBeUndefined();
    expect(result.skipped).toHaveLength(1);
  });

  it('validates institutional RFA submission fields', () => {
    expect(() => validateRfaInput({ requestTitle: 'Lab equipment', purpose: 'Replace broken equipment', budgetAllocation: 1000, targetDate: '2026-09-01', justification: 'Required for safe classes' }, true)).not.toThrow();
    expect(() => validateRfaInput({ requestTitle: '', purpose: '', targetDate: '' }, true)).toThrow();
  });

  it('needs only one Purpose and Justification text; a separate justification is optional', () => {
    expect(() => validateRfaInput({ requestTitle: 'Lab equipment', purpose: 'Replace broken equipment because classes need it', budgetAllocation: 1000, targetDate: '2026-09-01' }, true)).not.toThrow();
    expect(() => validateRfaInput({ requestTitle: 'Lab equipment', purpose: 'Too short', budgetAllocation: 1000, targetDate: '2026-09-01' }, true)).toThrow('Purpose and Justification must contain at least 10 characters.');
  });

  it('preserves an ISO target date through a Sheets timestamp round-trip', () => {
    expect(canonicalIsoDate('2026-09-10T00:00:00.000Z')).toBe('2026-09-10');
    expect(validateRfaInput({ requestTitle: 'Lab equipment', purpose: 'Replace broken equipment', budgetAllocation: 1000, targetDate: '2026-09-10T00:00:00.000Z', justification: 'Required for safe classes' }, true).targetDate).toBe('2026-09-10');
    expect(() => validateRfaInput({ requestTitle: 'Lab equipment', purpose: 'Replace broken equipment', budgetAllocation: 1000, targetDate: '', justification: 'Required for safe classes' }, true)).toThrow('Target Date is required.');
  });

  it('skips zero-assignment sections and finishes when none are assigned', () => {
    // Official V3 sections
    expect(nextAssignedSection({ RECOMMENDING_APPROVAL: 1, REVIEWED_AND_NOTED: 1, APPROVED_BY: 1 })).toBe('RECOMMENDING_APPROVAL');
    expect(nextAssignedSection({ RECOMMENDING_APPROVAL: 0, REVIEWED_AND_NOTED: 1, APPROVED_BY: 1 })).toBe('REVIEWED_AND_NOTED');
    expect(nextAssignedSection({ RECOMMENDING_APPROVAL: 0, REVIEWED_AND_NOTED: 0, APPROVED_BY: 0 })).toBeUndefined();
  });

  it('still supports legacy and V2 routing when their section lists are supplied', () => {
    expect(nextAssignedSection({ RECOMMENDING_APPROVAL: 0, REVIEWED_BY: 1, NOTED_BY: 1, APPROVED_BY: 1 }, 0, LEGACY_APPROVAL_SECTIONS)).toBe('REVIEWED_BY');
    expect(nextAssignedSection({ REVIEWED_BY: 1, NOTED_BY: 0, INVOLVED_DEPARTMENT_HEAD: 0, APPROVED_BY: 2 }, 1, ['REVIEWED_BY', 'NOTED_BY', 'INVOLVED_DEPARTMENT_HEAD', 'APPROVED_BY'])).toBe('APPROVED_BY');
  });

  it('validates OPEX/CAPEX classification on the backend', () => {
    expect(validateExpenseClassification('OPEX')).toBe('OPEX');
    expect(validateExpenseClassification('capex')).toBe('CAPEX');
    expect(() => validateExpenseClassification('')).toThrow('OPEX or CAPEX');
    expect(() => validateExpenseClassification('OTHER')).toThrow('OPEX or CAPEX');
  });

  it('requires every selected approver before a section is complete', () => {
    expect(isAssignedSectionComplete(3, 0)).toBe(false);
    expect(isAssignedSectionComplete(3, 1)).toBe(false);
    expect(isAssignedSectionComplete(3, 2)).toBe(false);
    expect(isAssignedSectionComplete(3, 3)).toBe(true);
    expect(isAssignedSectionComplete(0, 0)).toBe(false);
  });

  it('advances a saved multi-stage route only after every current assignee approves', () => {
    const assigned = { RECOMMENDING_APPROVAL: 2, REVIEWED_AND_NOTED: 2, APPROVED_BY: 2 };
    expect(nextAssignedStageAfterAction(assigned, { RECOMMENDING_APPROVAL: 0, REVIEWED_AND_NOTED: 0, APPROVED_BY: 0 }, 0)).toBe('RECOMMENDING_APPROVAL');
    expect(nextAssignedStageAfterAction(assigned, { RECOMMENDING_APPROVAL: 1, REVIEWED_AND_NOTED: 0, APPROVED_BY: 0 }, 0)).toBe('RECOMMENDING_APPROVAL');
    expect(nextAssignedStageAfterAction(assigned, { RECOMMENDING_APPROVAL: 2, REVIEWED_AND_NOTED: 0, APPROVED_BY: 0 }, 0)).toBe('REVIEWED_AND_NOTED');
    expect(nextAssignedStageAfterAction(assigned, { RECOMMENDING_APPROVAL: 2, REVIEWED_AND_NOTED: 1, APPROVED_BY: 0 }, 1)).toBe('REVIEWED_AND_NOTED');
    expect(nextAssignedStageAfterAction(assigned, { RECOMMENDING_APPROVAL: 2, REVIEWED_AND_NOTED: 2, APPROVED_BY: 0 }, 1)).toBe('APPROVED_BY');
    expect(nextAssignedStageAfterAction(assigned, { RECOMMENDING_APPROVAL: 2, REVIEWED_AND_NOTED: 2, APPROVED_BY: 2 }, 2)).toBeUndefined();
  });

  it('requires a Target Date at least 2 weeks after the day of submission', () => {
    const base = { requestTitle: 'Lab equipment', purpose: 'Replace broken equipment', budgetAllocation: 1000, justification: 'Required for safe classes' };
    expect(earliestTargetDate('2026-12-03')).toBe('2026-12-17');
    expect(earliestTargetDate('2026-12-25')).toBe('2027-01-08');
    expect(() => validateRfaInput({ ...base, targetDate: '2026-12-17' }, true, '2026-12-03')).not.toThrow();
    expect(() => validateRfaInput({ ...base, targetDate: '2026-12-16' }, true, '2026-12-03')).toThrow('Target Date must be at least 2 weeks from today: December 17, 2026 or later.');
    expect(() => validateRfaInput({ ...base, targetDate: '' }, true, '2026-12-03')).toThrow('Target Date is required.');
    // Drafts can be saved with any date; the rule applies when submitting.
    expect(() => validateRfaInput({ ...base, targetDate: '2026-12-04' }, false, '2026-12-03')).not.toThrow();
  });

  it('accepts only real PDF content for new attachments', () => {
    const bytes = (text: string) => Array.from(text, (char) => char.charCodeAt(0));
    expect(looksLikePdf(bytes('%PDF-1.7'))).toBe(true);
    expect(looksLikePdf([0xff, 0xd8, 0xff, 0xe0])).toBe(false); // JPEG renamed to .pdf
    expect(looksLikePdf([0x50, 0x4b, 0x03, 0x04])).toBe(false); // DOCX
    expect(looksLikePdf([])).toBe(false);
  });
});
