// Who may do what (separate duties). Roles come from profiles.role (public.app_role).
export type CommAction = "read" | "compose" | "approve" | "schedule" | "send" | "stop" | "audit" | "consent";
const MATRIX: Record<CommAction, string[]> = {
  read: ["admin", "preparer", "reviewer", "viewer", "rule_approver"],
  audit: ["admin", "reviewer", "rule_approver", "viewer"],
  compose: ["admin", "preparer", "reviewer"],
  consent: ["admin", "preparer", "reviewer"],
  approve: ["admin", "reviewer"],                  // never the author of the same revision (checked separately)
  schedule: ["admin", "reviewer"],
  send: ["admin"],                                 // activation of a live provider campaign
  stop: ["admin", "reviewer", "preparer"],         // anyone who can compose can pause / stop
};
export const can = (role: string | null | undefined, a: CommAction) => Boolean(role && MATRIX[a].includes(role));
export const permissionMatrix = MATRIX;
