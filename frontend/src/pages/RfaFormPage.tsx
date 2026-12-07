import { AlertTriangle, ArrowLeft, Check, Eye, FileText, LoaderCircle, Paperclip, Save, Send, Trash2, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, fileToBase64, peek, remember } from '../api';
import { useAuth } from '../auth';
import { Dialog, ErrorNotice, Spinner } from '../components';
import { AttachmentViewer, viewKind } from './AttachmentViewer';
import { currentSchoolYear, date, dateInputValue, displayName, earliestTargetDate, isFiscalYear, money, schoolYearLabel } from '../format';
import type { ApprovalAssignments, ApprovalSection, Attachment, Department, EligibleApprover, EmployeeDirectory, Rfa, RfaDetail } from '../types';

const MAX_FILE_BYTES = 10 * 1000 * 1000;
// Up to this many bytes of files go along with the save itself (Google accepts large requests).
const ONE_GO_MAX_BYTES = 20 * 1000 * 1000;

interface FormState {
  requestTitle: string;
  purpose: string;
  budgetAllocation: string;
  targetDate: string;
  justification: string;
  fiscalYear: string;
  requestedAmount: string;
  expenseClassification: string;
  purchaseRequest: boolean;
  involvedDepartmentIds: string[];
  recommendingAlternateUserId: string;
  includePrincipal: boolean;
  includeProcurement: boolean;
}
const blank: FormState = {
  requestTitle: '', purpose: '', budgetAllocation: '', targetDate: '', justification: '',
  fiscalYear: String(currentSchoolYear()), requestedAmount: '', expenseClassification: '',
  purchaseRequest: false, involvedDepartmentIds: [], recommendingAlternateUserId: '',
  includePrincipal: false, includeProcurement: false
};
const legacySections: Array<{ key: ApprovalSection; label: string }> = [
  { key: 'RECOMMENDING_APPROVAL', label: 'Recommending Approval' },
  { key: 'REVIEWED_BY', label: 'Reviewed By' },
  { key: 'NOTED_BY', label: 'Noted By' },
  { key: 'APPROVED_BY', label: 'Approved By' }
];
const emptyLegacyAssignments = (): ApprovalAssignments => ({ RECOMMENDING_APPROVAL: [], REVIEWED_AND_NOTED: [], REVIEWED_BY: [], NOTED_BY: [], INVOLVED_DEPARTMENT_HEAD: [], APPROVED_BY: [] } as unknown as ApprovalAssignments);
const assignmentWorkflowMarker = 'RFA_ASSIGNMENTS_V1';
const fixedV2Marker = 'RFA_FIXED_V2';

type FixedRoutePreview = {
  assignments?: Record<string, EligibleApprover[]>;
  heads?: Array<{ departmentId: string; departmentName: string; headName: string; headCount?: number; heads?: Array<{ userId: string; fullName: string }> }>;
  departments?: Department[];
  requestingHeadCount?: number;
  mustPickRecommender?: boolean;
  isAcademic?: boolean;
  isJhsOrShs?: boolean;
  principalName?: string;
  presidentThresholdPhp?: number;
  alternateCandidates?: EligibleApprover[];
};

