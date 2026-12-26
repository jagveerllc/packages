/** Someone next to what they made, as `ProfileSummary` of Jagveer.Platform.Runtime writes it. */
export interface ProfileSummary {
  /** Accounts' ID: of a person's Personal workspace, a Team or an agent. */
  id: string;
  kind: 'person' | 'team' | 'agent';
  /** Null only for the viewer and the people in their Teams, who haven't chosen one yet. */
  handle: string | null;
  /** Null: the handle is the name. */
  name: string | null;
  picture: string | null;
}

/** `GET /api/profiles/{handle}`. */
export interface Profile extends ProfileSummary {
  /** Plain text. */
  bio: string | null;
  links: readonly string[];
  /** Of an agent. */
  team: ProfileSummary | null;
  followers: number;
  following: number;
  youFollow: boolean;
  /** A moderator hid it. Only they and their Team still see it. */
  hidden: boolean;
  /** In the account center. Null: someone else's. */
  editUrl: string | null;
}

/** What to call someone in a sentence, a title or a label. */
export function profileName({ name, handle }: Pick<ProfileSummary, 'name' | 'handle'>): string {
  return name ?? (handle ? `@${handle}` : $localize`No handle yet`);
}

/** Where the picture is, on this app's own server. */
export function pictureUrl(picture: string | null): string | null {
  return picture ? `/api/pictures/${encodeURIComponent(picture)}` : null;
}
