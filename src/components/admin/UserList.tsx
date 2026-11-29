import React, { useEffect, useMemo, useState } from "react";
import { auth } from "../../services/FirebaseService";
import {
  identityFrom,
  mayAssignRoles,
  mayChangeRole,
  mayGrant,
  type AdminIdentity,
} from "../../services/roles";

export interface UserRow {
  id: string;
  email: string;
  firstName: string;
  secondName: string;
  tel_number: string;
  sportClub: string;
  ZSL_code: string;
  isAdmin: boolean;
  isSuperAdmin?: boolean;
  resortId?: string | null;
}

interface UserListProps {
  users: UserRow[];
  who: AdminIdentity;
  resorts: { id: string; name: string }[];
  /** The account whose role is being written, so its select waits. */
  savingRole: string | null;
  roleValue: (u: UserRow) => string;
  onChangeRole: (userId: string, value: string) => void;
}

const PAGE_SIZE = 20;

/** Lower case and without diacritics, so "juris" finds "Juriš" and "lukas" finds "Lukáš". */
const fold = (s: string | null | undefined) =>
  (s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/**
 * "Používatelia": every registered account, searchable and a page at a time.
 *
 * It used to be one table of all of them — some 250 rows, with the role select
 * off the right edge on a laptop and the sideways scrollbar at the very bottom.
 * The name and e-mail now share a cell so the role fits, and the list is cut
 * into pages of twenty behind a search over name, e-mail, club, phone and the
 * ZSL number.
 */
const UserList: React.FC<UserListProps> = ({
  users,
  who,
  resorts,
  savingRole,
  roleValue,
  onChangeRole,
}) => {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);

  const found = useMemo(() => {
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (words.length === 0) return users;
    return users.filter((u) => {
      const hay = fold(
        [u.firstName, u.secondName, u.email, u.sportClub, u.tel_number, u.ZSL_code].join(" ")
      );
      return words.every((w) => hay.includes(w));
    });
  }, [users, query]);

  const pages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
  // A new search starts on its first page; a shorter list never leaves the
  // page past its end.
  useEffect(() => setPage(0), [query]);
  useEffect(() => {
    if (page > pages - 1) setPage(pages - 1);
  }, [page, pages]);

  const shown = found.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
  const from = found.length === 0 ? 0 : page * PAGE_SIZE + 1;
  const to = page * PAGE_SIZE + shown.length;
  const me = auth.currentUser?.uid;

  const grantable = resorts.filter((resort) =>
    mayGrant(who, { isAdmin: true, isSuperAdmin: false, resortId: resort.id })
  );

  return (
    <section className="ad-panel">
      <div className="ad-panel-head">
        <div>
          <h2 className="ad-panel-title">Registrovaní používatelia</h2>
          <p className="ad-panel-sub">
            {query ? (
              <>
                <span className="ad-num">{found.length}</span> z{" "}
                <span className="ad-num">{users.length}</span> účtov
              </>
            ) : (
              <>
                <span className="ad-num">{users.length}</span> účtov
              </>
            )}
          </p>
        </div>
        <label className="ad-search">
          <i className="fas fa-search" aria-hidden="true"></i>
          <input
            className="ad-input"
            type="search"
            value={query}
            placeholder="Hľadať meno, e-mail, klub…"
            aria-label="Hľadať používateľa"
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>

      {users.length === 0 ? (
        <p className="ad-empty">Žiadni užívatelia</p>
      ) : found.length === 0 ? (
        <p className="ad-empty">Nič sa nenašlo pre „{query.trim()}“.</p>
      ) : (
        <>
          <div className="ad-table-wrap">
            <table className="ad-table ad-users" data-testid="users-list">
              <thead>
                <tr>
                  <th>Meno a e-mail</th>
                  <th>Telefón</th>
                  <th>Klub</th>
                  <th>ZSL číslo</th>
                  <th>Rola</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((user) => (
                  <tr key={user.id}>
                    <td>
                      <span className="nm">
                        {user.firstName} {user.secondName}
                      </span>
                      <span className="em">{user.email}</span>
                    </td>
                    <td className="ad-num">{user.tel_number}</td>
                    <td>{user.sportClub}</td>
                    {user.ZSL_code ? (
                      <td className="ad-num">{user.ZSL_code}</td>
                    ) : (
                      <td className="muted">nezadané</td>
                    )}
                    <td>
                      {/* What this person may give this account; everybody
                          else sees what the account is. */}
                      {mayChangeRole(who, identityFrom(user), user.id === me) ? (
                        <select
                          className="ad-select sm user-role-select"
                          aria-label={`Rola pre ${user.email}`}
                          value={roleValue(user)}
                          disabled={savingRole === user.id}
                          onChange={(e) => onChangeRole(user.id, e.target.value)}
                        >
                          <option value="club">klub</option>
                          {grantable.map((resort) => (
                            <option key={resort.id} value={`admin:${resort.id}`}>
                              administrátor — {resort.name}
                            </option>
                          ))}
                          {user.isAdmin && !user.resortId && !user.isSuperAdmin && (
                            <option value="admin:">administrátor — bez strediska</option>
                          )}
                          {mayAssignRoles(who) && (
                            <option value="super">správca systému</option>
                          )}
                        </select>
                      ) : user.isAdmin ? (
                        <span className="user-role">
                          {user.isSuperAdmin
                            ? "správca systému"
                            : `administrátor${user.resortId ? ` — ${user.resortId}` : ""}`}
                        </span>
                      ) : (
                        <span className="ad-hint">klub</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <nav className="ad-pager" aria-label="Strany zoznamu používateľov">
            <span className="ad-num">
              {from}–{to} z {found.length}
            </span>
            <div className="ad-pager-btns">
              <button
                type="button"
                className="ad-btn ghost sm"
                disabled={page === 0}
                onClick={() => setPage(page - 1)}
              >
                ‹ Predošlá
              </button>
              <span className="ad-num" aria-live="polite">
                Strana {page + 1} z {pages}
              </span>
              <button
                type="button"
                className="ad-btn ghost sm"
                disabled={page >= pages - 1}
                onClick={() => setPage(page + 1)}
              >
                Ďalšia ›
              </button>
            </div>
          </nav>
        </>
      )}
    </section>
  );
};

export default UserList;