export function RfaFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [form, setForm] = useState<FormState>(blank);
  const [existing, setExisting] = useState<Rfa | null>(null);
  const [rejectedTargetDate, setRejectedTargetDate] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [saved, setSaved] = useState<Attachment[]>([]);
  const [confirmRemove, setConfirmRemove] = useState<Attachment | null>(null);
  const [removing, setRemoving] = useState('');
  const [viewing, setViewing] = useState<Attachment | null>(null);
  const [employees, setEmployees] = useState<EmployeeDirectory>([]);
  const [assignments, setAssignments] = useState<ApprovalAssignments>(emptyLegacyAssignments);
  const [notedByNa, setNotedByNa] = useState(false);
  const [usesLegacyWorkflow, setUsesLegacyWorkflow] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState('');
  const [fileNote, setFileNote] = useState('');
  const [loading, setLoading] = useState(Boolean(id));
  // Shown at once from the last visit (or the warm-up), then refreshed below.
  const [departments, setDepartments] = useState<Department[]>(() => peek<Department[]>('rfa.departments') ?? []);
  const [deptSearch, setDeptSearch] = useState('');
  const [fixedRoute, setFixedRoute] = useState<FixedRoutePreview | null>(() => peek<FixedRoutePreview>('rfa.fixedRoute') ?? null);

  useEffect(() => {
    if (!id) return;
    void api<RfaDetail>('rfa.detail', { rfaId: id }).then(({ rfa, permissions, approvals, attachments, notedByNotApplicable, financial }) => {
      if (!permissions.canEdit) throw new Error('This RFA is not editable.');
      setExisting(rfa);
      setSaved(attachments || []);
      const requested = rfa.REQUESTED_AMOUNT ? String(rfa.REQUESTED_AMOUNT / 100) : (rfa.BUDGET_ALLOCATION ? String(rfa.BUDGET_ALLOCATION) : '');
      const involvedIds = (rfa.INVOLVED_DEPARTMENT_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
      if (!involvedIds.length && rfa.INVOLVED_DEPARTMENT_ID) involvedIds.push(rfa.INVOLVED_DEPARTMENT_ID);
      setForm({
        requestTitle: rfa.REQUEST_TITLE, purpose: [rfa.PURPOSE, rfa.JUSTIFICATION].map((part) => String(part || '').trim()).filter(Boolean).join('\n\n'), budgetAllocation: String(rfa.BUDGET_ALLOCATION || ''),
        targetDate: dateInputValue(rfa.TARGET_DATE), justification: '',
        fiscalYear: rfa.FISCAL_YEAR || String(currentSchoolYear()), requestedAmount: requested,
        expenseClassification: rfa.EXPENSE_CLASSIFICATION || '',
        purchaseRequest: Boolean(rfa.PURCHASE_REQUEST ?? financial?.purchaseRequest),
        involvedDepartmentIds: involvedIds,
        recommendingAlternateUserId: rfa.RECOMMENDING_ALTERNATE_USER_ID || '',
        includePrincipal: Boolean(rfa.INCLUDE_PRINCIPAL ?? financial?.includePrincipal),
        includeProcurement: Boolean(rfa.INCLUDE_PROCUREMENT ?? financial?.includeProcurement)
      });
      const usesLegacy = rfa.CURRENT_MATRIX_ID === assignmentWorkflowMarker;
      setUsesLegacyWorkflow(usesLegacy);
      setAssignments(usesLegacy
        ? legacySections.reduce((current, section) => ({ ...current, [section.key]: approvals.filter((row) => row.STEP === section.key && !row.ACTION).map((row) => row.APPROVER_USER_ID) }), emptyLegacyAssignments())
        : emptyLegacyAssignments());
      setNotedByNa(Boolean(notedByNotApplicable));
    }).catch((e: Error) => setError(e.message)).finally(() => setLoading(false));
  }, [id]);

  useEffect(() => {
    if (usesLegacyWorkflow) {
      let cancelled = false;
      void api<{ employees: EmployeeDirectory }>('rfa.eligibleApprovers').then(({ employees: available }) => {
        if (!cancelled) setEmployees(available ?? []);
      }).catch((e: Error) => { if (!cancelled) setError(e.message); });
      return () => { cancelled = true; };
    }
    let cancelled = false;
    void api<Department[]>('rfa.departments').then((available) => { if (!cancelled) setDepartments(Array.isArray(available) ? available : []); }).catch(() => { if (!cancelled) setDepartments((shown) => shown); });
    void api<FixedRoutePreview>('rfa.fixedRoute').then((preview) => { if (!cancelled) setFixedRoute(preview); }).catch(() => { if (!cancelled) setFixedRoute((shown) => shown); });
    return () => { cancelled = true; };
  }, [usesLegacyWorkflow]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((current) => ({ ...current, [key]: value }));

  async function persist(submit: boolean) {
    setSaving(true);
    setError('');
    try {
      const isV2Edit = existing?.CURRENT_MATRIX_ID === fixedV2Marker;
      if (submit) {
        const earliest = earliestTargetDate();
        if (!form.targetDate) throw new Error('Target Date is required.');
        if (form.targetDate < earliest) throw new Error(`Target Date must be at least 2 weeks from today: ${date(earliest)} or later. Please file RFAs ahead of time.`);
      }
      if (!usesLegacyWorkflow && !isV2Edit) {
        if (!form.expenseClassification) throw new Error('Expense Classification is required: tick OPEX or CAPEX.');
        if (!['OPEX', 'CAPEX'].includes(form.expenseClassification)) throw new Error('Expense Classification must be OPEX or CAPEX.');
        if (!isFiscalYear(form.fiscalYear)) throw new Error('The school year could not be determined. Please reload and try again.');
        if (!form.requestedAmount || Number(form.requestedAmount) <= 0) throw new Error('Requested Amount is required.');
        if (submit && fixedRoute?.mustPickRecommender && !form.recommendingAlternateUserId) throw new Error('Choose a department head to recommend this RFA (Approval options).');
        if (form.includePrincipal && fixedRoute && !fixedRoute.isJhsOrShs) throw new Error('The JHS/SHS Principal is only available for Junior High School or Senior High School departments.');
      }
      if (isV2Edit && !form.expenseClassification) {
        // V2 already has classification; keep it
      }
      const requestedNumber = Number(form.requestedAmount || 0);
      const payload = usesLegacyWorkflow
        ? { ...form, budgetAllocation: Number(form.budgetAllocation || 0), approvalAssignments: assignments, notedByNotApplicable: notedByNa, involvedDepartmentIds: form.involvedDepartmentIds, involvedDepartmentId: form.involvedDepartmentIds[0] || '', hasInvolvedDepartment: form.involvedDepartmentIds.length > 0 }
        : {
            requestTitle: form.requestTitle, purpose: form.purpose, budgetAllocation: requestedNumber,
            targetDate: form.targetDate, justification: form.justification,
            fiscalYear: form.fiscalYear, requestedAmount: form.requestedAmount,
            expenseClassification: form.expenseClassification || existing?.EXPENSE_CLASSIFICATION || 'OPEX',
            purchaseRequest: form.purchaseRequest,
            involvedDepartmentIds: form.involvedDepartmentIds,
            involvedDepartmentId: form.involvedDepartmentIds[0] || '',
            hasInvolvedDepartment: form.involvedDepartmentIds.length > 0,
            recommendingAlternateUserId: form.recommendingAlternateUserId,
            includePrincipal: form.includePrincipal,
            includeProcurement: form.includeProcurement,
            notedByNotApplicable: notedByNa
          };
      // Usual case: save, attach the PDFs and submit in ONE request (each request to Google costs
      // over a second), and get the RFA's page back with it so it opens at once.
      const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
      if (totalBytes <= ONE_GO_MAX_BYTES) {
        setProgress(files.length ? `Uploading ${files.length === 1 ? 'the file' : `${files.length} files`} and ${submit ? 'submitting' : 'saving'}…` : submit ? 'Submitting…' : 'Saving…');
        const encoded = await Promise.all(files.map(async (file) => ({ fileName: file.name, mimeType: 'application/pdf', base64: await fileToBase64(file) })));
        const saved = await api<{ rfa: Rfa; detail: unknown }>('rfa.save', { ...(existing ? { rfaId: existing.RFA_ID } : {}), ...payload, files: encoded, submit });
        if (saved.detail) remember('rfa.detail', { rfaId: saved.rfa.RFA_ID }, saved.detail);
        navigate(`/rfa/${saved.rfa.RFA_ID}`, { replace: true });
        return;
      }
      // Very large sets of files: save first, then upload them separately.
      const rfa = existing ? await api<Rfa>('rfa.update', { rfaId: existing.RFA_ID, ...payload }) : await api<Rfa>('rfa.create', payload);
      // Upload up to three files at a time (each is its own request), showing progress.
      if (files.length) {
        let done = 0;
        setProgress(`Uploading ${files.length === 1 ? 'the file' : `files (0 of ${files.length})`}…`);
        const queue = [...files];
        const worker = async () => {
          for (let file = queue.shift(); file; file = queue.shift()) {
            await api('attachment.upload', { rfaId: rfa.RFA_ID, fileName: file.name, mimeType: 'application/pdf', base64: await fileToBase64(file) });
            done += 1;
            if (files.length > 1) setProgress(`Uploading files (${done} of ${files.length})…`);
          }
        };
        await Promise.all(Array.from({ length: Math.min(3, files.length) }, worker));
      }
      if (submit) setProgress('Submitting…');
      if (submit) await api(existing?.STATUS === 'RETURNED' ? 'rfa.resubmit' : 'rfa.submit', { rfaId: rfa.RFA_ID });
      navigate(`/rfa/${rfa.RFA_ID}`, { replace: true });
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'The RFA could not be saved.'); }
    finally { setSaving(false); setProgress(''); }
  }

  /** Keep only PDFs of 10 MB or less, and say at once why any other file was left out. */
  async function removeSaved(attachment: Attachment) {
    setConfirmRemove(null);
    setRemoving(attachment.ATTACHMENT_ID);
    setError('');
    try {
      await api('attachment.remove', { attachmentId: attachment.ATTACHMENT_ID, rfaId: existing?.RFA_ID ?? '' });
      setSaved((list) => list.filter((item) => item.ATTACHMENT_ID !== attachment.ATTACHMENT_ID));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The file could not be removed.');
    } finally { setRemoving(''); }
  }

  function unpick(file: File) { setFiles((list) => list.filter((item) => item !== file)); }

  function pickFiles(list: FileList | null) {
    const picked = Array.from(list ?? []);
    const ok = picked.filter((file) => (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) && file.size > 0 && file.size <= MAX_FILE_BYTES);
    const notPdf = picked.filter((file) => !(file.type === 'application/pdf' || /\.pdf$/i.test(file.name)));
    const tooBig = picked.filter((file) => !notPdf.includes(file) && (file.size > MAX_FILE_BYTES || file.size === 0));
    // Add to what was already chosen (choosing again no longer drops earlier picks).
    setFiles((list) => [...list, ...ok.filter((file) => !list.some((item) => item.name === file.name && item.size === file.size))]);
    setFileNote([
      notPdf.length ? `Only PDF files can be attached, so ${notPdf.map((file) => file.name).join(', ')} ${notPdf.length === 1 ? 'was' : 'were'} left out. Save pictures or Word files as PDF first.` : '',
      tooBig.length ? `${tooBig.map((file) => file.name).join(', ')} ${tooBig.length === 1 ? 'is' : 'are'} empty or over 10 MB.` : ''
    ].filter(Boolean).join(' '));
  }

  const onSubmit = (event: FormEvent) => { event.preventDefault(); void persist(true); };

  if (loading) return <Spinner label="Loading RFA" />;

  const requestingDeptId = (user as unknown as { DEPARTMENT_ID?: string } | undefined)?.DEPARTMENT_ID;
  const dedupedDepartments = (() => {
    const seen = new Map<string, Department>();
    for (const d of departments) {
      const key = d.DEPARTMENT_NAME.trim().toLowerCase();
      if (!seen.has(key)) seen.set(key, d);
    }
    return Array.from(seen.values()).sort((a, b) => a.DEPARTMENT_NAME.localeCompare(b.DEPARTMENT_NAME));
  })();
  const involvedChoices = dedupedDepartments.filter((d) => d.DEPARTMENT_ID !== requestingDeptId);
  const filteredInvolved = deptSearch
    ? involvedChoices.filter((d) => d.DEPARTMENT_NAME.toLowerCase().includes(deptSearch.toLowerCase()))
    : involvedChoices;
  const headForDept = (deptId: string) => (fixedRoute?.heads ?? []).find((h) => h.departmentId === deptId)?.headName || '';
  const headsForDept = (deptId: string) => (fixedRoute?.heads ?? []).find((h) => h.departmentId === deptId)?.heads ?? [];
  const selectedInvolvedHeads = form.involvedDepartmentIds.flatMap((id) => headsForDept(id).map((h) => ({ deptId: id, name: h.fullName })));
  const reviewedPreviewNames = (() => {
    const base = (fixedRoute?.assignments?.REVIEWED_AND_NOTED ?? []).map((p) => p.FULL_NAME);
    // A final approver who heads an involved department signs only in Approved By.
    const finalNames = new Set((fixedRoute?.assignments?.APPROVED_BY ?? []).map((p) => p.FULL_NAME));
    const extra = selectedInvolvedHeads.map((h) => h.name).filter((name) => !finalNames.has(name));
    const principal = form.includePrincipal && fixedRoute?.isJhsOrShs ? [fixedRoute.principalName || 'JHS/SHS Principal'] : [];
    return Array.from(new Set([...base, ...extra, ...principal]));
  })();
  const amount = Number(form.requestedAmount || 0);
  const threshold = fixedRoute?.presidentThresholdPhp ?? 50000;
  const needsPresident = amount >= threshold && amount > 0;
  const isAcademic = Boolean(fixedRoute?.isAcademic);
  const isJhsOrShs = Boolean(fixedRoute?.isJhsOrShs);
  const headCount = fixedRoute?.requestingHeadCount ?? 0;

  return <>
    <Link className="back-link" to={existing ? `/rfa/${existing.RFA_ID}` : '/rfas'}><ArrowLeft size={16} /> Back</Link>
    <header className="page-header">
      <div>
        <span className="eyebrow orange">{existing?.RFA_NUMBER || (existing ? 'DRAFT · NUMBER GIVEN WHEN SUBMITTED' : 'NEW REQUEST · NUMBER GIVEN WHEN SUBMITTED')}</span>
        <h1>{existing?.STATUS === 'RETURNED' ? 'Revise and resubmit RFA' : existing ? 'Edit RFA draft' : 'Request for Approval'}</h1>
        <p>This digital form preserves the fields and approval terminology of the institutional RFA.</p>
      </div>
    </header>
    <ErrorNotice message={error} />
    {progress && <div className="notice saving" role="status"><LoaderCircle size={18} className="spin" />{progress}</div>}
    <form className="rfa-form" onSubmit={onSubmit}>
      <section className="form-card">
        <div className="section-title">
          <span>01</span>
          <div><h2>Request information</h2><p>Requester information is taken from your registered Google account.</p></div>
        </div>
        <div className="form-grid identity">
          <ReadOnly label="Date Filed" value={existing?.DATE_FILED ?? new Date().toISOString().slice(0,10)} />
          <ReadOnly label="Requesting Department" value={user?.DEPARTMENT_NAME ?? ''} />
          <ReadOnly label="Requested By" value={user?.FULL_NAME ?? ''} />
          <ReadOnly label="Position" value={user?.POSITION ?? 'Not configured'} />
        </div>
        <label className="field full">
          <span>Project / Activity / Request Title <b>*</b></span>
          <input required minLength={3} maxLength={200} value={form.requestTitle} onChange={(e) => set('requestTitle', e.target.value)} placeholder="Enter a concise, recognizable title" />
        </label>
      </section>

      <section className="form-card">
        <div className="section-title"><span>02</span><div><h2>Expense information</h2><p>Classify the requested expense. No department budget balance is required to submit.</p></div></div>
        <div className="form-grid">
          <div className="readonly school-year-field"><span>School Year</span><b>{schoolYearLabel(form.fiscalYear)}</b><small>Set automatically from the filing date (June to May).</small></div>
          <label className="field"><span>Requested Amount (PHP) <b>*</b></span><input required min="0.01" step="0.01" type="number" value={form.requestedAmount} onChange={(e) => set('requestedAmount', e.target.value)} placeholder="0.00" /></label>
          <fieldset className="tick-group">
            <legend>Expense Classification <b>*</b></legend>
            {[
              { value: 'OPEX', title: 'OPEX', text: 'Operating Expenditure: supplies, services, events, repairs' },
              { value: 'CAPEX', title: 'CAPEX', text: 'Capital Expenditure: equipment, furniture, construction' }
            ].map((option) => <label key={option.value} className={`tick-option${form.expenseClassification === option.value ? ' checked' : ''}`}>
              <input type="radio" name="expenseClassification" value={option.value} required checked={form.expenseClassification === option.value} onChange={() => set('expenseClassification', option.value)} />
              <span className="tick-box" aria-hidden><Check size={14} /></span>
              <span className="tick-text"><b>{option.title}</b><small>{option.text}</small></span>
            </label>)}
          </fieldset>
        </div>
        <p className="muted">Amounts are monitored by department as Total OPEX + Total CAPEX. Presidential approval is {needsPresident ? 'required' : 'not required'} at {money(threshold)} threshold (amount: {money(amount || 0)}).</p>
        {isAcademic && <p className="muted">Academic department: VP for Academic Affairs is automatically included in Approved By.</p>}
      </section>

      <section className="form-card">
        <div className="section-title">
          <span>03</span>
          <div><h2>Purpose and justification</h2><p>Explain what is requested, why it is needed, and when it is targeted.</p></div>
        </div>
        <label className="field full">
          <span>Purpose and Justification <b>*</b></span>
          <textarea required minLength={10} rows={7} value={form.purpose} onChange={(e) => set('purpose', e.target.value)} placeholder="Describe what is requested, why it is needed, and the expected outcome" />
        </label>
        <div className="form-grid">
          {usesLegacyWorkflow && <label className="field">
            <span>Budget Allocation (PHP) <b>*</b></span>
            <input required min="0" step="0.01" type="number" value={form.budgetAllocation} onChange={(e) => set('budgetAllocation', e.target.value)} placeholder="0.00" />
          </label>}
          <label className="field">
            <span>Target Date <b>*</b></span>
            <input required type="date" min={earliestTargetDate()} value={form.targetDate}
              onChange={(e) => {
                // A full date earlier than allowed (picked or pasted) is not accepted. Partly typed
                // years are left alone until the field is left, so typing still works.
                const value = e.target.value;
                if (value && Number(value.slice(0, 4)) >= new Date().getFullYear() && value < earliestTargetDate()) { setRejectedTargetDate(value); set('targetDate', ''); return; }
                setRejectedTargetDate(''); set('targetDate', value);
              }}
              onBlur={(e) => { const value = e.target.value; if (value && value < earliestTargetDate()) { setRejectedTargetDate(value); set('targetDate', ''); } }} />
            {rejectedTargetDate || (form.targetDate && form.targetDate < earliestTargetDate())
              ? <div className="target-date-rule too-soon" role="alert"><AlertTriangle size={16} aria-hidden /><span><b>{rejectedTargetDate ? `${date(rejectedTargetDate)} is too soon and was not accepted.` : 'Too soon.'}</b> Choose {date(earliestTargetDate())} or later. RFAs must be filed at least 2 weeks before the Target Date.</span></div>
              : <div className="target-date-rule"><AlertTriangle size={16} aria-hidden /><span><b>File at least 2 weeks ahead.</b> Target Date must be {date(earliestTargetDate())} or later.</span></div>}
          </label>
        </div>
      </section>

      <section className="form-card">
        <div className="section-title">
          <span>04</span>
          <div><h2>Approval options</h2><p>Select applicable optional approvers and involved departments. Mandatory approvers cannot be removed.</p></div>
        </div>
        {!usesLegacyWorkflow ? <>
          {fixedRoute?.mustPickRecommender ? <label className="field">
            <span>Recommending Approver <b>*</b></span>
            <select value={form.recommendingAlternateUserId} onChange={(e) => set('recommendingAlternateUserId', e.target.value)}>
              <option value="">Choose a department head…</option>
              {(fixedRoute.alternateCandidates ?? []).map((head) => <option key={head.USER_ID} value={head.USER_ID}>{displayName(head.FULL_NAME)}{head.DEPARTMENT ? ` — ${head.DEPARTMENT}` : ''}</option>)}
            </select>
            <small>You head your department, so another department head recommends your RFA.</small>
          </label>
          : <p className="muted">Your department head{headCount >= 2 ? `s (${headCount})` : ''} will be your Recommending Approver{headCount === 0 ? ' — pending configuration' : ''}.</p>}
          {isJhsOrShs && <label className="toggle-field"><input type="checkbox" checked={form.includePrincipal} onChange={(e) => set('includePrincipal', e.target.checked)} /> Include JHS/SHS Principal{fixedRoute?.principalName ? ` (${displayName(fixedRoute.principalName)})` : ''} in Reviewed and Noted By</label>}
          <div className="involved-picker">
            <div className="involved-header">
              <b>Involved Department(s)</b>
              <span>{form.involvedDepartmentIds.length} selected — their heads join Reviewed and Noted By</span>
            </div>
            <input className="dept-search" placeholder="Search departments…" value={deptSearch} onChange={(e) => setDeptSearch(e.target.value)} />
            <div className="dept-grid">
              {filteredInvolved.map((d) => {
                const checked = form.involvedDepartmentIds.includes(d.DEPARTMENT_ID);
                const head = headForDept(d.DEPARTMENT_ID);
                return <label key={d.DEPARTMENT_ID} className={checked ? 'dept-option selected' : 'dept-option'}>
                  <input type="checkbox" checked={checked} onChange={(e) => { set('involvedDepartmentIds', e.target.checked ? [...form.involvedDepartmentIds, d.DEPARTMENT_ID] : form.involvedDepartmentIds.filter((x) => x !== d.DEPARTMENT_ID)); }} />
                  <span className="dept-text"><b>{displayName(d.DEPARTMENT_NAME)}</b>{head ? <small>{displayName(head)}</small> : null}</span>
                </label>;
              })}
              {filteredInvolved.length === 0 && <p className="muted">No departments match your search.</p>}
            </div>
          </div>
        </> : <p className="muted">This historical RFA does not use optional approver selections.</p>}
      </section>

      <section className="form-card">
        <div className="section-title">
          <span>05</span>
          <div><h2>Attachments (PDF)</h2><p>Quotations, letters and pictures, saved as PDF. Files are stored privately in the school's Google Drive.</p></div>
        </div>
        <label className="upload-zone">
          <Paperclip />
          <b>Choose supporting files</b>
          <span>PDF only - up to 10 MB each</span>
          <input type="file" multiple accept=".pdf,application/pdf" onChange={(e) => { pickFiles(e.target.files); e.target.value = ''; }} />
        </label>
        {fileNote && <p className="field-note warn" role="alert">{fileNote}</p>}
        {saved.length > 0 && <>
          <p className="file-list-label">Already attached</p>
          <ul className="file-list">{saved.map((attachment) => <li key={attachment.ATTACHMENT_ID}>
            <FileText size={16} />
            <span>{attachment.FILE_NAME}{attachment.SIZE_BYTES ? <small>{(Number(attachment.SIZE_BYTES) / 1024 / 1024).toFixed(2)} MB</small> : null}</span>
            {viewKind(attachment) !== 'other' && <button type="button" className="file-action" onClick={() => setViewing(attachment)} aria-label={`View ${attachment.FILE_NAME}`}><Eye size={15} /> View</button>}
            <button type="button" className="file-action danger" disabled={Boolean(removing)} onClick={() => setConfirmRemove(attachment)} aria-label={`Remove ${attachment.FILE_NAME}`}>
              {removing === attachment.ATTACHMENT_ID ? <LoaderCircle size={15} className="spin" /> : <Trash2 size={15} />} Remove
            </button>
          </li>)}</ul>
        </>}
        {files.length > 0 && <>
          {saved.length > 0 && <p className="file-list-label">New - added when you save</p>}
          <ul className="file-list">{files.map((file) => <li key={`${file.name}-${file.size}`}>
            <FileText size={16} />
            <span>{file.name}<small>{(file.size / 1024 / 1024).toFixed(2)} MB</small></span>
            <button type="button" className="file-action danger" disabled={saving} onClick={() => unpick(file)} aria-label={`Remove ${file.name}`}><X size={15} /> Remove</button>
          </li>)}</ul>
        </>}
        {confirmRemove && <Dialog title="Remove this attachment?" onClose={() => setConfirmRemove(null)}>
          <div className="dialog-body"><div>
            <p><b>{confirmRemove.FILE_NAME}</b> will be taken off this RFA. The file goes to the school Drive's trash, and the removal is recorded in the RFA's history.</p>
            <div className="dialog-actions">
              <button type="button" className="button ghost" onClick={() => setConfirmRemove(null)}>Keep it</button>
              <button type="button" className="button danger" onClick={() => void removeSaved(confirmRemove)}><Trash2 size={15} /> Remove</button>
            </div>
          </div></div>
        </Dialog>}
        {viewing && <AttachmentViewer attachment={viewing} onClose={() => setViewing(null)} />}
      </section>

      {!usesLegacyWorkflow && <section className="form-card approval-assignment-card">
        <div className="section-title">
          <span>06</span>
          <div><h2>Approval route</h2><p>Assigned automatically from your department heads and the approval roles. Required approvers cannot be removed.</p></div>
        </div>
        <div className="route-names">
          <RouteStage title="Prepared By" names={[existing?.REQUESTED_BY || user?.FULL_NAME || 'Requester']} note={existing?.POSITION || user?.POSITION || ''} />
          <RouteStage title="Recommending Approval" names={fixedRoute?.mustPickRecommender
            ? (fixedRoute.alternateCandidates ?? []).filter((p) => p.USER_ID === form.recommendingAlternateUserId).map((p) => p.FULL_NAME)
            : (fixedRoute?.assignments?.RECOMMENDING_APPROVAL ?? []).map((p) => p.FULL_NAME)}
            empty={fixedRoute?.requestingHeadCount ? 'Skipped - your department head signs in Approved By' : undefined} />
          <RouteStage title="Reviewed and Noted By" names={reviewedPreviewNames} />
          <RouteStage title="Approved By" names={(fixedRoute?.assignments?.APPROVED_BY ?? []).map((p) => p.FULL_NAME)} />
        </div>
        {form.involvedDepartmentIds.length > 0 && <p className="muted">Involved heads added to Reviewed and Noted By: {selectedInvolvedHeads.map((h) => displayName(h.name)).join(' · ')}</p>}
        <p className="muted">{isAcademic ? 'Academic: VP Academic required. ' : ''}{needsPresident ? `President required (≥ ${money(threshold)}). ` : 'President not required below threshold. '}{fixedRoute ? '' : 'Loading route…'}</p>
      </section>}

      {usesLegacyWorkflow && <section className="form-card approval-assignment-card">
        <div className="section-title">
          <span>06</span>
          <div><h2>Approval route</h2><p>Prepared By is automatic. Select active approvers for each remaining signature stage; empty stages are skipped automatically.</p></div>
        </div>
        <div className="approval-assignment-grid">
          {legacySections.map((section) => <div key={section.key}>
            {section.key === 'NOTED_BY' && <label className="toggle-field"><input type="checkbox" checked={notedByNa} onChange={(event) => { setNotedByNa(event.target.checked); if (event.target.checked) setAssignments((current) => ({ ...current, NOTED_BY: [] })); }} /> Not Applicable (N/A) — skip Noted By</label>}
            {section.key === 'NOTED_BY' && notedByNa ? <p className="muted">Noted By: N/A. No approver or email will be assigned for this stage.</p> : <ApproverSelector section={section} employees={employees} selectedIds={assignments[section.key] ?? []} onChange={(ids) => setAssignments((current) => ({ ...current, [section.key]: ids }))} />}
          </div>)}
        </div>
      </section>}

      {usesLegacyWorkflow && <section className="approval-preview">
        <span className="eyebrow">APPROVAL SIGNATURES</span>
        <div className="route-names">
          <div className="route-stage"><b>Prepared By</b><small>{existing?.REQUESTED_BY || user?.FULL_NAME || 'Requester'}</small></div>
          <div className="route-stage"><b>Recommending Approval</b><small>Legacy</small></div>
          <div className="route-stage"><b>Reviewed and Noted By</b><small>Legacy</small></div>
          <div className="route-stage"><b>Approved By</b><small>Legacy</small></div>
        </div>
        <p>This historical RFA preserves its original approval route.</p>
      </section>}

      <div className="form-actions">
        <button className="button secondary" type="button" disabled={saving} onClick={() => void persist(false)}><Save size={16} /> Save Draft</button>
        <button className="button primary" type="submit" disabled={saving}><Send size={16} /> {existing?.STATUS === 'RETURNED' ? 'Resubmit RFA' : 'Submit for Approval'}</button>
      </div>
    </form>
  </>;
}

