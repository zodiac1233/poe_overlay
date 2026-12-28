// The in-game card stack, without any window: which cards exist, which three
// show, when they leave, and each card's Travel state. Time comes from an
// injected clock so the rules are tested without waiting.
import { listingKey, type LiveRow } from './liveMessages.js';
import { realClock, type Clock } from './liveSession.js';

export const VISIBLE_CARDS = 3;
const MAX_CARDS = 50;
/** After the pointer leaves, a card that would have expired gets this long. */
const RELEASE_GRACE_MS = 3_000;
/** A card whose Travel was sent stays this long so the player sees it worked. */
const SENT_LINGER_MS = 1_500;

export type CardTravel = 'idle' | 'sending' | 'sent' | { error: string } | { confirm: string };

export interface LiveCard {
  /** The trade listing id. */
  id: string;
  searchId: string;
  searchName: string;
  row: LiveRow;
  at: number;
  /** Undefined: stays until dismissed or used. */
  expiresAt?: number;
  travel: CardTravel;
  /** The card's own time in ms; 0 stays until used. */
  life: number;
}

export interface DeckView {
  cards: LiveCard[];
  /** Older or queued cards folded into "+N more in Live". */
  more: number;
  held: boolean;
}

export class CardDeck {
  private cards: LiveCard[] = [];
  private held = false;
  private timer?: unknown;

  constructor(private readonly onChange: (view: DeckView) => void, private readonly clock: Clock = realClock) {}

  get size() { return this.cards.length; }

  view(): DeckView {
    return { cards: this.cards.slice(0, VISIBLE_CARDS), more: Math.max(0, this.cards.length - VISIBLE_CARDS), held: this.held };
  }

  /**
   * New results from one search. Listings without Travel get no card.
   * While the pointer is held over the stack, keep currently visible cards in
   * their existing slots so a new arrival never shifts a Travel button under
   * the player's cursor mid-click.
   */
  add(searchId: string, searchName: string, rows: LiveRow[], seconds: number, travel: Record<string, CardTravel> = {}) {
    const now = this.clock.now();
    let updated = false;
    const fresh = rows.filter(row => {
      // A relisted item keeps its card and place, with the new price.
      const card = this.card(row.id);
      if (!card) return row.travel;
      if (card.travel === 'idle' && listingKey(card.row) !== listingKey(row)) { card.row = row; card.at = now; card.expiresAt = card.life ? now + card.life : undefined; updated = true; }
      return false;
    });
    if (!fresh.length) { if (updated) this.changed(); return; }
    const added = fresh.map(row => ({
      id: row.id, searchId, searchName, row, at: now, travel: travel[row.id] ?? 'idle' as CardTravel, life: seconds > 0 ? seconds * 1000 : 0,
      ...(seconds > 0 && { expiresAt: now + seconds * 1000 })
    }));
    if (this.held && this.cards.length) {
      const pinned = Math.min(VISIBLE_CARDS, this.cards.length);
      this.cards = [...this.cards.slice(0, pinned), ...added, ...this.cards.slice(pinned)].slice(0, MAX_CARDS);
    } else {
      this.cards = [...added, ...this.cards].slice(0, MAX_CARDS);
    }
    this.changed();
  }

  dismiss(id: string) {
    const before = this.cards.length;
    this.cards = this.cards.filter(card => card.id !== id);
    if (this.cards.length !== before) this.changed();
  }

  /** Drop a search's cards, for example when it is deleted. */
  removeSearch(searchId: string) {
    const before = this.cards.length;
    this.cards = this.cards.filter(card => card.searchId !== searchId);
    if (this.cards.length !== before) this.changed();
  }

  clear() {
    if (!this.cards.length) return;
    this.cards = [];
    this.changed();
  }

  /**
   * While the pointer is over the stack nothing leaves on its own, not even a
   * used card: the next one would slide under the cursor and take the click.
   */
  hold(held: boolean) {
    if (held === this.held) return;
    this.held = held;
    if (!held) {
      const now = this.clock.now();
      for (const card of this.cards) {
        const soonest = now + (card.travel === 'sent' ? SENT_LINGER_MS : RELEASE_GRACE_MS);
        if (card.expiresAt !== undefined && card.expiresAt < soonest) card.expiresAt = soonest;
      }
    }
    this.changed();
  }

  card(id: string) { return this.cards.find(card => card.id === id); }

  setTravel(id: string, travel: CardTravel) {
    const card = this.card(id);
    if (!card) return;
    card.travel = travel;
    if (travel === 'sent') card.expiresAt = this.clock.now() + SENT_LINGER_MS;
    // A card waiting for the site, or showing a failed Travel, stays until
    // the player has seen the answer and dismisses it.
    if (travel === 'sending' || typeof travel === 'object') card.expiresAt = undefined;
    // A warning that was not confirmed: the card gets its normal time again.
    if (travel === 'idle') card.expiresAt = card.life ? this.clock.now() + card.life : undefined;
    this.changed();
  }

  private changed() {
    this.schedule();
    this.onChange(this.view());
  }

  private schedule() {
    if (this.timer !== undefined) this.clock.clearTimeout(this.timer);
    this.timer = undefined;
    if (this.held) return;
    const now = this.clock.now();
    const due = this.cards.filter(card => card.expiresAt !== undefined).map(card => card.expiresAt!);
    if (!due.length) return;
    const next = Math.min(...due);
    this.timer = this.clock.setTimeout(() => this.expire(), Math.max(0, next - now));
  }

  private expire() {
    this.timer = undefined;
    const now = this.clock.now();
    const before = this.cards.length;
    this.cards = this.cards.filter(card => card.expiresAt === undefined || card.expiresAt > now);
    if (this.cards.length !== before) this.changed();
    else this.schedule();
  }
}
