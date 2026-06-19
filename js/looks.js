// Canonical character-appearance palettes — shared by the client (customizer +
// rendering) and the server (validation), so the two can never drift. Keep this
// dependency-free: the server imports it directly.

export const LOOKS = {
  skin:      ["#f4d0b0", "#e0b48a", "#c89568", "#a36f44", "#7a5230", "#5a3a22"],
  hair:      ["#2a1c10", "#5a3a1c", "#8a5a2a", "#caa14a", "#e8c33a", "#d23b32", "#b0b0b0", "#3a4a6a", "#8a3a8a", "#3a8a6a"],
  hairStyle: ["short", "long", "ponytail", "spiky", "mohawk", "bald"],
  shirt:     ["#3d6cc0", "#c0392b", "#27ae60", "#8e44ad", "#e67e22", "#16a085", "#2c3e50", "#d4ac0d", "#e84393"],
  pants:     ["#2e3550", "#4a3a2a", "#2c2c2c", "#3a5a3a", "#5a2a3a", "#6a5a3a", "#34495e"],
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
