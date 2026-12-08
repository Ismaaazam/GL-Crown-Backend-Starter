// ─────────────────────────────────────────────────────────────────────────────
// Time: the ONE place the backend reads the clock, does date maths and formats dates.
// Built on Moment.js. Everything else imports from here, never Date.now() / new Date()
// / hand-written millisecond maths, so behaviour (and tests that freeze the clock)
// stays in one spot.
//
// Units are Moment's: "seconds" | "minutes" | "hours" | "days" | "months" | "years".
// Functions that feed Sequelize return a plain Date (what the DB layer expects).
// Moment objects are mutable: never keep one around and change it; make a new one.
// ─────────────────────────────────────────────────────────────────────────────
import moment from "moment";

// ── Points in time (Date, for the database) ─────────────────────────────────
export const now = () => moment().toDate();
export const nowIso = () => moment().toISOString();
export const ago = (amount, unit) => moment().subtract(amount, unit).toDate(); // e.g. ago(6, "hours")
export const later = (amount, unit) => moment().add(amount, unit).toDate(); // e.g. later(30, "minutes")
export const addTo = (date, amount, unit) => moment(date).add(amount, unit).toDate();

// ── Comparisons ─────────────────────────────────────────────────────────────
export const isPast = (date) => moment(date).isSameOrBefore(moment()); // expired / due
export const isWithinLast = (date, amount, unit) => moment(date).isAfter(moment().subtract(amount, unit));
export const secondsSince = (date) => moment().diff(moment(date), "seconds", true);
export const msUntil = (date) => Math.max(0, moment(date).diff(moment())); // setTimeout delay to `date`
export const secondsUntil = (date) => Math.max(0, Math.floor(moment(date).diff(moment(), "seconds")));
export const toIso = (date) => moment(date).toISOString();
export const monthHasEnded = (year, month) => moment({ year, month: month - 1 }).endOf("month").isBefore(moment()); // card expiry: month 1–12

// ── Durations (for timers and headers) ──────────────────────────────────────
export const ms = (amount, unit) => moment.duration(amount, unit).asMilliseconds(); // setInterval(run, ms(1, "hours"))
export const seconds = (amount, unit) => moment.duration(amount, unit).asSeconds();

// "15m" / "12h" / "7d" / "3600" (seconds) → the Date that far from now (session expiry)
const EXPIRY_UNITS = { "": "seconds", s: "seconds", m: "minutes", h: "hours", d: "days" };
export const expiryFromNow = (expiry) => {
  const match = /^(\d+)\s*([smhd]?)$/.exec(String(expiry).trim());
  if (!match) throw new Error(`Invalid expiry "${expiry}". Use e.g. 900, 15m, 12h, 7d`);
  return later(Number(match[1]), EXPIRY_UNITS[match[2]]);
};

// ── Labels (what the frontends show as-is) ──────────────────────────────────
export const FORMATS = {
  DATE: "MMM D, YYYY", // Dec 7, 2026
  DATE_TIME: "MMM D, YYYY, h:mm A", // Dec 7, 2026, 3:12 PM
  MONTH_YEAR: "MMMM YYYY", // December 2026
  DAY_MONTH: "MMM D", // Dec 7
  TIME: "h:mm A", // 3:12 PM
};
export const formatDate = (date, format = FORMATS.DATE) => moment(date).format(format);

// "Just now", "5 min ago", "3 h ago", "Yesterday", "Dec 3"
export const relativeLabel = (date) => {
  const then = moment(date);
  const s = moment().diff(then, "seconds");
  if (s < 60) return "Just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 2 * 86400) return "Yesterday";
  return then.format(FORMATS.DAY_MONTH);
};
