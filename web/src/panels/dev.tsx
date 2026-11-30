/** Stand-alone page for developing and testing the panels without the rest of the app (Vite dev server: /src/panels/dev.html). */
import { createRoot } from 'react-dom/client';
import '../styles/base.css';
import '../styles/ui.css';
import './index';
import { PanelHost } from './index';
import { connect } from '../lib/ws';
import { useVault } from '../store/vault';
import { Overlays } from '../ui/overlays';

const theme = new URLSearchParams(location.search).get('theme');
if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
connect();
void useVault.getState().refresh();

createRoot(document.getElementById('root')!).render(
  <>
    <div data-panel-mounted="1" />
    <PanelHost />
    <Overlays />
  </>,
);
