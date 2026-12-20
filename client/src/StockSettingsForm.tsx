import { useState, type FormEvent } from 'react';
import type { StockSettings, StockSettingsUpdate } from './StockPaperBook';

const fields = [
  {key: 'risk', label: 'Planned risk per trade', currency: true},
  {key: 'maxNotional', label: 'Maximum position size', currency: true},
  {key: 'maxOpen', label: 'Maximum open positions', currency: false},
] as const;
type Draft = Partial<Record<(typeof fields)[number]['key'], string> & {paused: boolean}>;

export function StockSettingsForm({ settings, saving, save }: {
  settings: StockSettings;
  saving: boolean;
  save: (update: StockSettingsUpdate) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<Draft>({});
  const [saved, setSaved] = useState(false);
  const paused = draft.paused ?? settings.paused;
  const update: StockSettingsUpdate = {};
  if (paused !== settings.paused) update.paused = paused;
  for (const {key} of fields) {
    const value = Number(draft[key] ?? settings.limits[key]);
    if (value !== settings.limits[key]) update[key] = value;
  }
  const dirty = Object.keys(update).length > 0;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (dirty && await save(update)) {
      setDraft({});
      setSaved(true);
    }
  }

  return <form className="stock-settings-form" onSubmit={event => void submit(event)} onChange={() => setSaved(false)}>
    <fieldset className="settings-overview-grid" disabled={saving}>
      <label className="settings-summary-card">
        <span>Auto entries</span>
        <select value={paused ? 'paused' : 'enabled'} onChange={event => setDraft(current => ({...current, paused: event.target.value === 'paused'}))}>
          <option value="enabled">Enabled</option>
          <option value="paused">Paused</option>
        </select>
      </label>
      {fields.map(({key, label, currency}) => <label className="settings-summary-card" key={key}>
        <span>{label}{currency && ' (INR)'}</span>
        <input type="number" required min={currency ? 0.01 : 1} step={currency ? 'any' : 1}
          max={Number.MAX_SAFE_INTEGER} value={draft[key] ?? settings.limits[key]}
          onChange={event => {
            const value = event.target.value;
            setDraft(current => ({...current, [key]: value}));
          }}/>
      </label>)}
    </fieldset>
    <div className="stock-settings-actions">
      <button className="button primary" type="submit" disabled={saving || !dirty}>{saving ? 'Saving…' : 'Save settings'}</button>
      {saved && !dirty && <span role="status">Settings saved.</span>}
    </div>
  </form>;
}
