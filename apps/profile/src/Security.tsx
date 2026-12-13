import { useEffect, useRef, useState } from 'react';
import styles from './security.module.css';

interface Device {
  id: string;
  platform: string;
  current: boolean;
  started: string;
  trustedUntil: string | null;
}

interface SecurityData {
  devices: Device[];
  csrfToken: string;
}

const endpoint = '/api/v1/session/devices';
const date = (value: string) =>
  new Date(value).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

function label(device: Device) {
  return device.platform === 'Unknown device' && device.trustedUntil ? 'Mobile app' : device.platform;
}

export function Security() {
  const [data, setData] = useState<SecurityData>();
  const [mobile, setMobile] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [target, setTarget] = useState<Device | 'others'>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const detect = () => setMobile('ledgerMobileBridge' in window && /Android/.test(navigator.userAgent));
    detect();
    window.addEventListener('ledger:mobile-bridge-ready', detect);
    return () => window.removeEventListener('ledger:mobile-bridge-ready', detect);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const response = await fetch(endpoint, { cache: 'no-store', signal: controller.signal });
      if (response.status === 401) return window.location.replace('/');
      if (!response.ok) throw new Error();
      const result: SecurityData = await response.json();
      if (!result.devices.some((d) => d.current) || !result.csrfToken) throw new Error();
      if (!controller.signal.aborted) setData(result);
    }
    load().catch(() => {
      if (!controller.signal.aborted) setError('Could not load your sessions.');
    });
    return () => controller.abort();
  }, [revision]);

  const current = data?.devices.find((d) => d.current);
  const others = data?.devices.filter((d) => !d.current) ?? [];
  const logout = target && target !== 'others' && target.current;
  const title =
    target === 'others'
      ? 'Sign out everywhere else?'
      : logout && current?.trustedUntil
        ? 'Turn off biometric sign-in and sign out?'
        : 'Sign out of this session?';

  function confirm(selection: Device | 'others') {
    setTarget(selection);
    dialog.current?.showModal();
  }

  function reload() {
    setData(undefined);
    setError('');
    setRevision((n) => n + 1);
  }

  async function revoke() {
    if (!data || !target || busy) return;
    setBusy(true);
    setNotice('');
    dialog.current?.close();
    const id = target === 'others' ? target : target.id;
    try {
      const response = await fetch(
        logout ? '/api/v1/session/logout' : endpoint + '/' + encodeURIComponent(id) + '/revoke',
        {
          method: 'POST',
          headers: { 'X-CSRF-Token': data.csrfToken },
        },
      );
      if (response.status === 401 || (logout && response.status === 204)) return window.location.replace('/');
      if (response.status !== 204 && response.status !== 404) throw new Error();
      setNotice(
        response.status === 404
          ? 'Session already ended.'
          : target === 'others'
            ? 'Other sessions ended.'
            : 'Session ended.',
      );
      reload();
    } catch {
      setError('Could not confirm sign-out. Refresh your sessions to check.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.security} aria-busy={busy}>
      <h2>Sign-in & devices</h2>
      <p>Manage access to your 3TLedger account.</p>
      <div role="status">{notice}</div>
      {error ? (
        <div role="alert" className={styles.row}>
          {error}
          <button onClick={reload}>Refresh</button>
        </div>
      ) : !current ? (
        <p role="status">Loading sessions…</p>
      ) : (
        <>
          <div className={styles.card}>
            <div className={styles.row}>
              <div>
                <h3>Biometric sign-in</h3>
                <p>On this device</p>
              </div>
              <strong className={current.trustedUntil ? styles.on : styles.off}>
                {current.trustedUntil ? 'Enabled' : 'Off'}
              </strong>
            </div>
            <div className={styles.row}>
              {current.trustedUntil ? (
                <>
                  <p>Trusted until {date(current.trustedUntil)}. Turning this off signs you out on this device.</p>
                  <button disabled={busy} onClick={() => confirm(current)}>
                    Turn off & sign out
                  </button>
                </>
              ) : mobile ? (
                <>
                  <p>Sign in again, then accept the biometric prompt on a supported Android device.</p>
                  <a href="/api/v1/auth/start">Set up biometrics</a>
                </>
              ) : (
                <p>
                  To enable biometric sign-in, sign in through the 3TLedger Android app and accept the biometric prompt.
                </p>
              )}
            </div>
          </div>
          <h3>Sessions ({others.length + 1})</h3>
          <div className={styles.card}>
            {[current, ...others].map((device) => (
              <div className={styles.row} key={device.id}>
                <div>
                  <b>{label(device)}</b> {device.current && <strong className={styles.on}>This device</strong>}
                  <p>Session started {date(device.started)}</p>
                  {!device.current && device.trustedUntil && <p>Trusted until {date(device.trustedUntil)}</p>}
                </div>
                {(!device.current || !device.trustedUntil) && (
                  <button disabled={busy} onClick={() => confirm(device)}>
                    Sign out
                  </button>
                )}
              </div>
            ))}
          </div>
          {others.length > 0 && (
            <button disabled={busy} onClick={() => confirm('others')}>
              Sign out of all other sessions
            </button>
          )}
          <p>
            Signing out removes biometric access for the selected sessions. Your Keycloak single sign-on session may
            remain active.
          </p>
        </>
      )}
      <dialog ref={dialog} aria-labelledby="security-confirm">
        <h3 id="security-confirm">{title}</h3>
        <p>
          {target === 'others'
            ? 'This device will stay signed in.'
            : target && label(target) + ' · ' + date(target.started)}
        </p>
        <p>Any linked biometric access will be revoked.</p>
        <div className={styles.actions}>
          <button onClick={() => dialog.current?.close()}>Cancel</button>
          <button className={styles.danger} onClick={revoke} disabled={busy}>
            Sign out
          </button>
        </div>
      </dialog>
    </section>
  );
}
