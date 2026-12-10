import { INTERVAL_OPTIONS, type CapPreset, type Campaign, type SendMethod, type SendingSettings } from '../../types';
import { useEffect, useState } from 'react';
import { intervalRange, parseIntervalMinutes, timeZoneName } from '../../campaign/limits';
import { fmtMinutes } from '../hooks';

const PRESETS: CapPreset[] = [50, 80, 100, 'custom'];

export const METHOD_HINT: Record<SendMethod, string> = {
  auto: 'MailMate fills each email and clicks Send.',
  manual: 'MailMate fills each email, you check it and click Send in Zoho.',
};

/** Automatic / Manual switch, used in the setup and while the campaign runs. */
export function MethodSwitch({ value, onChange, disabled }: { value: SendMethod; onChange: (m: SendMethod) => void; disabled?: boolean }) {
  return (
    <div className="segmented" role="radiogroup" aria-label="Send method">
      {(['auto', 'manual'] as SendMethod[]).map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={value === m}
          className={value === m ? 'seg active' : 'seg'}
          disabled={disabled}
          onClick={() => onChange(m)}
        >
          {m === 'auto' ? 'Automatic' : 'Manual'}
        </button>
      ))}
    </div>
  );
}

/** Hint under the interval field: the random range, or nothing in fixed mode. */
export function intervalHint(s: SendingSettings): string {
  if (!s.intervalRandom) return 'Between 0.5 and 120 minutes.';
  const { min, max } = intervalRange(s);
  return `Each wait: ${fmtMinutes(min)} – ${fmtMinutes(max)} min, picked at random.`;
}

/**
 * Interval in minutes: type any value or pick a preset, plus the Random checkbox.
 * Writes intervalSeconds only when the typed value is valid; an invalid value
 * marks the field and sets intervalSeconds to NaN so Start stays disabled.
 */
export function IntervalField({ settings: s, onChange }: { settings: SendingSettings; onChange: (p: Partial<SendingSettings>) => void }) {
  const [text, setText] = useState(fmtMinutes(s.intervalSeconds));
  const valid = parseIntervalMinutes(text) !== null;
  // Follow outside changes (e.g. another campaign loaded) without fighting the user's typing.
  useEffect(() => {
    if (Number.isFinite(s.intervalSeconds) && parseIntervalMinutes(text) !== s.intervalSeconds) setText(fmtMinutes(s.intervalSeconds));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.intervalSeconds]);

  const typed = (v: string) => {
    setText(v);
    const sec = parseIntervalMinutes(v);
    onChange({ intervalSeconds: sec ?? NaN });
  };

  return (
    <>
      <label htmlFor="interval">Interval between sends</label>
      <div className="interval-row">
        <input
          id="interval"
          type="text"
          inputMode="decimal"
          className={valid ? '' : 'invalid'}
          aria-invalid={!valid}
          aria-describedby="interval-hint"
          value={text}
          onChange={(e) => typed(e.target.value)}
        />
        <select aria-label="Interval presets" value="" onChange={(e) => e.target.value && typed(e.target.value)}>
          <option value="">Presets</option>
          {INTERVAL_OPTIONS.map((m) => (
            <option key={m} value={String(m)}>
              {m} min
            </option>
          ))}
        </select>
        <span>min</span>
        <label className="check inline">
          <input type="checkbox" checked={!!s.intervalRandom} onChange={(e) => onChange({ intervalRandom: e.target.checked })} />
          Random
        </label>
      </div>
      <p id="interval-hint" className={valid ? 'hint small' : 'error small'}>
        {valid ? intervalHint(s) : 'Enter 0.5 to 120 minutes.'}
      </p>
    </>
  );
}

export function SendingSection({ campaign, update }: { campaign: Campaign; update: (fn: (c: Campaign) => Campaign) => void }) {
  const s = campaign.sending;
  const set = (patch: Partial<SendingSettings>) => update((c) => ({ ...c, sending: { ...c.sending, ...patch } }));

  return (
    <section aria-labelledby="send-h">
      <h3 className="step" id="send-h">
        03 / Sending settings
      </h3>
      <div className="card">
        <span className="field-label">Send method</span>
        <MethodSwitch value={s.method} onChange={(method) => set({ method })} />
        <p className="hint small">{METHOD_HINT[s.method]}</p>

        <span className="field-label" id="cap-l">
          Daily sending cap
        </span>
        <div className="segmented" role="radiogroup" aria-labelledby="cap-l">
          {PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={s.capPreset === p}
              className={s.capPreset === p ? 'seg active' : 'seg'}
              onClick={() => set({ capPreset: p, capCustom: p === 'custom' ? (s.capCustom ?? 20) : s.capCustom })}
            >
              {p === 'custom' ? 'Custom' : p}
            </button>
          ))}
        </div>
        {s.capPreset === 'custom' && (
          <input
            type="number"
            min={1}
            step={1}
            aria-label="Custom daily cap"
            value={s.capCustom ?? ''}
            onChange={(e) => set({ capCustom: e.target.value === '' ? null : Math.floor(Number(e.target.value)) })}
          />
        )}
        <p className="hint small">Counted over a rolling 24 hours. A local ceiling only, not Zoho's allowance.</p>

        <IntervalField settings={s} onChange={set} />

        <label className="check">
          <input type="checkbox" checked={s.windowEnabled} onChange={(e) => set({ windowEnabled: e.target.checked })} />
          Sending window
        </label>
        <div className={`window-row ${s.windowEnabled ? '' : 'disabled'}`}>
          <input
            type="time"
            aria-label="Window start"
            value={s.windowStart}
            disabled={!s.windowEnabled}
            onChange={(e) => set({ windowStart: e.target.value })}
          />
          <span>to</span>
          <input
            type="time"
            aria-label="Window end"
            value={s.windowEnd}
            disabled={!s.windowEnabled}
            onChange={(e) => set({ windowEnd: e.target.value })}
          />
        </div>
        <p className="hint small">Time zone: {timeZoneName()}</p>
      </div>
    </section>
  );
}
