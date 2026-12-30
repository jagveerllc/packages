// What people sell through the app: listings, prices and what was bought. Nobody pays here: the test API says who bought what.
// @ts-check
import { randomUUID } from 'node:crypto';
import { Accounts } from './accounts.mjs';
import { Problem, valid } from './http.mjs';

/** What a sale here is worth, and the prices that are allowed. */
const POLICY = {
  basisPoints: 1000,
  minimumCents: 99,
  maximumCents: 19_999,
  payoutCents: 1000,
  holdDays: 21,
  refundDays: 14,
  revision: 1,
};
const STEPS = ['apply', 'review', 'attention', 'payouts', 'ready'];

/**
 * @typedef {{ resource: string, label: string, kind: string, amount: number, currency: string }} Offer
 * @typedef {{ id: string, resource: string, kind: string, state: string, label: string, amount: number, revision: number,
 *   version: string, rating: string | null, artifactType: string, reason: string | null, seller: string, workspaceId: string,
 *   approved: { version: string, label: string, rating: string | null } | null }} Listing
 */

export class Market {
  /** What the operator sells. @type {Offer[]} */ offers = [];
  /** What people sell, by resource and kind. @type {Map<string, Listing>} */ listings = new Map();
  /** Who bought what, as `sub resource`, the latest last. @type {Set<string>} */ purchases =
    new Set();
  /** What a seller still has to do, by subject. Without an entry it is nothing. @type {Map<string, string>} */ #steps =
    new Map();

  /** @param {Accounts} accounts */
  constructor(accounts) {
    this.accounts = accounts;
  }

  /** Puts something of the operator's up for sale. @param {Partial<Offer>} offer */
  sell({ resource, label, kind = 'sale', amount, currency = 'usd' }) {
    valid(resource && label && amount, 'resource, label and amount are required');
    valid(['sale', 'monthly', 'yearly'].includes(kind), 'kind: sale, monthly or yearly');
    const offer = { resource, label, kind, amount, currency };
    this.offers.push(offer);
    return offer;
  }

  /** A person paid, or was refunded. @param {string} who @param {string} resource @param {boolean} on */
  buy(who, resource, on) {
    const bought = `${this.accounts.person(who).sub} ${resource}`;
    this.purchases.delete(bought);
    if (on) this.purchases.add(bought);
  }

  /** How far a person is who wants to sell. @param {string} who @param {string} step */
  step(who, step) {
    valid(STEPS.includes(step), `step: one of ${STEPS.join(', ')}`);
    this.#steps.set(this.accounts.person(who).sub, step);
  }

  /** The decision of a review, or the operator stops a sale. @param {string} id
   * @param {{ state?: string, reason?: string }} decision */
  decide(id, { state = '', reason }) {
    const found = [...this.listings.values()].find((l) => l.id === id);
    if (!found) throw new Problem(404, 'not-found', 'No such listing');
    valid(
      ['active', 'rejected', 'suspended'].includes(state),
      'state: active, rejected or suspended'
    );
    const { version, label, rating } = found;
    Object.assign(found, { state, reason: reason ?? null });
    if (state === 'active') found.approved = { version, label, rating };
    return found;
  }

