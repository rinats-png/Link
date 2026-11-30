import { useEffect, useState } from 'react';
import { ChevronLeft, Plus } from 'lucide-react';
import type { Skill } from '@shared/types';
import { api } from '../lib/api';
import { toast } from '../ui/overlays';

const CLAUDE = 'claude:';
const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

type Editing = { skill: Skill; isNew: boolean } | null;

export function SkillsPanel({ title }: { title: string }) {
  const [skills, setSkills] = useState<Skill[] | null>(null);
  const [editing, setEditing] = useState<Editing>(null);

  const load = () => api.skills.list().then(setSkills).catch((e: Error) => (toast(e.message), setSkills((s) => s ?? [])));
  useEffect(() => {
    void load();
  }, []);

  const own = (skills ?? []).filter((s) => !s.name.startsWith(CLAUDE));
  const fromClaude = (skills ?? []).filter((s) => s.name.startsWith(CLAUDE));

  if (editing)
    return (
      <SkillEditor
        key={editing.skill.name || 'new'}
        editing={editing}
        onBack={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          void load();
        }}
        onReload={() => void load()}
      />
    );

  return (
    <>
      <header className="panel-head">
        <h2>{title}</h2>
        <button className="btn primary sm" onClick={() => setEditing({ skill: { name: '', description: '', instructions: '' }, isNew: true })}>
          <Plus size={14} strokeWidth={1.75} />
          Neuer Skill
        </button>
      </header>
      <div className="panel-body">
        <p className="panel-note">
          In jedem Chat mit <code>/</code> und dem Namen anhängen.
        </p>
        <section>
          <h3 className="section-title">Eigene · {own.length}</h3>
          {skills && own.length === 0 ? <p className="panel-note">Noch keine eigenen Skills. Ein Skill ist eine Anweisung, die du immer wieder brauchst.</p> : null}
          <ul className="skill-list">
            {own.map((s) => (
              <li key={s.name}>
                <button className="row row-btn skill-row" data-testid="skill-row" onClick={() => setEditing({ skill: s, isNew: false })}>
                  <span className="skill-name">
                    <span className="muted">/</span>
                    {s.name}
                  </span>
                  <span className="skill-desc">{s.description || 'Ohne Beschreibung'}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        {fromClaude.length ? (
          <section>
            <h3 className="section-title">Claude Code · {fromClaude.length}</h3>
            <p className="panel-hint">Aus Claude Code, nur lesbar.</p>
            <ul className="skill-list">
              {fromClaude.map((s) => (
                <li key={s.name}>
                  <button className="row row-btn skill-row" data-testid="skill-row-claude" onClick={() => setEditing({ skill: s, isNew: false })}>
                    <span className="skill-name">
                      <span className="muted">/</span>
                      {s.name}
                    </span>
                    <span className="skill-desc">{s.description || 'Ohne Beschreibung'}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </>
  );
}

function SkillEditor({ editing, onBack, onSaved, onReload }: { editing: NonNullable<Editing>; onBack: () => void; onSaved: () => void; onReload: () => void }) {
  const { skill, isNew } = editing;
  const readOnly = skill.name.startsWith(CLAUDE);
  const [name, setName] = useState(skill.name);
  const [description, setDescription] = useState(skill.description);
  const [instructions, setInstructions] = useState(skill.instructions);
  const [busy, setBusy] = useState(false);

  const nameOk = NAME_RE.test(name) && name.length <= 40;
  const ready = !readOnly && nameOk && instructions.trim().length > 0 && !busy;

  const save = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      await api.skills.save({ name, description: description.trim(), instructions });
      toast(`Skill /${name} gespeichert`);
      onSaved();
    } catch (e) {
      toast((e as Error).message);
      setBusy(false);
    }
  };

  const remove = async () => {
    try {
      await api.skills.remove(skill.name);
    } catch (e) {
      toast((e as Error).message);
      return;
    }
    onSaved();
    toast(`Skill /${skill.name} gelöscht`, {
      action: { label: 'Rückgängig', onSelect: () => void api.skills.save(skill).then(onReload).catch((e: Error) => toast(e.message)) },
    });
  };

  return (
    <>
      <header className="panel-head">
        <button className="btn ghost sm" onClick={onBack}>
          <ChevronLeft size={14} strokeWidth={1.75} />
          Alle Skills
        </button>
        {readOnly ? null : (
          <button className="btn primary sm" disabled={!ready} onClick={() => void save()}>
            Speichern
          </button>
        )}
      </header>
      <div className="panel-body skill-edit">
        {readOnly ? <p className="panel-hint">Aus Claude Code, nur lesbar.</p> : null}
        <div className="field">
          <label htmlFor="skill-name">Name</label>
          <input
            id="skill-name"
            className="input"
            value={name}
            readOnly={readOnly || !isNew}
            autoFocus={isNew}
            placeholder="code-review"
            spellCheck={false}
            onChange={(e) => setName(e.target.value.toLowerCase().replace(/\s+/g, '-'))}
          />
          {isNew && name && !nameOk ? <span className="hint bad">Kleinbuchstaben, Ziffern und Bindestriche, höchstens 40 Zeichen.</span> : null}
        </div>
        <div className="field">
          <label htmlFor="skill-desc">Beschreibung</label>
          <input id="skill-desc" className="input" value={description} readOnly={readOnly} placeholder="Wofür ist der Skill gut?" onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="field grow">
          <label htmlFor="skill-text">Anweisungen</label>
          <textarea id="skill-text" className="input" value={instructions} readOnly={readOnly} placeholder="Was soll die KI tun, wenn du den Skill anhängst?" onChange={(e) => setInstructions(e.target.value)} />
        </div>
        {!isNew && !readOnly ? (
          <div className="form-actions">
            <button className="btn danger sm" onClick={() => void remove()}>
              Löschen
            </button>
          </div>
        ) : null}
      </div>
    </>
  );
}
