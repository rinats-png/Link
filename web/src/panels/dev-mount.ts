import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import './index';
import { PanelHost } from './PanelHost';

/** Test helper: mounts <PanelHost /> into its own root when the app has not mounted it yet. */
export function mountPanelHost(): void {
  if (document.querySelector('[data-panel-mounted]')) return;
  const el = document.createElement('div');
  el.dataset.panelMounted = '1';
  document.body.append(el);
  createRoot(el).render(createElement(PanelHost));
}
