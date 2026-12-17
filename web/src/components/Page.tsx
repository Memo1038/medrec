import type { ReactNode } from 'react';
import { TestBanner } from './TestBanner.tsx';
import { ar } from '../i18n/ar.ts';
import { go } from '../router.ts';

export function Page({ title, back, children }: { title: string; back?: string; children: ReactNode }) {
  return (
    <>
      <TestBanner />
      <main className="page">
        {back && (
          <button className="link" onClick={() => go(back)}>
            ← {ar.back}
          </button>
        )}
        <h1>{title}</h1>
        {children}
      </main>
    </>
  );
}

export function ErrorLine({ text }: { text: string | null }) {
  return text ? (
    <p role="alert" className="error">
      {text}
    </p>
  ) : null;
}
