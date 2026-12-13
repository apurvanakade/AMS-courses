// Pure helpers for interpreting course/term fields from graph.json.
// No DOM access, no shared mutable state.

import { SEASON_ORDER } from "./constants.js";

export function termKey(term) {
  const [season, year] = term.split(" ");
  return Number(year) * 10 + (SEASON_ORDER[season] ?? 0);
}

// course number's hundreds digit, e.g. EN.553.310 -> "3". Anything that
// doesn't parse falls into a "9" catch-all column. Merged 4xy/6xy courses
// (code contains "/" — see merge_grad_undergrad_pairs() in
// build_database.py) share column "4" with the handful of 400-level
// courses that didn't merge (no matching 6xy grad cross-listing) — merging
// leaves too few of those for a whole separate column to be worth it.
export function levelDigit(code) {
  if (code.includes("/")) return "4";
  const m = code.match(/\.(\d)\d{2}$/);
  return m ? m[1] : "9";
}

// the registrar's own coarse level string (e.g. "Upper Level Undergraduate",
// "Graduate") bucketed into the two groups the old dropdown used.
export function degreeBucket(level) {
  if (!level) return null;
  if (level.includes("Graduate")) return "Graduate";
  return "Undergraduate";
}

// How a course is shown in `term`: the code it's labeled with, its
// column, its Undergraduate/Graduate level (null = passes either filter),
// and whether it's drawn as a combined 4xy/6xy course. Only a merged
// 4xy/6xy course varies by term: when just one of its two numbers has
// sections in `term`, it's shown as that number alone — e.g.
// EN.553.465/665 is "EN.553.665" in the 600s, Graduate only, in a term
// only EN.553.665 runs. When both run (or neither, so it's hidden by the
// term filter anyway), it's the combined course in the 400s. `levelText`
// is the registrar's level string to display: for a merged course shown as
// one number, the half of its combined "… / …" level that matches that
// number (falling back to the coarse bucket if no half does).
export function termView(n, term) {
  if (n.merged) {
    const codes = [...new Set(n.sections.filter(s => s.term === term).map(s => s.offering_code))];
    if (codes.length === 1) {
      const col = levelDigit(codes[0]);
      const degreeLevel = col === "6" ? "Graduate" : "Undergraduate";
      const levelText = (n.level || "").split(" / ").find(lvl => degreeBucket(lvl) === degreeLevel) || degreeLevel;
      return { label: codes[0], col, degreeLevel, levelText, combined: false };
    }
    return { label: n.id, col: levelDigit(n.id), degreeLevel: null, levelText: n.level, combined: true };
  }
  return { label: n.id, col: levelDigit(n.id), degreeLevel: degreeBucket(n.level), levelText: n.level, combined: false };
}

// Statuses under which a section's free seats can't be registered for.
const NO_OPEN_SEATS_STATUSES = new Set(["Canceled", "Closed", "Waitlist Only"]);

// Whether one section can still be registered for: it has a free seat
// ("7/10" = 7 of 10 free) and isn't canceled, closed, or waitlist-only (a
// waitlist-only section can report a free seat that's held for its
// waitlist). Only meaningful for a term open for registration (see
// registrationOpen()).
export function sectionHasOpenSeats(s) {
  if (NO_OPEN_SEATS_STATUSES.has(s.status)) return false;
  return parseInt(s.seats_available, 10) > 0;
}

// Statuses JHU also gives sections of a term not open for registration.
const NOT_LIVE_STATUSES = new Set(["", "Canceled", "Closed"]);

// Whether `term` is open for registration: some section that term has a
// live status (Open, Waitlist Only, Approval Required, ...). Once
// registration closes, JHU marks every section Closed (or Canceled); once
// the term is over, it blanks `status`. In neither case does a seat count
// say whether a student can still register, so no course counts as full.
export function registrationOpen(nodes, term) {
  return nodes.some(n => (n.sections || []).some(s =>
    s.term === term && !NOT_LIVE_STATUSES.has(s.status || "")));
}

// Whether a course has a section with open seats in `term`, as seen from
// `degree` ('Undergraduate' | 'Graduate'). A merged 4xy/6xy course's
// sections belong to two numbers with separate seat counts: only the
// 4xy sections count under Undergraduate, only the 6xy ones under Graduate.
export function hasOpenSeats(n, term, degree) {
  return (n.sections || []).some(s =>
    s.term === term && sectionAtLevel(n, s, degree) && sectionHasOpenSeats(s));
}

// Whether section `s` of course `n` is one a `degree` student registers
// for. Only a merged 4xy/6xy course has sections at the other level.
export function sectionAtLevel(n, s, degree) {
  return !n.merged || (levelDigit(s.offering_code) === "6" ? "Graduate" : "Undergraduate") === degree;
}

// A section's Seats cell, one entry per line: free/total seats, then
// whatever keeps a free seat from being open — any status but "Open", and
// the waitlist length — e.g. ["1/12", "Waitlist Only (2)"].
export function seatsLines(s) {
  const waitlisted = parseInt(s.waitlisted, 10) > 0 ? ` (${s.waitlisted})` : "";
  const status = s.status && s.status !== "Open" ? s.status
    : waitlisted ? "Waitlist" : "";
  return [s.seats_available, status + waitlisted].filter(Boolean);
}

// The earliest term (in our scraped window, Fall 2023 onward) a course
// appears in — used to flag "first offered this term". Null for stubs
// (no term data of their own).
export function firstTermOf(n) {
  if (!n.terms.length) return null;
  return n.terms.reduce((a, b) => (termKey(a) <= termKey(b) ? a : b));
}

// 'Fall' if every offering on record is a Fall term, 'Spring' if every one
// is Spring, null if it's offered in both (or we have no term data at all).
export function seasonOnlyOf(n) {
  if (!n.terms.length) return null;
  const seasons = new Set(n.terms.map(t => t.split(" ")[0]));
  return seasons.size === 1 ? [...seasons][0] : null;
}

// The visualizer's default term: the latest term with any courses in the
// loaded graph (allTerms is sorted oldest-first and only ever contains
// terms with at least one scraped section). This advances to the next term
// on its own as soon as JHU publishes that term's roster and the daily
// refresh picks it up, rather than waiting for the calendar to roll over.
// Falls back to the Jan-Jun -> Spring / Jul-Dec -> Fall date heuristic
// (mirroring fetch_courses.current_term()) only if no terms are loaded.
export function computeDefaultTerm(allTerms = []) {
  if (allTerms.length) return allTerms[allTerms.length - 1];
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1; // 1-12
  return (month >= 1 && month <= 6) ? `Spring ${year}` : `Fall ${year}`;
}

// A course title cut to `max` characters with an ellipsis. Shared by
// layout.js (to measure column widths) and render.js (to draw labels), so
// both agree on exactly what text a label shows.
export function truncate(text, max) {
  if (!text) return "";
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}
