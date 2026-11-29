import type { Channel, Consent, Contact, Limits, Purpose, Suppression } from "./types";

export type Check = { ok: true } | { ok: false; code: "NO_CONSENT" | "OPTED_OUT" | "SUPPRESSED" | "NO_ADDRESS" | "COOLDOWN" | "CONTACT_DAILY_CAP" | "CAMPAIGN_DAILY_CAP" | "COST_CAP"; reason: string };
export type Usage = { contactSentAt: string[]; campaignToday: number; spentUsd: number };

/** Consent that holds now for this channel AND purpose. Membership of a group or community is never consent. */
export function activeConsent(consents: Consent[], contactId: string, channel: Channel, purpose: Purpose, at: Date): Consent | null {
  return consents.filter((c) => c.contactId === contactId && c.channel === channel && c.purpose === purpose && Date.parse(c.grantedAt) <= at.getTime() && (!c.revokedAt || Date.parse(c.revokedAt) > at.getTime()))
    .sort((a, b) => Date.parse(b.grantedAt) - Date.parse(a.grantedAt))[0] || null;
}

/** Run when queuing AND again right before dispatch: the state may change in between (opt-out, revocation). */
export function eligible(i: { contact: Contact; channel: Channel; purpose: Purpose; consents: Consent[]; suppressions: Suppression[]; limits: Limits; usage: Usage; at: Date }): Check {
  const { contact: c, channel, at } = i, address = channel === "email" ? c.email : c.phone;
  if (!address) return { ok: false, code: "NO_ADDRESS", reason: `No ${channel === "email" ? "e-mail address" : "WhatsApp number"} for ${c.name}.` };
  // Owner decision 2026-11-29: sending needs no recorded consent. An opt-out (a withdrawn consent record, a STOP
  // reply → suppression) always blocks, and a newer consent record lifts an older withdrawal.
  const mine = i.consents.filter((x) => x.contactId === c.id && x.channel === channel && x.purpose === i.purpose && Date.parse(x.grantedAt) <= at.getTime())
    .sort((a, b) => Date.parse(b.grantedAt) - Date.parse(a.grantedAt));
  if (mine[0]?.revokedAt && Date.parse(mine[0].revokedAt) <= at.getTime()) return { ok: false, code: "OPTED_OUT", reason: `${c.name} withdrew consent for ${channel} (${i.purpose}).` };
  const sup = i.suppressions.find((s) => (s.contactId === c.id || (s.address && s.address.toLowerCase() === address.toLowerCase())) && (!s.channel || s.channel === channel));
  if (sup) return { ok: false, code: "SUPPRESSED", reason: "On the suppression list: " + sup.reason };
  const cool = i.limits.cooldownHours * 3600_000;
  if (cool && i.usage.contactSentAt.some((t) => at.getTime() - Date.parse(t) < cool)) return { ok: false, code: "COOLDOWN", reason: `${c.name} received a message (any channel) within ${i.limits.cooldownHours} h.` };
  const day = 86400_000;
  if (i.usage.contactSentAt.filter((t) => at.getTime() - Date.parse(t) < day).length >= i.limits.perContactPerDay) return { ok: false, code: "CONTACT_DAILY_CAP", reason: "Per-contact daily limit reached." };
  if (i.usage.campaignToday >= i.limits.dailyCap) return { ok: false, code: "CAMPAIGN_DAILY_CAP", reason: "Campaign daily limit reached." };
  if (i.usage.spentUsd + i.limits.unitCostUsd > i.limits.costCapUsd) return { ok: false, code: "COST_CAP", reason: `Cost cap of USD ${i.limits.costCapUsd} would be exceeded.` };
  return { ok: true };
}

/** Estimate before activation: messages × unit price, against the cap. */
export function estimateCost(recipients: number, slots: number, limits: Limits) {
  const usd = Math.round(recipients * slots * limits.unitCostUsd * 100) / 100;
  return { usd, withinCap: usd <= limits.costCapUsd };
}
