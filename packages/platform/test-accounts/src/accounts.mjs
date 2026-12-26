// People, their workspaces and plans, kept in memory: the rules of Accounts that an app can notice.
// @ts-check
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Problem, valid } from './http.mjs';

export const ROLES = ['owner', 'admin', 'member', 'viewer'];
export const TIERS = ['free', 'pro', 'team', 'enterprise'];
// A few of those that Accounts keeps for itself.
const RESERVED = ['admin', 'moderator', 'official', 'support'];
/** @param {string} prefix */
export const newId = (prefix) => `${prefix}_${randomBytes(16).toString('hex').slice(0, 26)}`;

/**
 * @typedef {{ sub: string, username: string, name: string, email: string, emailVerified: boolean, ready: boolean, activity: boolean,
 *   digest: 'daily' | 'weekly' | null }} Person
 * @typedef {{ agentId: string, agentRef: string, name: string, handle: string | null, role: string, createdAt: string }} Agent
 * @typedef {{ id: string, slug: string, chosen: boolean, name: string, kind: 'personal' | 'team', v: number, deleted: boolean,
 *   members: Map<string, string>, agents: Agent[], included: boolean, tier: string, features: string[],
 *   limits: Record<string, number | null>, seats: number | null, paidThrough: string | null, validUntil: string | null,
 *   suspended: boolean, usage: number | null }} Workspace
 * @typedef {{ id: number, sub: string, kind: 'account_deleted', deletedAt: string }} Deletion
 * @typedef {{ id: number, workspaceId: string, product: string, kind: 'serving_lost', effectiveAt: string }} Loss
 */

export class Accounts {
  /** @type {Map<string, Person>} */ people = new Map();
  /** @type {Map<string, Workspace>} */ workspaces = new Map();
  /** @type {Deletion[]} */ deletions = [];
  /** What people decided for themselves, by their `sub`. @type {Map<string, Map<string, unknown>>} */ settings =
    new Map();
  /** @type {Loss[]} */ losses = [];
  /** Every handle that people, Teams and agents ever had, the newest last, with whose it is. @type {Map<string, string>} */
  handles = new Map();
  /** The profiles that the app knows: it said so, or they signed in. After a restart here an app still has its copy of
   * someone and doesn't say so again. @type {Set<string>} */
  known = new Set();
  // Feeds keep counting across restarts, because an app keeps its cursor in its database.
  #event = Date.now();

  /** @param {{ app: string, features: string[], limits: Record<string, number | null> }} settings */
  constructor({ app, features, limits }) {
    this.app = app;
    this.plan = { features, limits };
  }

  /** By subject or username. @param {string} who @returns {Person} */
  person(who) {
    const found = this.people.get(who) ?? [...this.people.values()].find((p) => p.username === who);
    if (!found) throw new Problem(404, 'account-not-found', 'Account not found');
    return found;
  }

