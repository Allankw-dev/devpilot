import type { Role } from "@/lib/api";

const RANK: Record<Role, number> = { viewer: 1, member: 2, admin: 3, owner: 4 };

export const ROLE_LABEL: Record<Role, string> = {
  viewer: "Viewer",
  member: "Member",
  admin: "Admin",
  owner: "Owner",
};

/** From the one that can do least to the one that can do most. Each can do everything the ones before it can. */
export const ROLES: readonly Role[] = ["viewer", "member", "admin", "owner"];

/** What each role adds to the ones before it. Keep in step with what the API's routes ask for (`app/api/deps.py`). */
export const ROLE_ADDS: Record<Role, string> = {
  viewer: "Reads repositories, reviews, CI results and analytics.",
  member: "Opens and searches code, asks the assistant, starts reviews and analyses.",
  admin: "Invites and manages people, teams, GitHub and AI keys. Reads the audit log.",
  owner: "Manages admins and owners. Can delete the workspace.",
};

export const includesRole = (role: Role, other: Role): boolean => RANK[role] >= RANK[other];

/** "a member", "an admin". */
export const aRole = (role: Role): string => `${role === "admin" || role === "owner" ? "an" : "a"} ${role}`;

export const isAdmin = (role: Role | undefined): boolean => role === "admin" || role === "owner";

/**
 * The roles you may hand out. Owners can grant any; admins only member or viewer; others none.
 * The server enforces this too: this only hides choices that would be refused.
 */
export function assignableRoles(actor: Role | undefined): Role[] {
  if (actor === "owner") return ["viewer", "member", "admin", "owner"];
  if (actor === "admin") return ["viewer", "member"];
  return [];
}

/** Owners manage everyone. Admins manage only people below admin. Nobody else manages anyone. */
export function canManageMember(actor: Role | undefined, target: Role): boolean {
  if (actor === "owner") return true;
  if (actor === "admin") return RANK[target] < RANK.admin;
  return false;
}
