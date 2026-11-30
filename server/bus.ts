import { EventEmitter } from 'node:events';
import type { RunStatus, Settings, TurnUsage } from '@shared/types';

/**
 * Server-internal events. Modules talk through these instead of importing each other.
 * Add new events here (server-only; the client contract lives in shared/types.ts).
 */
export interface BusEvents {
  /** A file or folder was renamed/moved through the API (refs in canvas/focus are already rewritten). */
  'vault.moved': { from: string; to: string };
  /** A file or folder went to the trash. */
  'vault.deleted': { path: string; trashId: string };
  'vault.restored': { path: string; trashId: string };
  /**
   * An agent turn ended. Emitted by server/agents, consumed by server/flows.
   * `tag` = SendOptions.tag of the message, `queueId` = its queue id if it waited in chat.queue,
   * `error` = the error message of a failed turn (status 'error', or a stop caused by a shutdown).
   */
  'chat.finished': { path: string; messageId: string; status: RunStatus; text: string; workdir: string; usage?: TurnUsage; tag?: string; queueId?: string; error?: string };
  /** An agent turn got its slot and the provider is about to start (messageId = the assistant message). */
  'chat.started': { path: string; messageId: string; workdir: string; tag?: string; queueId?: string };
  /** Files changed on disk (debounced bundle from the vault watcher, the same paths as the WS event). */
  'vault.changed': { paths: string[] };
  'settings.changed': Settings;
}

export type BusEventName = keyof BusEvents;

export class Bus {
  private ee = new EventEmitter();

  constructor() {
    this.ee.setMaxListeners(100);
  }

  on<K extends BusEventName>(name: K, fn: (payload: BusEvents[K]) => void | Promise<void>): () => void {
    const wrapped = (payload: BusEvents[K]) => {
      Promise.resolve()
        .then(() => fn(payload))
        .catch((err) => console.error(`[bus] ${name} listener failed:`, err));
    };
    this.ee.on(name, wrapped);
    return () => this.ee.off(name, wrapped);
  }

  emit<K extends BusEventName>(name: K, payload: BusEvents[K]): void {
    this.ee.emit(name, payload);
  }
}
