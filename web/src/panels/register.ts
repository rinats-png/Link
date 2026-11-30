import { createElement } from 'react';
import { Clock } from 'lucide-react';
import { registerCommand } from '../lib/commands';
import { registerEntryActions } from '../views/actions';
import { openPanel } from './store';

registerCommand({ id: 'panel.usage', title: 'Verbrauch zeigen', group: 'Ansicht', keywords: 'kosten tokens zahlen statistik', run: () => openPanel('usage') });
registerCommand({ id: 'panel.schedules', title: 'Zeitpläne zeigen', group: 'Ansicht', keywords: 'später senden wiederholen geplant', run: () => openPanel('schedules') });
registerCommand({ id: 'panel.skills', title: 'Skills verwalten', group: 'Ansicht', keywords: 'anweisungen vorlagen slash', run: () => openPanel('skills') });

registerEntryActions('chat', (path) => [
  { label: 'Später senden …', icon: createElement(Clock, { size: 14, strokeWidth: 1.75 }), onSelect: () => openPanel('schedules', { target: path }) },
]);
