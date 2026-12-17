// Creates demo (fake) data through the public API, so a fresh deployment has something to look at.
// Usage: API_URL=https://<ref>.supabase.co/functions/v1/api npx tsx scripts/seed-test-data.ts
// It prints the demo patient's code and PIN. The demo doctor still has to be approved with ops/approve-doctor.sql.

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export async function seed(apiUrl: string, doFetch: Fetch = fetch) {
  async function call<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
    const r = await doFetch(`${apiUrl}/${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(data)}`);
    return data as T;
  }

  const pin = '246810';
  const patient = await call<{ patientCode: string; session: { access_token: string } }>('POST', 'register', {
    displayName: 'مريض تجريبي',
    pin,
    phone: '+201000000000',
  });
  const email = `demo-doctor-${Date.now()}@example.com`;
  const doctorPassword = 'demo-password-1';
  await call('POST', 'doctor/signup', { email, password: doctorPassword, displayName: 'د. تجريبي' });
  return { patientCode: patient.patientCode, pin, doctorEmail: email, doctorPassword };
}

// Run as a script.
if (process.argv[1]?.endsWith('seed-test-data.ts')) {
  const url = process.env.API_URL;
  if (!url) throw new Error('set API_URL');
  const r = await seed(url);
  console.log('Demo patient code:', r.patientCode, ' PIN:', r.pin);
  console.log('Demo doctor:', r.doctorEmail, r.doctorPassword, '(pending: approve it with ops/approve-doctor.sql)');
}
