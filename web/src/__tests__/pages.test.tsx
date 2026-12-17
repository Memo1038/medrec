import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App.tsx';
import { storeSession } from '../api.ts';
import { Timeline } from '../pages/Timeline.tsx';
import { VerifyButton } from '../pages/VerifyButton.tsx';
import { parseShareQr } from '../pages/ShareCode.tsx';
import { doctorMe, ev, mockApi, patientMe, session } from './helpers.tsx';

afterEach(() => vi.unstubAllGlobals());

const MED = ev(1, 'med_add', { drug: 'Augmentin', dose: '1g' });
const DOSE_BEFORE = ev(2, 'dose_log', { medSeq: 1, taken: true, from: '2026-12-11' });
const STOP = ev(3, 'med_stop', { reason: 'انتهى العلاج' }, { supersedes: 1 });
const DOSE_AFTER = ev(4, 'dose_log', { medSeq: 1, taken: true, from: '2026-12-14' });
const FIX = ev(5, 'note_correction', { note: 'الجرعة 500mg وليست 1g' }, { supersedes: 1 });

describe('Timeline', () => {
  it('groups a stop and a correction under their medication; marks a dose logged after the stop', () => {
    render(<Timeline events={[MED, DOSE_BEFORE, STOP, DOSE_AFTER, FIX] as never} />);
    const items = screen.getAllByRole('listitem').filter((li) => li.getAttribute('data-root') === 'true');
    expect(items).toHaveLength(1);
    const med = within(items[0]);
    expect(med.getByText(/Augmentin/)).toBeInTheDocument();
    expect(med.getByText(/انتهى العلاج/)).toBeInTheDocument();
    expect(med.getByText(/الجرعة 500mg وليست 1g/)).toBeInTheDocument();
    const late = med.getAllByText('بعد إيقاف الدواء');
    expect(late).toHaveLength(1);
    expect(late[0].closest('li')).toHaveTextContent('2026-12-14');
    expect(med.getByText('2026-12-11', { exact: false }).closest('li')).not.toHaveTextContent('بعد إيقاف الدواء');
  });

  it('lists the newest root record first and says when empty', () => {
    const lab = ev(6, 'lab_add', { name: 'سكر صائم', result: '95' });
    render(<Timeline events={[MED, lab] as never} />);
    const roots = screen.getAllByRole('listitem').filter((li) => li.getAttribute('data-root') === 'true');
    expect(roots[0]).toHaveTextContent('سكر صائم');
    expect(roots[1]).toHaveTextContent('Augmentin');
    render(<Timeline events={[]} />);
    expect(screen.getByText('لا توجد سجلات بعد.')).toBeInTheDocument();
  });

  it('flags a record whose content no longer decrypts', () => {
    render(<Timeline events={[{ ...MED, corrupt: true, payload: {} }] as never} />);
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
});

describe('VerifyButton', () => {
  it('shows OK with anchor counts', async () => {
    mockApi({ 'GET verify?patientId=u1': () => ({ body: { ok: true, anchoredDays: 3, pendingEvents: 2 } }) });
    storeSession(session());
    render(<VerifyButton patientId="u1" />);
    await userEvent.click(screen.getByRole('button', { name: 'التحقق من سلامة الملف' }));
    expect(await screen.findByText(/الملف سليم/)).toBeInTheDocument();
    expect(screen.getByText(/3/)).toBeInTheDocument();
  });

  it('shows the first bad record, or the changed day', async () => {
    storeSession(session());
    let n = 0;
    mockApi({ 'GET verify?patientId=u1': () => ({ body: ++n === 1 ? { ok: false, firstBadSeq: 7 } : { ok: false, anchorMismatchDay: 20261201 } }) });
    render(<VerifyButton patientId="u1" />);
    await userEvent.click(screen.getByRole('button', { name: 'التحقق من سلامة الملف' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('رقم 7');
    await userEvent.click(screen.getByRole('button', { name: 'التحقق من سلامة الملف' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('20261201'));
  });
});

describe('patient screens', () => {
  const signedInPatient = (extra: Parameters<typeof mockApi>[0] = {}) => {
    storeSession(session());
    return mockApi({
      'GET me': () => ({ body: patientMe }),
      'GET events?patientId=u1': () => ({ body: { events: [MED, STOP] } }),
      'GET doctors': () => ({ body: { doctors: [{ doctorId: 'd1', displayName: 'د. سمير', since: '2026-12-10T00:00:00.000Z' }] } }),
      'GET banner': () => ({ body: { contactInvites: [], recoveries: [] } }),
      ...extra,
    });
  };

  it('has no control to add or stop a medicine or add a lab; has log-dose and share', async () => {
    signedInPatient({ 'GET events?patientId=u1': () => ({ body: { events: [MED] } }) });
    render(<App />);
    expect(await screen.findByText(/Augmentin/)).toBeInTheDocument();
    for (const name of ['إضافة دواء', 'إيقاف الدواء', 'إضافة تحليل']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'سجّل جرعة' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'مشاركة ملفي مع طبيب' })).toBeInTheDocument();
  });

  it('logs a dose as taken for a period', async () => {
    const calls = signedInPatient({ 'GET events?patientId=u1': () => ({ body: { events: [MED] } }), 'POST events': () => ({ body: { seq: 2, hash: 'x' } }) });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'سجّل جرعة' }));
    await userEvent.click(screen.getByLabelText('أخذت الدواء'));
    await userEvent.type(screen.getByLabelText('من'), '2026-12-11');
    await userEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === 'events')).toBe(true));
    expect(calls.find((c) => c.path === 'events' && c.method === 'POST')!.body).toMatchObject({ patientId: 'u1', type: 'dose_log', payload: { medSeq: 1, taken: true, from: '2026-12-11' } });
  });

  it('revokes a doctor', async () => {
    const calls = signedInPatient({ 'POST grants/revoke': () => ({ body: { ok: true } }) });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'إلغاء إذن الطبيب' }));
    await waitFor(() => expect(calls.find((c) => c.path === 'grants/revoke')?.body).toEqual({ doctorId: 'd1' }));
  });

  it('share screen shows a QR image with the patient code and the one-time code, and a countdown', async () => {
    const expiresAt = new Date(Date.now() + 600_000).toISOString();
    signedInPatient({ 'POST grants/code': () => ({ body: { code: '123456', expiresAt } }) });
    window.location.hash = '#/patient/share';
    render(<App />);
    const img = await screen.findByRole('img', { name: 'رمز المشاركة' });
    expect(img.getAttribute('src')).toMatch(/^data:image\/(png|svg)/);
    expect(screen.getByTestId('share-code')).toHaveTextContent('123456');
    expect(screen.getByText(/ثانية متبقية/)).toBeInTheDocument();
    expect(parseShareQr('medrec:ABCD2345:123456')).toEqual({ patientCode: 'ABCD2345', code: '123456' });
    expect(parseShareQr('hello')).toBeNull();
  });

  it('trusted contacts: add by code, accept an invitation, revoke', async () => {
    const calls = signedInPatient({
      'GET contacts': () => ({ body: { contacts: [{ contactId: 'c1', displayName: 'ابني', patientCode: 'ZZZZ2222', status: 'active' }] } }),
      'GET banner': () => ({ body: { contactInvites: [{ patientId: 'p9', displayName: 'جاري' }], recoveries: [] } }),
      'POST contacts/add': () => ({ body: { ok: true } }),
      'POST contacts/respond': () => ({ body: { ok: true } }),
      'POST contacts/revoke': () => ({ body: { ok: true } }),
    });
    window.location.hash = '#/patient/contacts';
    render(<App />);
    expect(await screen.findByText('ابني')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('أضف بواسطة رمز المريض'), 'abcd2222');
    await userEvent.click(screen.getByRole('button', { name: 'إضافة' }));
    await waitFor(() => expect(calls.find((c) => c.path === 'contacts/add')?.body).toEqual({ contactPatientCode: 'abcd2222' }));
    await userEvent.click(screen.getByRole('button', { name: 'قبول' }));
    await waitFor(() => expect(calls.find((c) => c.path === 'contacts/respond')?.body).toEqual({ patientId: 'p9', accept: true }));
    await userEvent.click(screen.getByRole('button', { name: 'إلغاء' }));
    await waitFor(() => expect(calls.find((c) => c.path === 'contacts/revoke')?.body).toEqual({ contactId: 'c1' }));
  });

  it('own pending recovery shows a cancel button on the patient home', async () => {
    const calls = signedInPatient({
      'GET banner': () => ({ body: { contactInvites: [], recoveries: [{ requestId: 'r1', patientId: 'u1', displayName: 'أحمد', status: 'approved', eligibleAt: '2026-12-19T10:00:00.000Z' }] } }),
      'POST recovery/cancel': () => ({ body: { ok: true } }),
    });
    render(<App />);
    expect(await screen.findByText('طلب استعادة حساب')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'موافقة' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'إلغاء الطلب' }));
    await waitFor(() => expect(calls.find((c) => c.path === 'recovery/cancel')?.body).toEqual({ requestId: 'r1' }));
  });

  it("a trusted contact sees approve and cancel for someone else's recovery", async () => {
    const calls = signedInPatient({
      'GET banner': () => ({ body: { contactInvites: [], recoveries: [{ requestId: 'r2', patientId: 'p9', displayName: 'جاري', status: 'pending', eligibleAt: null }] } }),
      'POST recovery/approve-contact': () => ({ body: { ok: true } }),
    });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'موافقة' }));
    await waitFor(() => expect(calls.find((c) => c.path === 'recovery/approve-contact')?.body).toEqual({ requestId: 'r2' }));
    expect(screen.getByRole('button', { name: 'إلغاء الطلب' })).toBeInTheDocument();
  });

  it('device settings: turn on passkey and sign out everywhere', async () => {
    const calls = signedInPatient({ 'POST sign-out-all': () => ({ body: { ok: true } }) });
    window.location.hash = '#/patient/settings';
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'تسجيل الخروج من كل الأجهزة' }));
    await waitFor(() => expect(calls.some((c) => c.path === 'sign-out-all')).toBe(true));
    expect(localStorage.getItem('medrec.session')).toBeNull();
  });
});

