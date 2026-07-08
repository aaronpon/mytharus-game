// Canonical character-appearance palettes — shared by the client (customizer +
// rendering) and the server (validation), so the two can never drift. Keep this
// dependency-free: the server imports it directly.

export const LOOKS = {
  skin:      ["#f4d0b0", "#e0b48a", "#c89568", "#a36f44", "#7a5230", "#5a3a22"],
  hair:      ["#2a1c10", "#5a3a1c", "#8a5a2a", "#caa14a", "#e8c33a", "#d23b32", "#b0b0b0", "#3a4a6a", "#8a3a8a", "#3a8a6a"],
  hairStyle: ["short", "long", "ponytail", "spiky", "mohawk", "bald"],
  // plain, muted cloth tones (undyed/simple) so they don't clash with the metal armour tiers
  shirt:     ["#b7ac95", "#8a8f97", "#6d7b8b", "#7f8a6c", "#9c7a5a", "#a8726a", "#5f6b72", "#8a7d64", "#45484f"],
  pants:     ["#3a3b42", "#4a3f34", "#2b2b2e", "#54504a", "#3f4650", "#655c50", "#6a6258"],
};

export const LOOK_LABELS = { skin: "Skin", hair: "Hair Color", hairStyle: "Hair Style", shirt: "Shirt", pants: "Pants" };

export const DEFAULT_LOOK = {
  skin: LOOKS.skin[1], hair: LOOKS.hair[4], hairStyle: "short", shirt: LOOKS.shirt[0], pants: LOOKS.pants[0],
};

// Clamp an arbitrary (possibly hostile) look object down to ONLY allowed values,
// filling any missing/invalid field from DEFAULT_LOOK. The server runs this on every
// client-supplied appearance so a tampered client can never inject arbitrary strings.
export function sanitizeLook(o) {
  const out = { ...DEFAULT_LOOK };
  if (o && typeof o === "object") {
    for (const k of Object.keys(LOOKS)) {
      if (typeof o[k] === "string" && LOOKS[k].includes(o[k])) out[k] = o[k];
    }
  }
  return out;
}
