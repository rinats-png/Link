import { Bus } from './bus';
import type { Config } from './config';
import { Hub } from './hub';
import { ProjectStore } from './vault/projects';
import { SettingsStore } from './vault/settings';
import { Vault } from './vault/vault';

/**
 * What every server module gets. Modules (agents, flows, cards, term) receive this in their
 * `register*` function and must not import each other — use `bus` for cross-module events.
 */
export interface ServerContext {
  config: Config;
  vault: Vault;
  /** Broadcast ServerEvents to all browser clients. */
  hub: Hub;
  projects: ProjectStore;
  settings: SettingsStore;
  /** Server-internal events (see BusEvents in bus.ts). */
  bus: Bus;
}

export async function createContext(config: Config): Promise<ServerContext> {
  const bus = new Bus();
  const hub = new Hub(config.version);
  const settings = new SettingsStore(config.appDir);
  await settings.load();
  const projects = new ProjectStore(config.appDir, config.root);
  await projects.load();
  const vault = new Vault({ root: config.root, appDir: config.appDir, bus, settings: () => settings.get() });
  return { config, vault, hub, projects, settings, bus };
}
