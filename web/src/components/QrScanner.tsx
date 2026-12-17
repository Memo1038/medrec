import { useEffect, useRef } from 'react';
import { parseShareQr } from '../pages/ShareCode.tsx';

declare global {
  interface Window {
    BarcodeDetector?: new (o: { formats: string[] }) => { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> };
  }
}
export const scannerAvailable = () => typeof window !== 'undefined' && !!window.BarcodeDetector && !!navigator.mediaDevices?.getUserMedia;

/** Opens the rear camera and reports the first share QR it reads. Typing the codes stays available. */
export function QrScanner({ onResult, onClose }: { onResult: (r: { patientCode: string; code: string }) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let stopped = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (stopped || !video.current) return stream.getTracks().forEach((t) => t.stop());
        video.current.srcObject = stream;
        await video.current.play();
        const det = new window.BarcodeDetector!({ formats: ['qr_code'] });
        timer = setInterval(async () => {
          try {
            for (const b of await det.detect(video.current!)) {
              const parsed = parseShareQr(b.rawValue);
              if (parsed) {
                onResult(parsed);
                return;
              }
            }
          } catch {
            /* a frame that cannot be read is skipped */
          }
        }, 300);
      } catch {
        onClose();
      }
    })();
    return () => {
      stopped = true;
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onResult, onClose]);

  return <video ref={video} playsInline muted style={{ width: '100%', borderRadius: 14 }} />;
}
