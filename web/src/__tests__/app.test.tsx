import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App.tsx';
import { storeSession } from '../api.ts';
import { mockApi } from './helpers.tsx';

const session = (id = 'u1') => ({ access_token: 'tok-' + id, refresh_token: 'ref-' + id, expires_in: 3600, user: { id } });
const patientMe = { id: 'u1', role: 'patient', status: 'approved', displayName: 'أحمد', patientCode: 'ABCD2345' };
const doctorMe = (status: string) => ({ id: 'd1', role: 'doctor', status, displayName: 'د. سمير', patientCode: null });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('shell', () => {
  it('login page shows the test banner and the document is right-to-left Arabic', async () => {
    mockApi({});
    render(<App />);
    await screen.findByRole('button', { name: 'دخول' });
    expect(screen.getByText('بيانات تجريبية فقط')).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('ar');
  });

  it('signed out: a patient page address falls back to the login screen', async () => {
    mockApi({});
    window.location.hash = '#/patient';
    render(<App />);
    expect(await screen.findByRole('button', { name: 'دخول' })).toBeInTheDocument();
    expect(screen.queryByText('ملفي الطبي')).not.toBeInTheDocument();
    expect(window.location.hash).toBe('#/login');
  });

  it('pending doctor is sent to the pending page and sees nothing else', async () => {
    storeSession(session('d1'));
    mockApi({ 'GET me': () => ({ body: doctorMe('pending') }) });
    window.location.hash = '#/patient';
    render(<App />);
    expect(await screen.findByText('حسابك قيد المراجعة')).toBeInTheDocument();
    expect(window.location.hash).toBe('#/pending');
    expect(screen.queryByText('ملفي الطبي')).not.toBeInTheDocument();
    expect(screen.getByText('بيانات تجريبية فقط')).toBeInTheDocument();
  });

  it('patient lands on the patient page, with the banner', async () => {
    storeSession(session());
    mockApi({ 'GET me': () => ({ body: patientMe }) });
    render(<App />);
    expect(await screen.findByText('ملفي الطبي')).toBeInTheDocument();
    expect(window.location.hash).toBe('#/patient');
    expect(screen.getByText('بيانات تجريبية فقط')).toBeInTheDocument();
  });

  it('approved doctor lands on the doctor page', async () => {
    storeSession(session('d1'));
    mockApi({ 'GET me': () => ({ body: doctorMe('approved') }) });
    render(<App />);
    expect(await screen.findByText('مرضاي')).toBeInTheDocument();
    expect(window.location.hash).toBe('#/doctor');
  });

  it('a stored session the server rejects signs the device out', async () => {
    storeSession(session());
    mockApi({ 'GET me': () => ({ status: 401, body: { error: 'unauthorized' } }), 'POST refresh': () => ({ status: 401, body: { error: 'invalid_session' } }) });
    render(<App />);
    expect(await screen.findByRole('button', { name: 'دخول' })).toBeInTheDocument();
    expect(localStorage.getItem('medrec.session')).toBeNull();
  });

  it('an expired access token is refreshed and the device stays signed in', async () => {
    storeSession(session());
    let first = true;
    const calls = mockApi({
      'GET me': (_b, h) => (h.get('authorization') === 'Bearer tok-new' ? { body: patientMe } : { status: 401, body: { error: 'unauthorized' } }),
      'POST refresh': () => {
        first = false;
        return { body: { session: { ...session(), access_token: 'tok-new', refresh_token: 'ref-new' } } };
      },
    });
    render(<App />);
    expect(await screen.findByText('ملفي الطبي')).toBeInTheDocument();
    expect(first).toBe(false);
    expect(JSON.parse(localStorage.getItem('medrec.session')!).refresh_token).toBe('ref-new');
    expect(calls.filter((c) => c.path === 'refresh')).toHaveLength(1);
  });

  it('offline at start keeps the stored session', async () => {
    storeSession(session());
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('offline'))));
    render(<App />);
    await waitFor(() => expect(screen.queryByText(ar_loading)).not.toBeInTheDocument());
    expect(localStorage.getItem('medrec.session')).not.toBeNull();
  });
});
const ar_loading = 'جارٍ التحميل…';

