import type { Observable } from 'rxjs';

/** One of a few answers: a level of access such as "Can view", or who can open the item at all. */
export interface ShareOption {
  readonly id: string;
  readonly label: string;
  /** What it means, below the choice. Only for who can open the item. */
  readonly detail?: string;
}

/** A person or a group with access of their own. */
export interface ShareEntry {
  /** Of the share, for `setLevel` and `remove`. */
  readonly id: string;
  /** What the others call them: a name, or the address an invitation went to. */
  readonly name: string;
  /** Below the name: "Guest", "3 people", "Invited, not yet accepted". */
  readonly detail?: string | null;
  /** The `id` of a level. */
  readonly level: string;
  /** The levels they can have, where that isn't all of the source's. */
  readonly levels?: readonly ShareOption[];
  /** The level can't be changed, for example because it came with the link. */
  readonly fixed?: boolean;
  /** What removing them means, where it is more than losing access at once. */
  readonly removal?: string;
}

/** The link that gives access to who has it. */
export interface ShareLink {
  /** Absolute or a path of this app. Null when the server can't show it again. */
  readonly url: string | null;
  readonly level: string;
  readonly expiresAt: string | null;
  /** How many people opened it. */
  readonly opened?: number;
}

/** Who has access to one item. */
export interface Sharing {
  /** The person may change it. Without it, they only read. */
  readonly canManage: boolean;
  readonly entries: readonly ShareEntry[];
  /** The `id` of one of `audiences`. */
  readonly audience?: string;
  /** Null: the link is off. Left out: the item has none. */
  readonly link?: ShareLink | null;
  /** Below the list, such as "3 of 10 guests in this workspace." */
  readonly note?: string | null;
}

/** Someone the item could be shared with. */
export interface ShareCandidate {
  readonly id: string;
  readonly name: string;
  /** At the end of the line: "Guest", "Group, 3 people", "Send an invitation". */
  readonly detail?: string | null;
}

/** What `add` may answer. Any other answer is read as an empty one. */
export interface ShareAdded {
  /** Said instead of "Shared with …", for example why they got another level. */
  readonly note?: string;
  /** A link the person has to pass on themselves. It is shown once. */
  readonly link?: string;
}

/**
 * How the app shares one item: a request for each thing the dialog can do. What it doesn't have, it leaves out, and the
 * dialog doesn't show it. After each change the dialog calls `load` again. The dialog shows that `load` or `find` failed,
 * so they pass `inlineErrors()`. A change that fails shows its toast, and the dialog puts the control back.
 */
export interface ShareSource {
  /** The name of the item. */
  readonly title: string;
  /** Who can open it without a share, in one or two sentences. */
  readonly description?: string;
  /** The levels someone or the link can be given, the weakest first. With one or none, the dialog doesn't ask. */
  readonly levels?: readonly ShareOption[];
  /** The levels the link can give, where that isn't all of them. */
  readonly linkLevels?: readonly ShareOption[];
  load(): Observable<Sharing>;
  /**
   * People and groups for what the person typed, from three characters on. An item that isn't shared with single people
   * has none of the four.
   */
  find?(query: string): Observable<readonly ShareCandidate[]>;
  add?(candidate: ShareCandidate, level: string): Observable<ShareAdded | unknown>;
  setLevel?(entry: ShareEntry, level: string): Observable<unknown>;
  remove?(entry: ShareEntry): Observable<unknown>;
  /** Who can open the item at all: everyone in the workspace, only the people named, anyone. */
  readonly audiences?: readonly ShareOption[];
  setAudience?(audience: string): Observable<unknown>;
  /** Turns the link on, changes it, makes a new one (`renew`), or turns it off (null). */
  setLink?(link: ShareLinkChange | null): Observable<unknown>;
}

export interface ShareLinkChange {
  readonly level: string;
  readonly expiresAt: string | null;
  /** The old link stops working. */
  readonly renew?: boolean;
}
