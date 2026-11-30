// Dev/E2E only: the full app plus the change view, mounted separately until <DiffHost /> lives in App.
import { createRoot } from 'react-dom/client';
import '../../main';
import { DiffHost } from './index';

createRoot(document.getElementById('diff-root')!).render(<DiffHost />);
