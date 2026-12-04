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

// Whether a course passes the Undergraduate/Graduate filter (`degree`, a
// Set) in `term`. A merged 4xy/6xy course belongs to whichever levels
// actually have sections that term: 4xy sections count as Undergraduate,
// 6xy as Graduate, so EN.553.465/665 is hidden under Undergraduate in a
// term only EN.553.665 runs. Stub/external courses (no level data) always
// pass.
export function matchesDegree(n, degree, term) {
  if (n.merged) {
    return n.sections.some(s => s.term === term &&
      degree.has(levelDigit(s.offering_code) === "6" ? "Graduate" : "Undergraduate"));
  }
  return !n.degreeLevel || degree.has(n.degreeLevel);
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
