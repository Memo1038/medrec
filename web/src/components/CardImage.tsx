import { useEffect, useRef } from 'react';
import QRCode from 'qrcode';
import { ar } from '../i18n/ar.ts';

/** Draws a card with the patient code (never the PIN) and offers it as a PNG. */
export function CardImage({ patientCode, name }: { patientCode: string; name?: string | null }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = ref.current;
    const g = c?.getContext?.('2d');
    if (!c || !g) return; // no canvas (tests) — the button still works with what exists
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#0b5d4b';
    g.fillRect(0, 0, c.width, 70);
    g.fillStyle = '#ffffff';
    g.font = 'bold 34px sans-serif';
    g.textAlign = 'center';
    g.fillText(ar.appName, c.width / 2, 47);
    g.fillStyle = '#111111';
    g.font = '30px sans-serif';
    if (name) g.fillText(name, c.width / 2, 130);
    g.font = 'bold 54px monospace';
    g.fillText(patientCode.replace(/(.{4})/, '$1 '), c.width / 2, 215);
    QRCode.toDataURL(patientCode, { margin: 1, width: 150 })
      .then((url) => {
        const img = new Image();
        img.onload = () => g.drawImage(img, c.width / 2 - 75, 235, 150, 150);
        img.src = url;
      })
      .catch(() => {});
  }, [patientCode, name]);

  const save = () => {
    const c = ref.current;
    if (!c?.toBlob) return;
    c.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `patient-card-${patientCode}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
  };

  return (
    <div className="card-image">
      <canvas ref={ref} width={600} height={410} aria-label={ar.register.yourCode} />
      <button className="big secondary" onClick={save}>
        {ar.register.saveCard}
      </button>
    </div>
  );
}
