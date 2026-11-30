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
import { ErrorBoundary } from './ui/ErrorBoundary';
import { PanelHost } from './panels';
import { DiffHost } from './views/diff';
import { PRODUCT_NAME } from './lib/product';

connect();
void useVault.getState().refresh();
void useSettings.getState().load().catch(() => undefined);
void useChats.getState().loadProviders().catch(() => undefined);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary title={`${PRODUCT_NAME} konnte nicht angezeigt werden`}>
      <App />
    </ErrorBoundary>
    {/* Hosts above the app: if one fails, the app stays usable (the error is in the console). */}
    <ErrorBoundary silent>
      <PanelHost />
    </ErrorBoundary>
    <ErrorBoundary silent>
      <DiffHost />
    </ErrorBoundary>
    <ErrorBoundary silent>
      <Overlays />
    </ErrorBoundary>
  </StrictMode>,
);
