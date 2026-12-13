// The single shared, mutable app state: the loaded graph, the current
// camera transform, and the transient hover/selection/search focus. Every
// other module reads and writes through this object rather than holding
// its own copy, so there is one source of truth for "what's on screen".

import { firstTermOf, seasonOnlyOf, termKey, computeDefaultTerm, termView, hasOpenSeats } from "./course-utils.js";

export const store = {
  nodeById: new Map(),
  nodes: [],
  edges: [],
  allTerms: [],
  allLevels: [],
  graphBounds: { minX: 0, maxX: 1, minY: 0, maxY: 1 },
  // Per-level column x-extent from layout.js: { x0, x1 }.
  levelX: {},

  // Edges between two currently-visible nodes, irrespective of relationship
  // type — recomputed by applyFilters() whenever the filters change.
  activeEdges: [],
  searchFocus: null, // the sole search match, if search narrows to exactly one course

  selected: null,
  hovered: null,

  camera: { x: 0, y: 0, scale: 1 },

  // Active filters — read by layout, render, and panel, and written by
  // filters.js in response to the search box, term select, degree chips,
  // and the "open seats only" and "show external prereqs" toggles.
  search: "",
  term: computeDefaultTerm(),
  degree: new Set(["Undergraduate"]),
  highlight: new Set(["new", "season", "other"]),
  showStubs: false,
  openOnly: false, // only courses with open seats in some section this term
};

// Populates `store` from a freshly-fetched graph.json. Called once, from
// main.js, after the fetch resolves.
export function buildFromGraph(g) {
  store.nodeById = new Map();
  store.nodes = g.nodes.map(n => ({
    ...n,
    // label (code shown), col (course-number column, e.g. "4" for the
    // 400s), degreeLevel ('Undergraduate' | 'Graduate' | null = passes
    // either) and combined (drawn as a merged 4xy/6xy course) depend on
    // the selected term for a merged course; setTerm() fills them in.
    label: n.id, col: null, degreeLevel: null, combined: false,
    firstTerm: firstTermOf(n),      // earliest term on record, or null for stubs
    seasonOnly: seasonOnlyOf(n),    // 'Fall' | 'Spring' | null (offered in both, or a stub)
    x: 0, y: 0, r: 4,
  }));
  store.nodes.forEach(n => store.nodeById.set(n.id, n));

  store.edges = g.edges
    .filter(e => store.nodeById.has(e.source) && store.nodeById.has(e.target))
    .map(e => ({ ...e, source: store.nodeById.get(e.source), target: store.nodeById.get(e.target) }));

  store.allTerms = Array.from(new Set(store.nodes.flatMap(n => n.terms))).sort((a, b) => termKey(a) - termKey(b));
}

// Selects `term` and updates each course's per-term view (see termView()
// in course-utils.js). Every change of store.term goes through here.
// Whether a course passes every filter except the free-text search: the
// one rule both the layout (which courses get a row) and applyFilters()
// (which courses are drawn) go by, so a hidden course never reserves a slot.
export function passesFilters(n) {
  // Stub/external courses have no level, term or section data of their
  // own, so only the external-prereqs toggle and the highlights apply.
  if (n.stub && !store.showStubs) return false;
  // n.degreeLevel is null for stubs and for a merged 4xy/6xy course whose
  // two numbers both run this term (see termView() in course-utils.js) —
  // both pass either level.
  if (n.degreeLevel && !store.degree.has(n.degreeLevel)) return false;
  if (!n.stub && !n.terms.includes(store.term)) return false;
  if (store.openOnly && !n.stub && !hasOpenSeats(n, store.term, [...store.degree][0])) return false;
  // Mirrors the isNew/seasonOnly precedence in render.js: a course new
  // this term never also counts as "Fall or Spring only" (it only has
  // one term on record so far, which isn't a pattern yet).
  const isNew = n.firstTerm === store.term;
  const category = isNew ? "new" : n.seasonOnly ? "season" : "other";
  return store.highlight.has(category);
}

export function setTerm(term) {
  store.term = term;
  for (const n of store.nodes) Object.assign(n, termView(n, term));
}
