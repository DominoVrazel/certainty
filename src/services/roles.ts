/**
 * Who may administer what.
 *
 * There was one kind of administrator: a boolean on the user document, and
 * every admin screen showed every resort in the system. With a single resort
 * live that was invisible; with two it means the person running Bachledka
 * picks their own resort from a dropdown on every form, and can rename,
 * reconfigure or delete somebody else's by misreading one of them.
 *
 * So the boolean splits in two:
 *
 *   - a **resort administrator** (`isAdmin`, with `resortId` naming their
 *     resort) administers that one resort. No dropdown anywhere: the screen
 *     already knows which resort they mean, because there is only one they
 *     could mean.
 *   - a **superadministrator** (`isSuperAdmin`) administers all of them, and
 *     is the only one who can bring a new resort into existence or hand a
 *     resort to an administrator.
 *
 * A superadministrator is an administrator too — every `isAdmin` check in the
 * app stays true for them — so nothing had to be rewritten to let them keep
 * working the way they do today.
 *
 * This file is deliberately free of any Firebase import: it is the one place
 * that decides what a role may do, the rules in `firestore.rules` mirror it,
 * and both need to be readable and testable on their own.
 */

export interface AdminIdentity {
  /** Administers at least one resort. True for a superadministrator as well. */
  isAdmin: boolean;
  /** Administers every resort, and may create them. */
  isSuperAdmin: boolean;
  /**
   * The single resort a resort administrator administers.
   *
   * `null` for a superadministrator (they are not tied to one) and for an
   * administrator nobody has assigned yet — see `needsResortAssignment`.
   */
  resortId: string | null;
}

/** A signed-out visitor, or a club: the default every screen starts from. */
export const NOBODY: AdminIdentity = {
  isAdmin: false,
  isSuperAdmin: false,
  resortId: null,
};

/**
 * Reads a role out of a user document.
 *
 * Tolerant on purpose: the two new fields did not exist when the ~107 real
 * accounts were written, so a missing `isSuperAdmin` has to mean "no" and a
 * missing `resortId` has to mean "not assigned" rather than throwing on a
 * screen somebody is trying to work on.
 */
export function identityFrom(
  data: {
    isAdmin?: unknown;
    isSuperAdmin?: unknown;
    resortId?: unknown;
  } | null | undefined
): AdminIdentity {
  if (!data) return NOBODY;
  const isSuperAdmin = data.isSuperAdmin === true;
  const resortId =
    typeof data.resortId === "string" && data.resortId.trim()
      ? data.resortId
      : null;
  return {
    isAdmin: data.isAdmin === true || isSuperAdmin,
    isSuperAdmin,
    resortId: isSuperAdmin ? null : resortId,
  };
}

/** Only a superadministrator brings a new resort into the system. */
export function mayCreateResorts(who: AdminIdentity): boolean {
  return who.isSuperAdmin;
}

/** Only a superadministrator may hand out every role, their own included. */
export function mayAssignRoles(who: AdminIdentity): boolean {
  return who.isSuperAdmin;
}

/**
 * Whether this person may change the role on somebody else's account at all.
 *
 * A resort administrator runs the resort's people as well as its calendar:
 * they may make a club an administrator beside them, or take that back. What
 * they reach is the same as everywhere else — clubs, and administrators of a
 * resort they administer. Never a superadministrator, and never their own
 * account: an administrator who demotes themselves has locked the resort out
 * with nobody left to undo it.
 */
export function mayChangeRole(
  who: AdminIdentity,
  target: AdminIdentity,
  isSelf: boolean
): boolean {
  if (who.isSuperAdmin) return true;
  if (!who.isAdmin || isSelf) return false;
  if (target.isSuperAdmin) return false;
  return !target.isAdmin || mayAdminister(who, target.resortId);
}

/**
 * Whether this person may hand out this particular role.
 *
 * At most an administrator, and only of a resort they administer themselves.
 * An administrator with no resort named would reach every resort, so that one
 * is the superadministrator's to give, like the superadministrator role.
 */
export function mayGrant(who: AdminIdentity, next: AdminIdentity): boolean {
  if (who.isSuperAdmin) return true;
  if (!who.isAdmin || next.isSuperAdmin) return false;
  if (!next.isAdmin) return true;
  return !!next.resortId && mayAdminister(who, next.resortId);
}

/**
 * Whether this person may change a particular resort and everything under it.
 *
 * The third case is the one worth explaining: an administrator with no
 * `resortId` keeps the reach they have today, over every resort. Every admin
 * account in the database predates this file, and quietly turning them into
 * administrators of nothing would have locked the resort out of its own
 * calendar the moment this shipped. `needsResortAssignment` surfaces them on
 * the admin screen so the state is visible rather than permanent.
 */
export function mayAdminister(
  who: AdminIdentity,
  resortId: string | null | undefined
): boolean {
  if (who.isSuperAdmin) return true;
  if (!who.isAdmin) return false;
  if (!who.resortId) return true;
  return !!resortId && who.resortId === resortId;
}

/** An administrator who has not been given a resort yet. */
export function needsResortAssignment(who: AdminIdentity): boolean {
  return who.isAdmin && !who.isSuperAdmin && !who.resortId;
}

/** The resorts this person is allowed to work on, out of the whole list. */
export function administeredResorts<T extends { id: string }>(
  who: AdminIdentity,
  all: T[]
): T[] {
  return all.filter((r) => mayAdminister(who, r.id));
}

/**
 * The resort every form on the admin screen should assume, when there is no
 * choice to make.
 *
 * This is what removes the dropdowns. A resort administrator has exactly one
 * resort, so asking them which one is a question with a single answer — and a
 * question they can get wrong. `null` means "let them choose", which is the
 * superadministrator's case and the legacy unassigned one.
 */
export function fixedResort<T extends { id: string }>(
  who: AdminIdentity,
  all: T[]
): T | null {
  if (who.isSuperAdmin || !who.isAdmin || !who.resortId) return null;
  return all.find((r) => r.id === who.resortId) ?? null;
}
