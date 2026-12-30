import { useCallback, useEffect, useRef, useState } from 'react';

/** Le délai que la passerelle impose entre deux envois du même code. */
export const SMS_RESEND_DELAY_MS = 60_000;

/** LE RENVOI D'UN CODE (#6650) — indisponible une minute après chaque demande, celle que la passerelle refuserait. */
export function useSmsResend(): { readonly waiting: boolean; readonly wasSent: boolean; readonly start: () => void; readonly sent: () => void } {
  const [waiting, setWaiting] = useState(false);
  const [wasSent, setWasSent] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const start = useCallback(() => {
    clearTimeout(timer.current);
    setWaiting(true);
    setWasSent(false);
    timer.current = setTimeout(() => {
      setWaiting(false);
      setWasSent(false);
    }, SMS_RESEND_DELAY_MS);
  }, []);
  const sent = useCallback(() => setWasSent(true), []);
  return { waiting, wasSent, start, sent };
}