  /** A new person with a Personal workspace. A known username answers the person it belongs to. A username has the same
   * subject and Personal workspace after a restart, so that an app's database still knows them. The username is the handle
   * too, unless there is another or, with null, none yet.
   * @param {Partial<Person> & { handle?: string | null }} person */
  addPerson({ sub, username, name, email, emailVerified, handle, ready } = {}) {
    username ??= `person-${randomBytes(4).toString('hex')}`;
    valid(
      /^[a-z0-9][a-z0-9._-]{0,38}$/.test(username),
      'username: lower-case letters, digits, dots, hyphens and underscores'
    );
    const known = [...this.people.values()].find((p) => p.username === username);
    if (known) return known;
    /** @type {Person} */
    const person = {
      sub:
        sub ??
        (this.deletions.some((d) => d.sub === `sub-${username}`)
          ? randomUUID()
          : `sub-${username}`),
      username,
      name: name ?? username[0].toUpperCase() + username.slice(1),
      email: email ?? `${username}@example.test`,
      emailVerified: emailVerified ?? true,
      ready: ready ?? true,
      activity: true,
      digest: null,
    };
    valid(!this.people.has(person.sub), 'sub: already in use');
    this.people.set(person.sub, person);
    this.#addWorkspace(
      {
        kind: 'personal',
        slug:
          handle ??
          (handle === null
            ? `personal-${randomBytes(3).toString('hex')}`
            : username.replace(/[._]/g, '-')),
        name: 'Personal',
        chosen: handle !== null,
      },
      [[person.sub, 'owner']],
      personalId(person.sub)
    );
    return person;
  }

  /** @param {{ name?: string, slug?: string, owner?: string, members?: Record<string, string> }} team */
  addTeam({ name, slug, owner, members = {} }) {
    valid(name && owner, 'name and owner are required');
    const people = [[owner, 'owner'], ...Object.entries(members)].map(([who, role]) => [
      this.person(who).sub,
      this.#role(role),
    ]);
    return this.#addWorkspace(
      { kind: 'team', name, slug: slug ?? name.toLowerCase().replace(/[^a-z0-9]+/g, '-') },
      /** @type {[string, string][]} */ (people)
    );
  }

  /** @param {{ kind: 'personal' | 'team', name: string, slug: string, chosen?: boolean }} what @param {[string, string][]} members @param {string} id */
  #addWorkspace({ kind, name, slug, chosen = true }, members, id = newId('ws')) {
    if (kind === 'personal')
      while (this.handles.has(slug)) slug = `${slug}-${randomBytes(2).toString('hex')}`;
    else if (this.handles.has(slug)) throw taken(slug);
    if (chosen) this.handles.set(slug, id);
    /** @type {Workspace} */
    const workspace = {
      id,
      slug,
      chosen,
      name,
      kind,
      v: 1,
      deleted: false,
      members: new Map(members),
      agents: [],
      included: true,
      tier: 'free',
      features: this.plan.features,
      limits: this.plan.limits,
      seats: null,
      paidThrough: null,
      validUntil: null,
      suspended: false,
      usage: null,
    };
    this.workspaces.set(workspace.id, workspace);
    return workspace;
  }

  /** @param {string} id @returns {Workspace} */
  workspace(id) {
    const found = this.workspaces.get(id);
    if (!found) throw new Problem(404, 'workspace-not-found', 'Workspace not found');
    return found;
  }

  /** The workspace unless it was deleted. @param {string} id */
  live(id) {
    const workspace = this.workspace(id);
    if (workspace.deleted) throw new Problem(404, 'workspace-not-found', 'Workspace not found');
    return workspace;
  }

  /** The Team of an agent. @param {string} agentId */
  teamOf(agentId) {
    return [...this.workspaces.values()].find((w) => w.agents.some((a) => a.agentId === agentId));
  }

  /** The ID of a profile: a workspace's or agent's, or a person's by subject or username. @param {string} who */
  profileId(who) {
    if (this.workspaces.has(who) || this.teamOf(who)) return who;
    return personalId(this.person(who).sub);
  }

  /** Keeps a handle for a workspace or agent, which the caller then gives it. One that was theirs before is free to them.
   * @param {string} id @param {string} handle */
  takeHandle(id, handle) {
    if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(handle))
      throw new Problem(
        400,
        'invalid-handle',
        "Handles are 3 to 40 lowercase letters, digits and hyphens, and don't start or end with a hyphen."
      );
    if (RESERVED.includes(handle))
      throw new Problem(400, 'handle-reserved', `"${handle}" is reserved. Choose another handle.`);
    if ((this.handles.get(handle) ?? id) !== id) throw taken(handle);
    this.handles.delete(handle);
    this.handles.set(handle, id);
  }

  /** A change of its name, address or plan raises `v`; memberships never do. @param {string} id @param {Partial<Workspace>} changes */
  change(id, changes) {
    const workspace = this.live(id);
    const allowed = [
      'name',
      'slug',
      'included',
      'tier',
      'features',
      'limits',
      'seats',
      'paidThrough',
      'validUntil',
      'suspended',
      'usage',
    ];
    const unknown = Object.keys(changes).filter((key) => !allowed.includes(key));
    valid(unknown.length === 0, `Unknown: ${unknown.join(', ')}`);
    valid(!changes.tier || TIERS.includes(changes.tier), `tier: one of ${TIERS.join(', ')}`);
    const served = this.canServe(workspace);
    if (changes.slug !== undefined) {
      this.takeHandle(id, changes.slug);
      workspace.chosen = true;
    }
    Object.assign(workspace, changes);
    if (Object.keys(changes).some((key) => key !== 'usage')) workspace.v++;
    if (served && !this.canServe(workspace)) this.#lose(workspace);
    return workspace;
  }

  /** @param {string} id @param {string} who @param {string | null} role null when they leave */
  setMember(id, who, role) {
    const workspace = this.live(id);
    const { sub } = this.person(who);
    if (workspace.kind !== 'team') throw new Problem(409, 'team-only', 'Only a Team has members');
    const next = new Map(workspace.members);
    if (role === null) next.delete(sub);
    else next.set(sub, this.#role(role));
    if (![...next.values()].includes('owner'))
      throw new Problem(409, 'last-owner', 'A Team needs an Owner');
    workspace.members = next;
    return workspace;
  }

  /** @param {string} id */
  deleteWorkspace(id) {
    const workspace = this.live(id);
    const served = this.canServe(workspace);
    Object.assign(workspace, { deleted: true, v: workspace.v + 1, agents: [], members: new Map() });
    if (served) this.#lose(workspace);
  }

  /** Deletes the Personal workspace and the Teams with no other person, as Accounts does. @param {string} who */
  deletePerson(who) {
    const { sub } = this.person(who);
    for (const workspace of this.workspaces.values()) {
      if (!workspace.members.has(sub)) continue;
      if (workspace.members.size === 1) {
        this.deleteWorkspace(workspace.id);
        continue;
      }
      workspace.members.delete(sub);
      if (![...workspace.members.values()].includes('owner'))
        workspace.members.set([...workspace.members.keys()][0], 'owner');
    }
    this.people.delete(sub);
    this.settings.delete(sub);
    this.deletions.push({
      id: ++this.#event,
      sub,
      kind: 'account_deleted',
      deletedAt: new Date().toISOString(),
    });
  }

  /** The person's `workspaces` claim: Personal first, then by name, 50 at most. @param {string} sub */
  claim(sub) {
    return [...this.workspaces.values()]
      .filter((w) => !w.deleted && w.members.has(sub))
      .sort(
        (a, b) =>
          a.kind.localeCompare(b.kind) || a.name.toLowerCase().localeCompare(b.name.toLowerCase())
      )
      .slice(0, 50)
      .map((w) => this.entry(w, sub));
  }

  /** @param {Workspace} w @param {string} sub */
  entry(w, sub) {
    return {
      id: w.id,
      slug: w.slug,
      name: w.name,
      kind: w.kind,
      role: w.members.get(sub),
      v: w.v,
      products: w.included
        ? {
            [this.app]: {
              tier: w.tier,
              features: [...w.features].sort(),
              ...this.#limits(w),
            },
          }
        : {},
    };
  }

  /** What `/v1/workspaces` says about it. @param {Workspace} w */
  state(w) {
    const open = !w.deleted && w.included;
    const { limits, unlimited } = this.#limits(w);
    return {
      workspaceId: w.id,
      slug: w.slug,
      name: w.name,
      kind: w.kind,
      deleted: w.deleted,
      v: w.v,
      tier: w.deleted ? 'free' : w.included ? w.tier : null,
      features: open ? [...w.features].sort() : [],
      limits: open ? limits : {},
      ...(open && { unlimited }),
      paidThrough: open ? w.paidThrough : null,
      validUntil: open ? w.validUntil : null,
      agents: w.agents,
      ...this.counts(w),
      checkedAt: new Date().toISOString(),
    };
  }

  /** Member agents take a seat, every agent counts as a member. @param {Workspace} w */
  counts(w) {
    const billable = [...w.members.values(), ...w.agents.map((a) => a.role)].filter(
      (role) => role !== 'viewer'
    ).length;
    return {
      seats: { used: billable, max: w.deleted ? null : w.seats },
      members: {
        count: w.members.size + w.agents.length,
        max: w.deleted ? null : w.kind === 'personal' ? 1 : (w.limits['members'] ?? null),
      },
    };
  }

  /** Whether the workspace may publish and serve games now (Ayrport). @param {Workspace} w */
  canServe(w) {
    const now = Date.now();
    return (
      !w.deleted &&
      !w.suspended &&
      w.included &&
      w.features.includes('publish_games') &&
      [w.paidThrough, w.validUntil].every((end) => end === null || Date.parse(end) > now)
    );
  }

  /** A Personal workspace has exactly one person, so it has no members limit. @param {Workspace} w */
  #limits(w) {
    const all = Object.entries(w.limits)
      .filter(([name]) => w.kind !== 'personal' || name !== 'members')
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return {
      limits: Object.fromEntries(all.filter(([, max]) => max !== null)),
      unlimited: all.filter(([, max]) => max === null).map(([name]) => name),
    };
  }

  /** @param {Workspace} w */
  #lose(w) {
    this.losses.push({
      id: ++this.#event,
      workspaceId: w.id,
      product: this.app,
      kind: 'serving_lost',
      effectiveAt: new Date().toISOString(),
    });
  }

  /** @param {string} role */
  #role(role) {
    const value = String(role).toLowerCase();
    if (!ROLES.includes(value))
      throw new Problem(400, 'invalid-role', `role: one of ${ROLES.join(', ')}`);
    return value;
  }
}

/** The same after a restart. @param {string} sub */
const personalId = (sub) => `ws_${createHash('sha256').update(sub).digest('hex').slice(0, 26)}`;
/** @param {string} handle */
const taken = (handle) =>
  new Problem(409, 'handle-taken', `"${handle}" is taken. Choose another handle.`);
