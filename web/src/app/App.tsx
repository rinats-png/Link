import { useEffect } from 'react';
import { Sidebar } from './Sidebar';
import { Workspace } from './Workspace';
import { Palette } from './Palette';
import { SettingsDialog } from './SettingsDialog';
import { LinkProjectDialog } from './LinkProjectDialog';
import { installShortcuts, registerShellCommands } from './shortcuts';
import { registerShellHandlers, useAttention } from './effects';
import { useShell } from './shell';
import { Dock } from '../dock';
import { MobileShell } from '../remote/MobileShell';
import { registerRemoteCommands } from '../remote';
import { useIsMobile } from '../remote/useMobile';
import './app.css';

registerShellCommands();
registerShellHandlers();
registerRemoteCommands();
installShortcuts();

/**
 * Shell layout: sidebar | tab bar + workspace, plus the dialogs the shell owns.
 * Up to 760 px wide (a phone) it is a single column instead: home list, or one open file (remote/MobileShell).
 */
export function App() {
  useAttention();
  const open = useShell((s) => s.sidebarOpen);
  const width = useShell((s) => s.sidebarWidth);
  const mobile = useIsMobile();
  useEffect(() => {
    document.documentElement.classList.toggle('is-mobile', mobile);
    return () => document.documentElement.classList.remove('is-mobile');
  }, [mobile]);
  if (mobile)
    return (
      <>
        <MobileShell />
        <Palette />
        <SettingsDialog />
        <LinkProjectDialog />
      </>
    );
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
