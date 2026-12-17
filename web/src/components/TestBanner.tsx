import { ar } from '../i18n/ar.ts';

export function TestBanner() {
  return (
    <div className="test-banner" role="note">
      <strong>{ar.testBanner}</strong>
      <span> — {ar.testBannerHint}</span>
    </div>
  );
}
