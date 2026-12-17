// Catalog panels reuse the same element. A later navigation (even to
// another instance of the same panel) owns both success and error output.
export function beginPanelLoad(): () => boolean {
  const state = document.documentElement.dataset;
  const id = String(Number(state.panelLoad || 0) + 1);
  state.panelLoad = id;
  return () => state.panelLoad === id;
}
