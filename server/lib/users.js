/** Creating accounts (Admin Console, first-run setup and the create-admin command share this). */
import { hashPassword, passwordProblem, newId } from './auth.js';

const COLORS = ['#1686D9', '#D946EF', '#0EA5A4', '#EA7A1A', '#16A34A', '#6366F1', '#E5484D', '#A16207'];
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class InputError extends Error {
  constructor(msg, status = 400) { super(msg); this.status = status; }
}

/** Validate and insert a user. Returns the new row's id. Throws InputError for bad input. */
/** The user (other than `exceptId`) that already has this employee ID, if any. IDs compare case-insensitively. */
export function employeeIdOwner(db, employeeId, exceptId) {
  const want = String(employeeId || '').trim().toLowerCase();
  if (!want) return null;
  return db.users().find((u) => u.id !== exceptId && String(u.profile?.employeeId || '').trim().toLowerCase() === want) || null;
}

/**
 * mustChangePassword: the password was chosen by someone else (an admin adding the account): the person must pick
 * their own at the first sign-in before they can do anything else.
 */
export async function createUser(db, { name, email, password, role = 'Member', title = '', dept = '', employeeId = '' }, { mustChangePassword = false } = {}) {
  const n = String(name || '').trim();
  const e = String(email || '').trim();
  if (!n) throw new InputError('Name is required');
  if (n.length > 120) throw new InputError('Name is too long');
  if (!EMAIL_RE.test(e) || e.length > 200) throw new InputError('Enter a valid email address');
  if (!['Admin', 'Member', 'Guest'].includes(role)) throw new InputError('Role must be Admin, Member or Guest');
  const pw = passwordProblem(password);
  if (pw) throw new InputError(pw);
  if (db.userByEmail(e)) throw new InputError('A user with this email already exists', 409);
  const emp = String(employeeId ?? '').trim();
  if (emp.length > 60) throw new InputError('Employee ID is too long');
  if (employeeIdOwner(db, emp)) throw new InputError('Another user already has this employee ID', 409);
  const id = newId('u');
  const passwordHash = await hashPassword(password);
  // Hashing takes a moment: the same email may have been added meanwhile (two admins, or a double click).
  if (db.userByEmail(e)) throw new InputError('A user with this email already exists', 409);
  const now = Date.now();
  try {
    db.insertUser({
      id, email: e, name: n, role, status: 'active', passwordHash, createdAt: now, mustChangePassword,
      profile: { ...(emp ? { employeeId: emp } : {}), title: String(title || '').slice(0, 120), dept: String(dept || '').slice(0, 120), color: COLORS[db.userCount() % COLORS.length], joined: now },
    });
  } catch (err) {
    if (/UNIQUE/i.test(String(err?.message)) && /email/i.test(String(err?.message))) throw new InputError('A user with this email already exists', 409);
    throw err;
  }
  return id;
}
