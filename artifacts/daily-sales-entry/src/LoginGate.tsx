import { useEffect, useRef, useState, type ReactNode } from 'react';

const PIN = '0000';
const UNLOCK_KEY = 'appUnlocked';
const PIN_LENGTH = PIN.length;

function isUnlocked() {
  try {
    return sessionStorage.getItem(UNLOCK_KEY) === '1';
  } catch {
    return false;
  }
}

export default function LoginGate({ children }: { children: ReactNode }) {
  const [unlocked, setUnlocked] = useState(isUnlocked);
  const [step, setStep] = useState<'welcome' | 'pin'>('welcome');
  const [value, setValue] = useState('');
  const [failed, setFailed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (step === 'pin') inputRef.current?.focus();
  }, [step]);

  if (unlocked) return <>{children}</>;

  const onChange = (raw: string) => {
    const next = raw.replace(/\D/g, '').slice(0, PIN_LENGTH);
    setFailed(false);
    setValue(next);
    if (next.length < PIN_LENGTH) return;
    if (next === PIN) {
      try { sessionStorage.setItem(UNLOCK_KEY, '1'); } catch { /* storage unavailable */ }
      setUnlocked(true);
    } else {
      setFailed(true);
      window.setTimeout(() => setValue(''), 450);
    }
  };

  return (
    <div className="gate" data-testid="login-gate">
      <div className="gate-glow" aria-hidden="true" />
      <div className="gate-ring gate-ring-1" aria-hidden="true" />
      <div className="gate-ring gate-ring-2" aria-hidden="true" />
      <div className="gate-content">
        <span className="gate-chip"><i /> Comfortable Air Matters</span>
        {step === 'welcome' ? (
          <>
            <h1 className="gate-title">Penang Daily<br />Sales Report</h1>
            <p className="gate-sub">Log your store's sales, products and targets, then share the report in one tap.</p>
            <button className="gate-enter" type="button" onClick={() => setStep('pin')} data-testid="button-gate-enter">Enter</button>
          </>
        ) : (
          <>
            <h1 className="gate-title gate-title-sm">Enter PIN</h1>
            <p className="gate-sub">Type the 4-digit PIN to continue.</p>
            <div className={`gate-pin${failed ? ' gate-pin-error' : ''}`} onClick={() => inputRef.current?.focus()}>
              {Array.from({ length: PIN_LENGTH }, (_, index) => <span key={index} className={`gate-dot${index < value.length ? ' filled' : ''}`} />)}
              <input
                ref={inputRef}
                className="gate-pin-input"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={PIN_LENGTH}
                aria-label="PIN"
                value={value}
                onChange={(event) => onChange(event.target.value)}
                data-testid="input-gate-pin"
              />
            </div>
            <p className="gate-error" role="alert">{failed ? 'Incorrect PIN. Try again.' : '\u00a0'}</p>
            <button className="gate-back" type="button" onClick={() => { setStep('welcome'); setValue(''); setFailed(false); }} data-testid="button-gate-back">Back</button>
          </>
        )}
      </div>
    </div>
  );
}
