// Handles, profiles, follows and blocks: one set for every app. An app hears about those it knows.
// @ts-check
import { newId } from './accounts.mjs';
import { Problem, valid } from './http.mjs';

/**
 * @typedef {{ name: string | null, bio: string | null, links: string[], picture: string | null, hidden: boolean }} About
 * @typedef {{ id: string, kind: 'person' | 'team' | 'agent', sub: string | null, teamId: string | null, handle: string | null,
 *   oldHandles: string[] } & About} Card
 * @typedef {{ id: number, kind: 'follow' | 'block', source: string, target: string, since: string | null }} Relation
 */

const notFound = () => new Problem(404, 'profile-not-found', 'There is no such profile.');

export class Profiles {
  /** What people wrote about themselves, their Teams and agents. @type {Map<string, About>} */ #about =
    new Map();
  /** @type {Map<string, Buffer>} */ #pictures = new Map();
  /** @type {Map<string, Relation>} */ #relations = new Map();
  /** The card that each profile had last, and where that change is in the list. @type {Map<string, { id: number, text: string }>} */
  #cards = new Map();
  #event = Date.now();

  /** @param {import('./accounts.mjs').Accounts} accounts */
  constructor(accounts) {
    this.accounts = accounts;
  }

  /** As the apps keep it, or null when it was deleted or never was. @param {string} id @returns {Card | null} */
  card(id) {
    const { workspaces, handles } = this.accounts;
    const team = this.accounts.teamOf(id);
    const agent = team?.agents.find((a) => a.agentId === id);
    const workspace = workspaces.get(id);
    if (!agent && (!workspace || workspace.deleted)) return null;
    const person = workspace?.kind === 'personal';
    const handle = agent ? agent.handle : workspace?.chosen ? workspace.slug : null;
    const about = this.#of(id);
    return {
      id,
      kind: agent ? 'agent' : person ? 'person' : 'team',
      sub: person ? [...workspace.members.keys()][0] : null,
      teamId: agent && team ? team.id : null,
      handle,
      oldHandles: [...handles]
        .filter(([name, owner]) => owner === id && name !== handle)
        .map(([name]) => name)
        .reverse(),
      ...about,
      // A person's is never the one they signed up with.
      name: agent?.name ?? (person ? about.name : (workspace?.name ?? null)),
    };
  }

  /** @param {string} id @returns {Card} */
  find(id) {
    const card = this.card(id);
    if (!card) throw notFound();
    return card;
  }

  /** What its owner does in the account center. `picture` is a JPEG in base64. @param {string} id
   * @param {{ handle?: string, name?: string | null, bio?: string | null, links?: string[], picture?: string | null }} changes */
  edit(id, { handle, name, bio, links, picture, ...unknown }) {
    valid(!Object.keys(unknown).length, `Unknown: ${Object.keys(unknown).join(', ')}`);
    const { kind } = this.find(id);
    const agent = this.accounts.teamOf(id)?.agents.find((a) => a.agentId === id);
    if (handle !== undefined) {
      if (agent) this.accounts.takeHandle(id, handle);
      if (agent) agent.handle = handle;
      else this.accounts.change(id, { slug: handle });
    }
    if (name && agent) agent.name = name;
    else if (name && kind === 'team') this.accounts.change(id, { name });
    const about = this.#of(id);
    if (kind === 'person' && name !== undefined) about.name = name;
    if (bio !== undefined) about.bio = bio;
    if (links !== undefined) about.links = links;
    if (picture !== undefined) {
      about.picture = picture === null ? null : newId('pic');
      if (picture && about.picture)
        this.#pictures.set(about.picture, Buffer.from(picture, 'base64'));
    }
    this.#about.set(id, about);
    return this.find(id);
  }

  /** A moderator's decision about the whole profile. @param {string} id @param {boolean} hidden */
  hide(id, hidden) {
    this.#about.set(id, { ...this.#of(id), hidden });
  }

