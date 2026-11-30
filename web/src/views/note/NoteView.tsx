import type { ViewProps } from '../registry';
import { useFileText } from '../../store/vault';
import './note.css';

/** PLACEHOLDER — replaced by the notes module. A textarea that saves (debounced) to the .md file. */
export function NoteView({ path, mode }: ViewProps) {
  const { text, loaded, error, setText } = useFileText(path);
  if (error) return <div className="view-empty">{error}</div>;
  if (!loaded) return <div className="view-empty">Lädt …</div>;
  return (
    <div className={`note-view mode-${mode}`}>
      <textarea
        className="note-input"
        aria-label="Notiz"
        value={text}
        spellCheck
        placeholder="Schreib etwas …"
        onChange={(e) => setText(e.target.value)}
      />
    </div>
  );
}