describe('doctor screens', () => {
  const signedInDoctor = (extra: Parameters<typeof mockApi>[0] = {}) => {
    storeSession(session('d1'));
    return mockApi({
      'GET me': () => ({ body: doctorMe() }),
      'GET patients': () => ({ body: { patients: [{ patientId: 'u1', displayName: 'أحمد', patientCode: 'ABCD2345' }] } }),
      'GET banner': () => ({ body: { contactInvites: [], recoveries: [] } }),
      ...extra,
    });
  };

  it('lists patients; offers no way to create a patient account or card', async () => {
    signedInDoctor();
    render(<App />);
    expect(await screen.findByText('أحمد')).toBeInTheDocument();
    expect(screen.queryByText('إنشاء الحساب')).not.toBeInTheDocument();
    expect(screen.queryByText(/مريض جديد/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /حفظ بطاقتي/ })).not.toBeInTheDocument();
  });

  it('opens a file with the patient code and the six-digit share code', async () => {
    const calls = signedInDoctor({ 'POST grants/redeem': () => ({ body: { patientId: 'u1', displayName: 'أحمد' } }), 'GET events?patientId=u1': () => ({ body: { events: [] } }) });
    render(<App />);
    await userEvent.type(await screen.findByLabelText('رمز المريض'), 'abcd2345');
    await userEvent.type(screen.getByLabelText('رمز المشاركة (٦ أرقام)'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'فتح الملف' }));
    await waitFor(() => expect(calls.find((c) => c.path === 'grants/redeem')?.body).toEqual({ patientCode: 'abcd2345', code: '123456' }));
    await waitFor(() => expect(window.location.hash).toBe('#/doctor/patient/u1'));
  });

  it('the patient file has add-medication, add-lab and stop controls', async () => {
    const calls = signedInDoctor({
      'GET events?patientId=u1': () => ({ body: { events: [MED] } }),
      'POST events': () => ({ body: { seq: 2, hash: 'x' } }),
    });
    window.location.hash = '#/doctor/patient/u1';
    render(<App />);
    expect(await screen.findByText(/Augmentin/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إضافة دواء' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إضافة تحليل' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'إيقاف الدواء' }));
    await userEvent.type(screen.getByLabelText('ملاحظات'), 'انتهى');
    await userEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === 'events')?.body).toMatchObject({ patientId: 'u1', type: 'med_stop', supersedes: 1, payload: { reason: 'انتهى' } }));
  });

  it('adds a medication', async () => {
    const calls = signedInDoctor({ 'GET events?patientId=u1': () => ({ body: { events: [] } }), 'POST events': () => ({ body: { seq: 1, hash: 'x' } }) });
    window.location.hash = '#/doctor/patient/u1';
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'إضافة دواء' }));
    await userEvent.type(screen.getByLabelText('اسم الدواء'), 'Panadol');
    await userEvent.type(screen.getByLabelText('الجرعة'), '500mg');
    await userEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === 'events')?.body).toMatchObject({ type: 'med_add', payload: { drug: 'Panadol', dose: '500mg' } }));
  });

  it('a doctor with a grant sees approve for a patient recovery request', async () => {
    const calls = signedInDoctor({
      'GET banner': () => ({ body: { contactInvites: [], recoveries: [{ requestId: 'r3', patientId: 'u1', displayName: 'أحمد', status: 'pending', eligibleAt: null }] } }),
      'POST recovery/approve-doctor': () => ({ body: { ok: true } }),
    });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'موافقة' }));
    await waitFor(() => expect(calls.find((c) => c.path === 'recovery/approve-doctor')?.body).toEqual({ requestId: 'r3' }));
  });
});

