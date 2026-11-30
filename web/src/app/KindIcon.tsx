import {
  AppWindow,
  File,
  FileText,
  Folder,
  FolderOpen,
  FolderGit2,
  Globe,
  Image,
  LayoutDashboard,
  Columns3,
  MessageSquare,
  type LucideIcon,
} from 'lucide-react';
import type { EntryKind } from '@shared/types';

const ICONS: Record<EntryKind, LucideIcon> = {
  folder: Folder,
  chat: MessageSquare,
  note: FileText,
  canvas: LayoutDashboard,
  card: AppWindow,
  focus: Columns3,
  web: Globe,
  image: Image,
  other: File,
};

export function KindIcon({ kind, open, project, size = 15 }: { kind: EntryKind; open?: boolean; project?: boolean; size?: number }) {
  const Icon = kind === 'folder' ? (project ? FolderGit2 : open ? FolderOpen : Folder) : ICONS[kind];
  return <Icon size={size} strokeWidth={1.75} aria-hidden className={`kind-icon kind-${kind}`} />;
}
