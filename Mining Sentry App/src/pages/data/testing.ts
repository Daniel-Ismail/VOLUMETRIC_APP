// Shared set-up of the data page's tests: jsdom lays nothing out, so the grid is given a height.

/** Gives every element the size of a 600 px tall grid until the test ends. */
export function giveSize() {
  for (const [name, px] of [["clientHeight", 600], ["clientWidth", 1200]] as const) {
    vi.spyOn(Element.prototype, name, "get").mockReturnValue(px);
  }
}
