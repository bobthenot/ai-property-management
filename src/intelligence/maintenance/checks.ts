/**
 * The only troubleshooting the maintenance agent may suggest by text: checks
 * a tenant can do safely without tools, opening panels or touching gas.
 * The model picks from this list; it doesn't invent its own.
 */
export const SAFE_CHECKS: Record<string, string[]> = {
  appliance: [
    "Is it plugged in and switched on at the wall?",
    "Fridge or freezer: is the temperature dial on a normal setting, and is the door closing fully?",
    "Washing machine or dishwasher: is the door fully shut and the water tap to it turned on?",
  ],
  electrical: [
    "Is the rest of the home without power, or only one room or socket?",
    "Has a switch on the fuse box (the breaker) flipped down? Only flip it back up once, and stop if it trips again.",
  ],
  plumbing: [
    "Toilet: does it still flush at all, and is water rising towards the rim? If so, stop flushing.",
    "Leak: can you put a bowl or towel under it for now?",
    "Is the water off everywhere, or only in one tap?",
  ],
  heating_cooling: [
    "Is the thermostat or remote set to heat (or cool) and above (or below) the room temperature?",
    "Are the radiators cold everywhere, or only in one room?",
  ],
  pest: ["Where and when do you see them, and roughly how many?"],
  structure: ["Is it getting bigger, and is anything wet around it?"],
  other: [],
  safety: [],
};

export function describeChecks(): string {
  return Object.entries(SAFE_CHECKS)
    .filter(([, list]) => list.length)
    .map(([cat, list]) => `${cat}:\n${list.map((c) => `- ${c}`).join("\n")}`)
    .join("\n");
}
