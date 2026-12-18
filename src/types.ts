export type TicketStatus = 'new' | 'in_progress' | 'closed';
export type AuthorRole = 'user' | 'admin' | 'system';
export type CommentKind = 'message' | 'resolution' | 'status';
export type Platform = 'max' | 'telegram';

export interface IdentityRow {
  user_id: number;
  platform: Platform;
  external_id: string;
}

export interface UserRow {
  user_id: number;
  name: string;
  username: string | null;
  is_admin: number;
  created_at: number;
  last_seen_at: number;
}

export interface TicketRow {
  id: number;
  user_id: number;
  user_name: string;
  user_username: string | null;
  cabinet: string;
  problem: string;
  contact_phone: string | null;
  status: TicketStatus;
  assignee_id: number | null;
  assignee_name: string | null;
  created_at: number;
  updated_at: number;
  taken_at: number | null;
  closed_at: number | null;
  closed_by_id: number | null;
  closed_by_name: string | null;
  close_reason: string | null;
}

export interface CommentRow {
  id: number;
  ticket_id: number;
  author_id: number | null;
  author_name: string;
  role: AuthorRole;
  kind: CommentKind;
  text: string;
  created_at: number;
}

export interface AttachmentRow {
  id: number;
  ticket_id: number;
  comment_id: number | null;
  file_path: string;
  mime: string;
  size: number;
  max_token: string | null;
  telegram_file_id: string | null;
  created_at: number;
}

export interface EventRow {
  id: number;
  ticket_id: number;
  type: string;
  actor_id: number | null;
  actor_name: string;
  details: string;
  created_at: number;
}

export interface StateRow {
  user_id: number;
  state: string;
  ticket_id: number | null;
  data: string;
  updated_at: number;
}

export interface TicketPhoto {
  id: number;
  mime: string;
  size: number;
}

export interface TicketListItem extends TicketRow {
  photo_count: number;
  cover_photo_id: number | null;
  last_comment: string | null;
}

export interface TicketDetail extends TicketRow {
  photos: AttachmentRow[];
  comments: CommentRow[];
  comment_photos: Record<number, AttachmentRow[]>;
  events: EventRow[];
  author_identity: IdentityRow | null;
}

export interface DashboardStats {
  newCount: number;
  inProgressCount: number;
  closedToday: number;
  activeCount: number;
  avgResolutionMs: number | null;
  oldestWaitingMs: number | null;
}

export const STATUS_META: Record<TicketStatus, { label: string; emoji: string; color: string }> = {
  new: { label: 'Новая', emoji: '🟡', color: '#f5b83d' },
  in_progress: { label: 'В работе', emoji: '🔵', color: '#4d9fff' },
  closed: { label: 'Закрыта', emoji: '🟢', color: '#3ddc97' },
};

export const ROLE_LABEL: Record<AuthorRole, string> = {
  user: 'Автор',
  admin: 'ИТ-отдел',
  system: 'Система',
};