describe('recovery screens (signed out)', () => {
  it('request keeps the secret in the browser; status page lets the person finish with a new PIN once approved', async () => {
    const calls = mockApi({
      'POST recovery/request': () => ({ body: { requestId: 'r1', secret: 's3cret' } }),
      'POST recovery/status': () => ({ body: { status: 'approved', eligibleAt: '2026-01-01T00:00:00.000Z' } }),
      'POST recovery/complete': () => ({ body: { session: session() } }),
      'GET me': () => ({ body: patientMe }),
      'GET events?patientId=u1': () => ({ body: { events: [] } }),
      'GET doctors': () => ({ body: { doctors: [] } }),
      'GET banner': () => ({ body: { contactInvites: [], recoveries: [] } }),
    });
    window.location.hash = '#/recover';
    render(<App />);
    await userEvent.type(await screen.findByLabelText('رقم الهاتف المسجّل'), '+201012345678');
    await userEvent.click(screen.getByRole('button', { name: 'طلب استعادة' }));
    expect(await screen.findByText('تم تسجيل طلبك. اختر طريقة المتابعة:')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('medrec.recovery')!)).toEqual({ requestId: 'r1', secret: 's3cret' });
    await userEvent.click(screen.getByRole('button', { name: 'تحديث' }));
    await userEvent.type(await screen.findByLabelText('رقم سري جديد (٦ أرقام)'), '135790');
    await userEvent.click(screen.getByRole('button', { name: 'إكمال الاستعادة' }));
    expect(await screen.findByText('ملفي الطبي')).toBeInTheDocument();
    expect(calls.find((c) => c.path === 'recovery/complete')!.body).toEqual({ requestId: 'r1', secret: 's3cret', newPin: '135790' });
    expect(localStorage.getItem('medrec.recovery')).toBeNull();
  });

  it('starting the 48-hour wait sends the patient code', async () => {
    localStorage.setItem('medrec.recovery', JSON.stringify({ requestId: 'r1', secret: 's3cret' }));
    const calls = mockApi({
      'POST recovery/status': () => ({ body: { status: 'pending', eligibleAt: null } }),
      'POST recovery/start': () => ({ body: { status: 'approved', eligibleAt: '2099-01-01T00:00:00.000Z' } }),
    });
    window.location.hash = '#/recover';
    render(<App />);
    await userEvent.type(await screen.findByLabelText('رمز المريض'), 'abcd2345');
    await userEvent.click(screen.getByRole('button', { name: 'ابدأ فترة الانتظار' }));
    await waitFor(() => expect(calls.find((c) => c.path === 'recovery/start')?.body).toEqual({ requestId: 'r1', secret: 's3cret', patientCode: 'abcd2345' }));
    expect(await screen.findByText(/يمكنك إكمال الاستعادة بعد/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'إكمال الاستعادة' })).not.toBeInTheDocument();
  });
});
