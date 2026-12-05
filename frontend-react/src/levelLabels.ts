// Display labels for the kids/teen/college/adult learner-level values.
// The underlying value (sent to the backend, stored in conversations, used as
// demo_topics.json field-name suffixes) stays "kids"/"teen"/"college"/"adult"
// — only what's shown in the UI changes here.
//
// Labels name the audience, not a rank: the levels differ in style (adult is
// practical, not more advanced than college), so each has a hint that says how
// the explanations change — shown as a tooltip wherever a level is picked.
export const LEVEL_LABELS: Record<string, string> = {
  kids: "Kids (8–12)",
  teen: "High school",
  college: "University",
  adult: "Working adult",
};

export const LEVEL_HINTS: Record<string, string> = {
  kids: "Simple words, playful examples, no jargon",
  teen: "Intuition before formulas, light notation",
  college: "Rigorous: definitions, proofs, standard notation",
  adult: "Practical: intuition plus real-world uses",
};

export function levelLabel(level: string): string {
  return LEVEL_LABELS[level] ?? level[0].toUpperCase() + level.slice(1);
}

export function levelHint(level: string): string {
  return LEVEL_HINTS[level] ?? "";
}

/** Tooltip for a level dropdown: native <option> tooltips don't show in every
 *  browser, so the select itself describes the level currently chosen. */
export function levelTitle(level: string): string {
  const hint = levelHint(level);
  return `Learner level: ${levelLabel(level)}${hint ? ` (${hint.toLowerCase()})` : ""}`;
}
