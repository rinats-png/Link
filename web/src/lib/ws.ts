import type { ServerEvent } from '@shared/types';
import { wsUrl } from './api';

/** Single shared connection to `/ws` that reconnects on its own. Every (re)connect delivers `hello`. */

type Handler = (event: ServerEvent) => void;
type StatusHandler = (connected: boolean) => void;

const handlers = new Set<Handler>();
const statusHandlers = new Set<StatusHandler>();
let socket: WebSocket | null = null;
let retry = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let connected = false;

function setConnected(v: boolean) {
  if (connected === v) return;
  connected = v;
  for (const h of statusHandlers) h(v);
}

export function connect(): void {
  if (socket && socket.readyState <= WebSocket.OPEN) return;
  clearTimeout(timer);
  const ws = new WebSocket(wsUrl('/ws'));
  socket = ws;
  ws.onopen = () => {
    retry = 0;
    setConnected(true);
  };
  ws.onmessage = (msg) => {
    let event: ServerEvent;
    try {
      event = JSON.parse(String(msg.data)) as ServerEvent;
    } catch {
      return;
    }
    for (const h of handlers) {
      try {
        h(event);
      } catch (err) {
        console.error('[ws] handler failed', err);
      }
    }
  };
  ws.onclose = () => {
    if (socket !== ws) return;
    socket = null;
    setConnected(false);
    const delay = Math.min(5000, 250 * 2 ** retry++);
    timer = setTimeout(connect, delay);
  };
  ws.onerror = () => ws.close();
}

/** Listen to all server events. Returns an unsubscribe function. */
export function subscribe(handler: Handler): () => void {
  handlers.add(handler);
  return () => handlers.delete(handler);
}

export function onConnectionChange(handler: StatusHandler): () => void {
  statusHandlers.add(handler);
  return () => statusHandlers.delete(handler);
}

export const isConnected = () => connected;
