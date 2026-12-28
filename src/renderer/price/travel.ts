import type { PriceBridge, TravelState } from '../../shared/price';
import { element } from './filters';

// Travel to Hideout on a listing. One click sends one request, and nothing
// here sends or confirms one by itself. The site's token stays in main.
type State = TravelState | 'again';
type Control = ReturnType<typeof travelControl>;

let api: PriceBridge | undefined;
let shown: Control[] = [];
let movedAt = -Infinity;
const states = new Map<string, State>();

export function setupTravel(bridge: PriceBridge) {
  api = bridge;
  api.onTravel(setState);
}

export function showTravel(controls: Control[]) {
  shown = controls;
  for (const control of shown) control.update();
}

/** Rates can re-sort the page just before a click meant for another listing. */
export function listingsMoved() { movedAt = performance.now(); }

function setState(id: string, state: State) {
  states.set(id, state);
  if (state === 'sent') window.setTimeout(() => { if (states.get(id) === 'sent') setState(id, 'again'); }, 5000);
  for (const control of shown) if (control.id === id) control.update();
}

async function click(id: string) {
  const state = states.get(id);
  if (!api || state === 'sending' || state === 'sent' || performance.now() - movedAt < 350) return;
  const confirm = typeof state === 'object' && 'confirm' in state;
  setState(id, 'sending');
  try {
    const answer = await api.travel(id, confirm);
    setState(id, answer.kind === 'sent' ? 'sent' : answer.kind === 'confirm' ? { confirm: answer.message } : { error: answer.message });
  } catch {
    setState(id, { error: 'Could not reach XileHUD.' });
  }
}

export function travelControl(id: string) {
  const button = element('button', 'Travel', 'travel');
  button.type = 'button';
  const message = element('div', '', 'travel-msg');
  message.hidden = true;
  button.onclick = event => {
    // The button sits in the row that opens the details.
    event.preventDefault();
    event.stopPropagation();
    void click(id);
  };
  function update() {
    const state = states.get(id) ?? 'idle';
    const confirm = typeof state === 'object' && 'confirm' in state;
    button.textContent = state === 'sending' ? 'Sending...' : state === 'sent' ? 'Travel sent' :
      state === 'again' ? 'Travel again' : confirm ? 'Travel anyway?' : 'Travel';
    button.title = confirm ? '' : "Travel to this seller's hideout";
    button.disabled = state === 'sending' || state === 'sent';
    button.classList.toggle('sent', state === 'sent');
    button.classList.toggle('warn', confirm);
    message.textContent = typeof state !== 'object' ? '' : 'confirm' in state ? state.confirm : state.error;
    message.hidden = !message.textContent;
  }
  return { id, button, message, update };
}
