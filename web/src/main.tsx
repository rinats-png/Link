import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/base.css';
import './styles/ui.css';
import './views';
import { connect } from './lib/ws';
import { useVault } from './store/vault';
import { useSettings } from './store/settings';
import { useChats } from './store/chats';
import { App } from './app/App';
import { Overlays } from './ui/overlays';
import { PanelHost } from './panels';
import { DiffHost } from './views/diff';

connect();
void useVault.getState().refresh();
void useSettings.getState().load().catch(() => undefined);
void useChats.getState().loadProviders().catch(() => undefined);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <PanelHost />
    <DiffHost />
    <Overlays />
  </StrictMode>,
);
