import { useEffect, useRef, useState } from 'react';
import { stripInvalid } from './entryOps';

/**
 * Text field that replaces a name in place. Enter or leaving the field commits, Esc cancels.
 * Characters a file name cannot contain are dropped quietly (the field only flashes).
 * `onCommit` resolves to false when it could not apply the name — then the field stays for another try.
 */
export function InlineRename({
  initial,
  className = 'tree-rename',
  onCommit,
  onCancel,
}: {
  initial: string;
  className?: string;
  onCommit(value: string): Promise<boolean> | boolean;
  onCancel(): void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const commit = async (viaBlur: boolean) => {
    if (done.current) return;
    done.current = true;
    const ok = await onCommit(ref.current?.value ?? initial);
    if (!ok) {
      if (viaBlur) onCancel();
      else {
        done.current = false;
        ref.current?.focus();
      }
    }
  };

  return (
    <input
      ref={ref}
      className={`${className}${flash ? ' is-invalid' : ''}`}
      defaultValue={initial}
      aria-label="Neuer Name"
      spellCheck={false}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onDragStart={(e) => e.preventDefault()}
      onChange={(e) => {
        const clean = stripInvalid(e.currentTarget.value);
        if (clean !== e.currentTarget.value) {
          e.currentTarget.value = clean;
          setFlash(true);
          setTimeout(() => setFlash(false), 400);
        }
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          void commit(false);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          done.current = true;
          onCancel();
        }
      }}
      onBlur={() => void commit(true)}
    />
  );
}
