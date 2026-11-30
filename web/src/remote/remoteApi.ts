import type { RemoteInfo } from '@shared/types';
import { api, ApiError } from '../lib/api';

/** What `GET /api/remote` returns on this computer: the contract's RemoteInfo plus what only the computer itself gets. */
export interface RemoteDevice {
  id: string;
  name: string;
  created: number;
  lastSeen: number;
}
export interface RemoteInfoPlus extends RemoteInfo {
  codeExpiresAt?: number;
  devices?: RemoteDevice[];
  problems?: string[];
}

export const getRemote = () => api.remote.get() as Promise<RemoteInfoPlus>;
export const setRemote = (enabled: boolean) => api.remote.set(enabled) as Promise<RemoteInfoPlus>;

export async function unpairDevice(id: string): Promise<RemoteInfoPlus> {
  const res = await fetch(`/api/remote/device?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
  const body = (await res.json().catch(() => ({}))) as RemoteInfoPlus & { error?: string };
  if (!res.ok) throw new ApiError(res.status, body.error ?? res.statusText, body);
  return body;
}
