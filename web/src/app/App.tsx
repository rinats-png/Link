import { Sidebar } from './Sidebar';
import { Workspace } from './Workspace';
import './app.css';

/** Shell layout: sidebar | tab bar + workspace. */
export function App() {
  return (
    <div className="app">
      <Sidebar />
      <Workspace />
    </div>
  );
}