function RouteStage({ title, names, note, empty = 'Pending configuration' }: { title: string; names: string[]; note?: string; empty?: string }) {
  return <div className="route-stage">
    <b>{title}</b>
    {names.length ? <ul>{names.map((name, i) => <li key={`${name}-${i}`}>{displayName(name)}</li>)}</ul> : <small>{empty}</small>}
    {note ? <span>{note}</span> : null}
  </div>;
}

function ApproverSelector({ section, employees, selectedIds, onChange }: { section: { key: ApprovalSection; label: string }; employees: EmployeeDirectory; selectedIds: string[]; onChange: (ids: string[]) => void }) {
  const selected = selectedIds.map((id) => employees.find((candidate) => candidate.USER_ID === id)).filter((candidate): candidate is EligibleApprover => Boolean(candidate));
  const available = employees.filter((candidate) => !selectedIds.includes(candidate.USER_ID));
  return <div className="approver-selector">
    <h3>{section.label}</h3>
    <p>{employees.length ? 'Choose zero or more active approvers. Each selection is added immediately.' : 'No active approvers are currently available.'}</p>
    <div className="approver-add">
      <select value="" onChange={(event) => { const id = event.target.value; if (id && !selectedIds.includes(id)) onChange([...selectedIds, id]); }} aria-label={`Add approver for ${section.label}`}>
        <option value="">Select person</option>
        {available.map((candidate) => <option key={candidate.USER_ID} value={candidate.USER_ID}>{candidate.FULL_NAME} — {candidate.POSITION || 'No position'} · {candidate.DEPARTMENT}</option>)}
      </select>
    </div>
    {selected.length > 0 && <ul className="selected-approvers">
      {selected.map((candidate) => <li key={candidate.USER_ID}><span><b>{candidate.FULL_NAME}</b><small>{candidate.POSITION || 'No position'} · {candidate.DEPARTMENT}</small></span><button type="button" className="icon-button" onClick={() => onChange(selectedIds.filter((id) => id !== candidate.USER_ID))} aria-label={`Remove ${candidate.FULL_NAME} from ${section.label}`}><X size={16} /></button></li>)}
    </ul>}
  </div>;
}

function ReadOnly({ label, value }: { label: string; value: string }) {
  return <div className="readonly"><span>{label}</span><b>{value || '---'}</b></div>;
}
