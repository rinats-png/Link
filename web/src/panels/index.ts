/**
 * Side panels: Verbrauch, Zeitpläne, Skills. Importing this file registers the commands and the chat action
 * "Später senden …" as a side effect; mount <PanelHost /> once (e.g. in App) to render the panel.
 */
import './register';

export { PanelHost } from './PanelHost';
export { usePanels, openPanel, closePanel } from './store';
export type { PanelKind } from './store';
