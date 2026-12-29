import { useMemo, useState } from 'react';
import { join } from '@shared/paths';
import { DEFAULT_RULE, planRename, type RenameRule, renameSteps } from '@shared/rename';
import { get, refreshBoth, type Side, toast } from '../store';
import { Modal } from './Dialogs';

/** Shift+F2: one rule renames every selected file, with the result shown before anything changes. */
export function BulkRename({ side, dir, names, others }: { side: Side; dir: string; names: string[]; others: string[] }): JSX.Element {
  const [rule, setRule] = useState<RenameRule>(DEFAULT_RULE);
  const [busy, setBusy] = useState(false);
  const plan = useMemo(() => planRename(names, rule, others), [names, rule, others]);
  const change = plan.rows.filter((r) => r.from !== r.to).length;
  const bad = plan.rows.filter((r) => r.problem).length;
  const close = (): void => get().set({ dialog: null });
  const set = (patch: Partial<RenameRule>): void => setRule((r) => ({ ...r, ...patch }));
  const add = (token: string): void => set({ pattern: rule.pattern + token });

  const go = async (): Promise<void> => {
    if (busy || bad || plan.error || !change) return;
    setBusy(true);
    let done = 0;
    let failed = '';
    for (const [from, to] of renameSteps(plan.rows)) {
      failed = await window.api.rename(join(dir, from), join(dir, to));
      if (failed) break;
      done++;
    }
    close();
    get().setPanel(side, { selected: new Set() });
    await refreshBoth();
    toast(failed ? `Stopped after ${done} step${done === 1 ? '' : 's'}: ${failed}` : `Renamed ${change} file${change === 1 ? '' : 's'}.`);
  };

  return (
    <Modal title={`Rename ${names.length} items`} onClose={close} wide>
      <div className="bulk">
        <label className="field">
          <span>New name</span>
          <input autoFocus value={rule.pattern} spellCheck={false} aria-label="New name" onChange={(e) => set({ pattern: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && void go()} />
        </label>
        <div className="tokens">
          <button onClick={() => add('[N]')} title="The name as it is now, without the ending">[N] Name</button>
          <button onClick={() => add('[E]')} title="The ending, such as jpg">[E] Ending</button>
          <button onClick={() => add('[C]')} title="A number that counts up">[C] Counter</button>
          <label>
            Count from
            <input type="number" value={rule.start} aria-label="Count from" onChange={(e) => set({ start: Number(e.target.value) || 0 })} />
          </label>
          <label>
            Step
            <input type="number" min={1} value={rule.step} aria-label="Step" onChange={(e) => set({ step: Math.max(1, Number(e.target.value) || 1) })} />
          </label>
          <label>
            Digits
            <input type="number" min={1} max={9} value={rule.digits} aria-label="Digits" onChange={(e) => set({ digits: Math.min(9, Math.max(1, Number(e.target.value) || 1)) })} />
          </label>
        </div>
        <div className="bulk-row">
          <label className="field">
            <span>Find</span>
            <input value={rule.find} spellCheck={false} aria-label="Find" onChange={(e) => set({ find: e.target.value })} />
          </label>
          <label className="field">
            <span>Replace with</span>
            <input value={rule.replace} spellCheck={false} aria-label="Replace with" onChange={(e) => set({ replace: e.target.value })} />
          </label>
        </div>
        <div className="tokens">
          <label className="check">
            <input type="checkbox" checked={rule.matchCase} onChange={(e) => set({ matchCase: e.target.checked })} /> Match case
          </label>
          <label className="check" title="Use a regular expression in Find, and $1, $2 in Replace with">
            <input type="checkbox" checked={rule.regex} onChange={(e) => set({ regex: e.target.checked })} /> Regular expression
          </label>
          <label>
            Letters
            <select value={rule.letters} aria-label="Letters" onChange={(e) => set({ letters: e.target.value as RenameRule['letters'] })}>
              <option value="keep">Leave as they are</option>
              <option value="lower">all lower case</option>
              <option value="upper">ALL UPPER CASE</option>
              <option value="title">First Letter Of Each Word</option>
            </select>
          </label>
        </div>
        <div className="bulk-list" role="table" aria-label="Preview">
          {plan.rows.map((r) => (
            <div className={`bulk-item${r.problem ? ' bad' : r.from === r.to ? ' same' : ''}`} key={r.from} role="row" title={r.problem}>
              <span>{r.from}</span>
              <span className="arrow">→</span>
              <span>{r.to || '(empty)'}</span>
              {r.problem && <em>{r.problem}</em>}
            </div>
          ))}
        </div>
        <p className="note" role="status">
          {plan.error ?? (bad ? `${bad} name${bad === 1 ? '' : 's'} can't be used. Change the rule to fix ${bad === 1 ? 'it' : 'them'}.` : change ? `${change} of ${names.length} will be renamed.` : 'Nothing changes yet. Edit the new name, or fill in Find.')}
        </p>
      </div>
      <div className="buttons">
        <button onClick={close}>Cancel</button>
        <button className="primary" disabled={busy || !!bad || !!plan.error || !change} onClick={() => void go()}>
          Rename
        </button>
      </div>
    </Modal>
  );
}
