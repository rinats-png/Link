import { Sidebar } from './Sidebar';
import { Workspace } from './Workspace';
import { Palette } from './Palette';
import { SettingsDialog } from './SettingsDialog';
import { LinkProjectDialog } from './LinkProjectDialog';
import { installShortcuts, registerShellCommands } from './shortcuts';
import { registerShellHandlers, useAttention } from './effects';
import { useShell } from './shell';
import { Dock } from '../dock';
import './app.css';

registerShellCommands();
registerShellHandlers();
installShortcuts();

/** Shell layout: sidebar | tab bar + workspace, plus the dialogs the shell owns. */
export function App() {
  useAttention();
  const open = useShell((s) => s.sidebarOpen);
  const width = useShell((s) => s.sidebarWidth);
  return (
    <div className={`app${open ? '' : ' sidebar-hidden'}`} style={{ ['--sidebar-w' as string]: `${width}px` }}>
      <Sidebar />
      <Workspace />
      <Dock />
      <Palette />
      <SettingsDialog />
      <LinkProjectDialog />
    </div>
  );
}