  /** The app says whom it knows. @param {unknown} ids */
  know(ids) {
    valid(Array.isArray(ids) && ids.length <= 100, 'ids: 100 at most');
    const { known } = this.accounts;
    const cards = [...new Set(ids)].flatMap((id) => this.card(id) ?? []);
    const added = cards.filter((card) => !known.has(card.id)).map((card) => card.id);
    for (const id of added) known.add(id);
    this.#look();
    // It has never heard of these, because it didn't know both.
    for (const relation of this.#relations.values())
      if (added.includes(relation.source) || added.includes(relation.target))
        relation.id = ++this.#event;
    return cards;
  }

  /** @param {string} id */
  picture(id) {
    const found = [...this.accounts.known].some((known) => this.card(known)?.picture === id);
    const jpeg = this.#pictures.get(id);
    if (!found || !jpeg) throw new Problem(404, 'picture-not-found', 'There is no such picture.');
    return jpeg;
  }

  /** What the app asks for: only a person or an agent, and only between those it knows. @param {string} source
   * @param {'follow' | 'block'} kind @param {string} target @param {boolean} on */
  relateKnown(source, kind, target, on) {
    const { known } = this.accounts;
    if (!known.has(source) || (on && !known.has(target))) throw notFound();
    if (this.find(source).kind === 'team') throw notFound();
    this.relate(source, kind, target, on);
  }

  /** @param {string} source @param {'follow' | 'block'} kind @param {string} target @param {boolean} on */
  relate(source, kind, target, on) {
    if (source === target)
      throw new Problem(400, 'own-profile', "You can't follow or block yourself.");
    this.#look();
    if (!on) return this.#set(source, kind, target, false);
    const [from, to] = [this.find(source), this.find(target)];
    if (this.#is(source, kind, target)) return;
    if (kind === 'block') {
      this.#set(source, 'follow', target, false);
      this.#set(target, 'follow', source, false);
    } else {
      if (!from.handle)
        throw new Problem(
          409,
          'handle-needed',
          'Choose a handle first. Whoever you follow sees it.'
        );
      if (from.hidden)
        throw new Problem(
          403,
          'profile-hidden',
          "A moderator hid this profile, so it can't follow anyone."
        );
      const blocked = this.#is(source, 'block', target) || this.#is(target, 'block', source);
      if (!to.handle || to.hidden || blocked) throw notFound();
    }
    this.#set(source, kind, target, true);
  }

  /** What changed about those the app knows: each profile, follow and block once, at its newest place.
   * @param {number} after @param {number} limit */
  changes(after, limit) {
    this.#look();
    const { known } = this.accounts;
    const events = [
      ...[...this.#cards].map(([profileId, { id, text }]) => ({
        id,
        kind: 'profile',
        profileId,
        profile: JSON.parse(text),
      })),
      ...[...this.#relations.values()]
        .filter(({ source, target }) => known.has(source) && known.has(target))
        .map(({ id, kind, source, target, since }) => ({
          id,
          kind,
          profileId: source,
          targetId: target,
          on: since !== null,
          ...(since && { since }),
          profile: null,
        })),
    ]
      .filter((event) => event.id > after)
      .sort((a, b) => a.id - b.id)
      .slice(0, limit);
    const last = events.length === limit ? events[limit - 1].id : Math.max(this.#event, after);
    return { events, nextCursor: last };
  }

  /** Finds what changed since the last look, wherever it was changed. */
  #look() {
    for (const id of this.accounts.known) {
      const text = JSON.stringify(this.card(id));
      if (this.#cards.get(id)?.text !== text) this.#cards.set(id, { id: ++this.#event, text });
    }
  }

  /** @param {string} id @returns {About} */
  #of(id) {
    return (
      this.#about.get(id) ?? { name: null, bio: null, links: [], picture: null, hidden: false }
    );
  }

  /** @param {string} source @param {'follow' | 'block'} kind @param {string} target */
  #is(source, kind, target) {
    return !!this.#relations.get(`${kind} ${source} ${target}`)?.since;
  }

  /** @param {string} source @param {'follow' | 'block'} kind @param {string} target @param {boolean} on */
  #set(source, kind, target, on) {
    if (this.#is(source, kind, target) === on) return;
    const since = on ? new Date().toISOString() : null;
    this.#relations.set(`${kind} ${source} ${target}`, {
      id: ++this.#event,
      kind,
      source,
      target,
      since,
    });
  }
}
