import type { Skill } from '@shared/types';

/** Shipped with Tessera; written to `<vault>/.tessera/skills/` on first start. */
export const SEED_SKILLS: Skill[] = [
  {
    name: 'review',
    description: 'Gründliche Code-Prüfung: Fehler, Randfälle, Sicherheit, dann Verbesserungen.',
    instructions: `Prüfe den genannten Code gründlich, bevor du etwas änderst.

1. Lies erst alles Betroffene, auch die Aufrufer und die Tests.
2. Suche der Reihe nach nach Fehlern, nach Randfällen (leere Eingaben, Grenzwerte, Nebenläufigkeit, Fehlerpfade) und nach Sicherheitsproblemen (Eingaben, Pfade, Rechte, Geheimnisse).
3. Erst danach: Verbesserungen bei Lesbarkeit und Aufbau, nur wo sie echten Nutzen haben.

Nenne jeden Befund mit Datei und Zeile, einem Satz zur Ursache und einem konkreten Vorschlag.
Sortiere nach Gewicht: zuerst, was kaputt ist oder gefährlich werden kann.
Was du nicht prüfen konntest, sagst du ausdrücklich. Ändere nichts, wenn nicht ausdrücklich darum gebeten wird.`,
  },
  {
    name: 'erklaeren',
    description: 'Erst der Kern in zwei Sätzen, dann Schritt für Schritt mit einem Beispiel.',
    instructions: `Erkläre das Thema so, dass jemand ohne Vorwissen folgen kann.

Beginne mit dem Kern in zwei Sätzen: was es ist und wozu man es braucht.
Gehe dann Schritt für Schritt vor, jeder Schritt baut auf dem vorigen auf.
Zeige ein durchgehendes, kleines Beispiel und nimm es in jedem Schritt wieder auf.
Benutze normale Wörter; ein Fachbegriff wird beim ersten Mal in einem halben Satz erklärt.
Schließe mit einer Zeile, woran man erkennt, dass man es verstanden hat.`,
  },
  {
    name: 'modell-vergleich',
    description: 'Antwort mit offenen Annahmen und Unsicherheiten, damit sie neben anderen Modellen vergleichbar ist.',
    instructions: `Beantworte die Frage direkt und vollständig.

Damit deine Antwort neben denen anderer Modelle verglichen werden kann, gliedere sie so:
- Antwort: das Ergebnis in wenigen Sätzen.
- Annahmen: alles, was du voraussetzen musstest, weil die Frage es offen lässt.
- Unsicherheiten: wo du dir nicht sicher bist, und warum.
- Begründung: die wichtigsten Schritte, die zur Antwort führen.

Rate nicht stillschweigend. Wenn du etwas nicht weißt oder nicht prüfen kannst, schreibst du das hin.`,
  },
];