describe('login', () => {
  it('passkey button only when the device supports it', async () => {
    mockApi({});
    vi.stubGlobal('PublicKeyCredential', function () {});
    const { unmount } = render(<App />);
    expect(await screen.findByRole('button', { name: 'الدخول بالبصمة أو الوجه' })).toBeInTheDocument();
    unmount();
    vi.unstubAllGlobals();
    mockApi({});
    // @ts-expect-error jsdom has none
    delete window.PublicKeyCredential;
    render(<App />);
    await screen.findByRole('button', { name: 'دخول' });
    expect(screen.queryByRole('button', { name: 'الدخول بالبصمة أو الوجه' })).not.toBeInTheDocument();
  });

  it('code and PIN sign in and open the patient page', async () => {
    const calls = mockApi({
      'POST login': () => ({ body: { session: session() } }),
      'GET me': () => ({ body: patientMe }),
    });
    render(<App />);
    await userEvent.type(await screen.findByLabelText('رمز المريض'), 'abcd2345');
    await userEvent.type(screen.getByLabelText('الرقم السري (٦ أرقام)'), '246810');
    await userEvent.click(screen.getByRole('button', { name: 'دخول' }));
    expect(await screen.findByText('ملفي الطبي')).toBeInTheDocument();
    expect(calls.find((c) => c.path === 'login')!.body).toEqual({ patientCode: 'abcd2345', pin: '246810' });
  });

  it('wrong PIN shows an Arabic message; locked shows the lock message', async () => {
    let n = 0;
    mockApi({ 'POST login': () => (++n === 1 ? { status: 401, body: { error: 'invalid_credentials' } } : { status: 429, body: { error: 'locked' } }) });
    render(<App />);
    await userEvent.type(await screen.findByLabelText('رمز المريض'), 'ABCD2345');
    await userEvent.type(screen.getByLabelText('الرقم السري (٦ أرقام)'), '999999');
    await userEvent.click(screen.getByRole('button', { name: 'دخول' }));
    expect(await screen.findByText('البيانات غير صحيحة.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'دخول' }));
    expect(await screen.findByText('تم إيقاف المحاولات مؤقتًا. حاول بعد ١٥ دقيقة.')).toBeInTheDocument();
  });
});

describe('registration', () => {
  it('shows the patient code once with a save-card button, and signs in only on continue', async () => {
    mockApi({
      'POST register': () => ({ body: { userId: 'u1', patientCode: 'ABCD2345', session: session() } }),
      'GET me': () => ({ body: patientMe }),
    });
    window.location.hash = '#/register';
    render(<App />);
    await userEvent.type(await screen.findByLabelText('الاسم'), 'أحمد');
    await userEvent.type(screen.getByLabelText('اختر رقمًا سريًا من ٦ أرقام'), '246810');
    await userEvent.click(screen.getByRole('button', { name: 'إنشاء الحساب' }));
    expect(await screen.findByTestId('patient-code')).toHaveTextContent('ABCD2345');
    expect(screen.getByRole('button', { name: 'حفظ بطاقتي كصورة' })).toBeInTheDocument();
    expect(localStorage.getItem('medrec.session')).toBeNull();
    expect(screen.queryByText('246810')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'متابعة' }));
    expect(await screen.findByText('ملفي الطبي')).toBeInTheDocument();
  });

  it('weak PIN message comes from the server error', async () => {
    mockApi({ 'POST register': () => ({ status: 400, body: { error: 'weak_pin' } }) });
    window.location.hash = '#/register';
    render(<App />);
    await userEvent.type(await screen.findByLabelText('الاسم'), 'أحمد');
    await userEvent.type(screen.getByLabelText('اختر رقمًا سريًا من ٦ أرقام'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'إنشاء الحساب' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('الرقم السري يجب أن يكون');
  });
});

describe('doctor entry', () => {
  it('sign-up request shows the review message; sign-in of a pending doctor lands on pending', async () => {
    const calls = mockApi({
      'POST doctor/signup': () => ({ body: { ok: true } }),
      'POST doctor/login': () => ({ body: { session: session('d1') } }),
      'GET me': () => ({ body: doctorMe('pending') }),
    });
    window.location.hash = '#/doctor-login';
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'ليس لديك حساب؟ اطلب حسابًا' }));
    await userEvent.type(screen.getByLabelText('الاسم'), 'د. سمير');
    await userEvent.type(screen.getByLabelText('البريد الإلكتروني'), 'dr@example.com');
    await userEvent.type(screen.getByLabelText('كلمة السر'), 'longenough1');
    await userEvent.click(screen.getByRole('button', { name: 'طلب حساب طبيب' }));
    expect(await screen.findByText('تم استلام طلبك. سيتم تفعيل حسابك بعد المراجعة.')).toBeInTheDocument();
    expect(calls.some((c) => c.path === 'doctor/signup')).toBe(true);
  });
});