  /** Where a listing stands, or what its seller changes. @param {any} body @param {boolean} write */
  list(body, write) {
    const { resource, kind, accountSub, workspaceId, version, action } = body;
    valid(resource && version, 'resource and version are required');
    valid(kind === 'sale' || kind === 'tip', 'kind: sale or tip');
    this.#owner(accountSub, workspaceId);
    const key = `${resource} ${kind}`;
    const prior = this.listings.get(key);
    if (prior && prior.workspaceId !== workspaceId) throw this.#notTheSeller();
    const shared = !!prior && prior.seller !== accountSub;
    if (!write) return this.#view(prior, body, shared);

    const { revision = 0, policyRevision, amount, label, artifactType, rating = null } = body;
    if (revision !== (prior?.revision ?? 0) || (action !== 'pause' && policyRevision !== 1))
      throw this.#changed();
    if (shared && action !== 'pause' && !(action === 'offer' && amount === prior.amount))
      throw this.#notTheSeller();
    if (prior?.state === 'suspended')
      throw new Problem(403, 'creator-approval-required', 'This sale was stopped');
    if (action !== 'pause') {
      if (['apply', 'review', 'attention'].includes(this.#step(prior?.seller ?? accountSub)))
        throw new Problem(403, 'creator-approval-required', 'Not approved as a seller');
      valid(
        Number.isInteger(amount) && amount >= POLICY.minimumCents && amount <= POLICY.maximumCents,
        `amount: ${POLICY.minimumCents} to ${POLICY.maximumCents} cents`
      );
    }
    valid(artifactType && (!prior || prior.artifactType === artifactType), 'artifactType');
    /** @type {Listing} */
    const next = prior ?? {
      id: `listing-${randomUUID().replaceAll('-', '')}`,
      resource,
      kind,
      state: 'new',
      label: '',
      amount: 0,
      revision: 0,
      version,
      rating,
      artifactType,
      reason: null,
      seller: accountSub,
      workspaceId,
      approved: null,
    };
    if (action === 'offer') {
      valid(label?.trim(), 'label is required');
      const same =
        next.approved?.version === version &&
        next.approved?.label === label &&
        next.approved?.rating === rating;
      Object.assign(next, { state: same ? 'active' : 'pending', label, version, rating });
    } else if (action === 'pause' && next.state === 'active') next.state = 'paused';
    else if (action !== 'price' || next.state === 'new') throw this.#changed();
    if (action !== 'pause') next.amount = amount;
    next.revision += 1;
    next.reason = null;
    this.listings.set(key, next);
    return this.#view(next, body, shared, false);
  }

  /** The app can't deliver a version any more. @param {any} body */
  withdraw({ resource, version, receipt }) {
    valid(resource && version && receipt, 'resource, version and receipt are required');
    for (const listing of this.listings.values())
      if (
        listing.resource === resource &&
        listing.version === version &&
        ['pending', 'active'].includes(listing.state)
      )
        Object.assign(listing, { state: 'paused', revision: listing.revision + 1 });
    return { withdrawn: true };
  }

  /** What somebody can buy of a resource. @param {any} body */
  quote({ product, resource, version, accountSub }) {
    valid(resource && version, 'resource and version are required');
    const known = [...this.listings.values()].filter((l) => l.resource === resource);
    return {
      granted: !!accountSub && this.bought(accountSub, resource),
      own: known.some((l) => l.seller === accountSub),
      offers: known
        .filter(
          (l) => l.state === 'active' && l.version === version && this.#step(l.seller) === 'ready'
        )
        .filter((l) => l.kind === 'tip' || !accountSub || !this.bought(accountSub, resource))
        .map(({ id, label, kind, amount, revision, artifactType }) => ({
          id,
          label,
          product,
          resource,
          kind,
          amount,
          currency: 'usd',
          revision,
          fee: fee(amount),
          license: 'A personal license for the tests.',
          termsVersion: 'test-terms-1',
          artifactType,
        })),
    };
  }

  /** What a seller sold of a resource. Every purchase counts at its present price. @param {any} body */
  sales({ resource, accountSub, workspaceId }) {
    this.#owner(accountSub, workspaceId);
    const sale = this.listings.get(`${resource} sale`);
    const count = [...this.purchases].filter((p) => p.endsWith(` ${resource}`)).length;
    if (!sale || sale.seller !== accountSub || !count) return { sales: [] };
    const net = count * sale.amount;
    const total = { count, returned: 0, net, share: net - count * fee(sale.amount) };
    return { sales: [{ kind: 'sale', currency: 'usd', period: total, allTime: total }] };
  }

  /** @param {string} sub @param {string} resource */
  bought(sub, resource) {
    return this.purchases.has(`${sub} ${resource}`);
  }

  /** What a person bought, the latest first. @param {string} sub */
  purchasesOf(sub) {
    return [...this.purchases]
      .filter((p) => p.startsWith(`${sub} `))
      .map((p) => p.slice(sub.length + 1))
      .reverse();
  }

  /** @param {Listing | undefined} listing @param {any} asked @param {boolean} shared @param {boolean} [status] */
  #view(listing, { product, resource, kind, version, accountSub }, shared, status = true) {
    const amount = listing?.amount ?? 0;
    return {
      id: listing?.id ?? '',
      product,
      resource,
      kind,
      state: listing?.state ?? 'new',
      label: listing?.label ?? '',
      amount,
      currency: 'usd',
      revision: listing?.revision ?? 0,
      version: listing?.version ?? version,
      reason: listing?.reason ?? null,
      fee: fee(amount),
      policy: POLICY,
      seller: status && !shared ? this.#step(accountSub) : null,
      shared,
      approved: listing?.approved?.version ?? null,
    };
  }

  /** @param {string} sub */
  #step(sub) {
    return this.#steps.get(sub) ?? 'ready';
  }

  /** @param {string} sub @param {string} workspaceId */
  #owner(sub, workspaceId) {
    valid(sub && workspaceId, 'accountSub and workspaceId are required');
    if (this.accounts.live(workspaceId).members.get(sub) !== 'owner')
      throw new Problem(403, 'creator-required', 'Only an owner of the workspace can sell here');
  }

  #changed() {
    return new Problem(409, 'offer-changed', 'This offer changed');
  }

  #notTheSeller() {
    return new Problem(403, 'invalid-seller', 'Another owner sells this');
  }
}

/** @param {number} amount */
function fee(amount) {
  return Math.round((amount * POLICY.basisPoints) / 10_000);
}
