/**
 * Per-automation wording for the DM button cards, editable in the dashboard.
 *
 * Stored as JSON in the automations.opening_dm column (unused before), so no schema
 * change is needed. Every field is optional; blank means "use the default".
 * Safe to import from client components (no server code).
 */
export type CardSettings = {
  /** First DM, sent as the comment reply, above the "Get it" button. */
  introText?: string;
  /** Label of the first button. */
  getItLabel?: string;
  /** One button label per link, in the same order as the links. */
  linkLabels?: string[];
  /** Label of the button that opens the profile on the "not following yet" card. */
  followLabel?: string;
  /** Label of the button to check again on the "not following yet" card. */
  followedLabel?: string;
};

/** Instagram cuts button labels at 20 characters. */
export const BUTTON_LABEL_MAX = 20;

export const CARD_DEFAULTS = {
  getItLabel: 'Get it 🎁',
  linkLabel: 'Open link 🔗',
  followLabel: 'Follow 👉',
  followedLabel: 'I followed ✅',
  // "Reply YES" matters: inside a message request a tap may not open the chat, a typed reply always does.
  introText: 'Hey 👋 Tap the button below (or reply YES) to get it 👇',
  introTextFollow: (handle: string) => `Hey 👋 Follow ${handle}, then tap the button below (or reply YES) to get it 👇`,
  notFollowingText: (handle: string) => `You haven't followed ${handle} yet 😅\nFollow first, then tap the button below 👇`,
};

export function parseCardSettings(raw: string | null | undefined): CardSettings {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as CardSettings) : {};
  } catch {
    return {}; // old plain-text value: ignore
  }
}

/** Drops blank fields; returns null when nothing is customised. */
export function serializeCardSettings(s: CardSettings): string | null {
  const clean: CardSettings = {};
  const t = (v?: string) => (v || '').trim();
  if (t(s.introText)) clean.introText = t(s.introText);
  if (t(s.getItLabel)) clean.getItLabel = t(s.getItLabel).slice(0, BUTTON_LABEL_MAX);
  if (t(s.followLabel)) clean.followLabel = t(s.followLabel).slice(0, BUTTON_LABEL_MAX);
  if (t(s.followedLabel)) clean.followedLabel = t(s.followedLabel).slice(0, BUTTON_LABEL_MAX);
  const labels = (s.linkLabels || []).map((l) => t(l).slice(0, BUTTON_LABEL_MAX));
  if (labels.some(Boolean)) clean.linkLabels = labels;
  return Object.keys(clean).length ? JSON.stringify(clean) : null;
}
