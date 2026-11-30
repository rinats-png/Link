import { api } from '../lib/api';
import { firstReady, READINESS_LABEL, readiness } from '../lib/providers';
import { useChats } from '../store/chats';
import { useSettings } from '../store/settings';
import { useTabs } from '../store/tabs';
import { useVault } from '../store/vault';
import { markStep } from '../store/firstSteps';
import { useFlowUi } from '../canvas/flow/menus';
import { sizeFor } from '../canvas/ops';
import { revealInCanvas } from '../canvas/api';
import { toast } from '../ui/overlays';
import { createEntry, newProject } from './entryOps';
import { revealInSidebar } from './shell';

/** The ways in from the start view and the "Erste Schritte" list. Each ends where you can type right away. */

const errMsg = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** New chats use the default KI; if that one cannot answer, switch to one that can (and say so, with undo). */
async function readyDefault(): Promise<void> {
  await useChats.getState().loadProviders().catch(() => undefined);
  const providers = useChats.getState().providers;
  const settings = useSettings.getState();
  const def = settings.settings.defaultProvider;
  const current = providers.find((p) => p.id === def);
  if (!providers.length || current?.available) return;
  const pick = firstReady(providers, def);
  if (!pick) return;
  await settings.update({ defaultProvider: pick.id, defaultModel: '' });
  const why = current ? `${current.name} ist ${READINESS_LABEL[readiness(current)]}` : `„${def}“ gibt es hier nicht`;
  toast(`${why}, neue Chats nutzen jetzt ${pick.name}`, {
    action: { label: 'Rückgängig', onSelect: () => void useSettings.getState().update({ defaultProvider: def }).catch(() => undefined) },
  });
}

async function run(what: string, body: () => Promise<void>): Promise<void> {
  try {
    await readyDefault();
    await body();
  } catch (err) {
    toast(`${what} ging nicht: ${errMsg(err)}`);
  }
}

/** One chat in a tab, its input focused; with `task`, the chat is made and the task sent at once. */
export const startChat = (task?: string) =>
  run('Anlegen', async () => {
    const path = await createEntry('', 'chat'); // a chat in a tab focuses its input by itself
    if (path && task) useChats.getState().fillComposer(path, task, true);
  });

/** A folder with a canvas and two chats side by side; the first one's input focused. */
export const startSideBySide = () =>
  run('Anlegen', async () => {
    const vault = useVault.getState();
    const folder = (await vault.create('', 'folder', 'Nebeneinander')).path;
    const canvas = (await vault.create(folder, 'canvas', 'Nebeneinander')).path;
    const [w, h] = sizeFor('chat');
    const chats: string[] = [];
    for (const [i, name] of ['Agent A', 'Agent B'].entries()) {
      const chat = (await vault.create(folder, 'chat', name)).path;
      await api.canvas.place({ canvas, file: chat, x: i * (w + 60), y: 0, width: w, height: h });
      chats.push(chat);
    }
    revealInSidebar(canvas);
    useTabs.getState().open(canvas);
    markStep('canvas');
    useChats.getState().fillComposer(chats[0]!, '');
  });

/** The template "Zwei KIs im Wechsel" on a new canvas, its start field open. */
export const startPingPong = () =>
  run('Anlegen', async () => {
    const vault = useVault.getState();
    const folder = (await vault.create('', 'folder', 'Im Wechsel')).path;
    const canvas = (await vault.create(folder, 'canvas', 'Im Wechsel')).path;
    const { groupId } = await api.flows.fromTemplate(canvas, 'ping-pong', 0, 0);
    useFlowUi.setState({ start: { canvas, groupId } });
    revealInSidebar(canvas);
    useTabs.getState().open(canvas);
    revealInCanvas(canvas, groupId); // large enough to read, not "everything in view"
    markStep('connect');
  });

/** Name a project, then pick its working folder. */
export const startProject = () => void newProject();
