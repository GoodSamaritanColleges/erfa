# Workflow

## Primary path

1. An authenticated user with `CAN_CREATE_RFA` saves a draft. eRFA assigns a locked, unique number such as `RFA-2026-0001`.
2. Submission validates all institutional form fields and records `PREPARED_BY` electronically.
3. The requester-selected active approvers are saved as the RFA's immutable route: Recommending Approval, Reviewed By, Noted By, then Approved By.
4. Only the employees in the first non-empty stage receive a direct **View RFA** email link and see the RFA under **For My Action**.
5. Each selected employee's action is appended to history. A stage advances only after every selected employee approves; then the next non-empty stage is activated and emailed.
   Within **Approved By**, emails go out in order: Ma'am Tago (AVP for Finance) first; VP Raquel and VP Jenny (academic RFAs) once she approves; the President (at or above the threshold) last, once the VPs approve. Each official sees the RFA under **For My Action** and can approve or return it only when their turn comes; until then the RFA page shows them as "Waiting for AVP approval" or "Waiting for VP approval".
6. After the final selected stage approves, status becomes `APPROVED` and the requester is notified. If every selectable stage is empty, the RFA completes without leaving a pending route.
7. The requester or an administrator can move the RFA to `IMPLEMENTATION`, then `CLOSED` for audit filing.

## Self-approval and invalid routes

The requester is excluded from the selectable employee directory and the backend revalidates every submitted user ID against the active directory. Duplicate selections within one stage and inactive, missing, or self assignments are rejected. Empty stages are audited as skipped without fake approval records or email.

Historical RFAs that already use the Approval Matrix retain their matrix routing, including its existing self-conflict and invalid-route behavior.

## Return and resubmission

Return requires remarks, records the returning stage and employee, pauses approval actions, and emails the requester. The requester may correct request fields and attachments, then resubmit. Completed approvals remain valid: resubmission goes directly to the employee who returned the RFA, who must review the correction before any remaining peers in that stage. Once that employee approves, remaining approvals continue in the usual stage and Approved By order. A later return follows the same rule for the employee who made that return.

Completed stages keep their saved route. Edits may update current and later stage assignments, but cannot remove the returning employee from the correction review. If that employee is inactive or no longer has approval permission, resubmission reports a configuration error. After resubmission, an administrator can use the existing handover action if a stand-in is required. Historical matrix RFAs continue to resume their preserved matrix entry.

Assignment workflows keep `SUBMITTED_AT` as the approval baseline from the original submission; resubmission times are recorded in the append-only audit history. `RESUME_MATRIX_ID` holds the returning employee's user ID until the correction is approved (and continues to hold a matrix ID for historical matrix routes). Existing returned assignment RFAs recover the employee from their return history. No new sheet columns are required.

## Disapproval

Disapproval requires remarks, records the final decision, clears the current assignment, and emails the requester. It does not erase prior approval or audit history.
# Financial RFA lifecycle

For a financial RFA, final approval creates a single budget commitment. Recording an actual expense releases that commitment and writes an actual-expense ledger row. Pending and returned RFAs do not affect budget availability. See [Budget Management](BUDGET_MANAGEMENT.md).
