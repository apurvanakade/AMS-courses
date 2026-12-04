// Filter state (search text, term, degree levels, external-prereq toggle),
// the URL <-> state round-trip, and the DOM wiring for the filter controls.
//
// Level/term/highlight/external and the focused course (if any) round-trip through
// the query string, so a reload, a shared link, or the browser's
// back/forward buttons all restore the same view. Hover and in-progress
// search text are deliberately excluded: too transient to belong in history.

import { store, setTerm } from "./store.js";
import { computeDefaultTerm } from "./course-utils.js";
import { relayout } from "./layout.js";
import { centerOn } from "./camera.js";
import { draw } from "./render.js";
import { selectNode, deselect, clearSelection, refreshPanel } from "./panel.js";

const statusEl = document.getElementById("status");
const searchInput = document.getElementById("search");
const searchWrap = document.querySelector(".search-wrap");
const searchClear = document.getElementById("searchClear");
const termSelect = document.getElementById("termFilter");
const stubToggle = document.getElementById("stubToggle");
const stubChip = document.getElementById("stubChip");

let suppressHistory = false;

function syncURL(push) {
  if (suppressHistory) return;
  const params = new URLSearchParams();
  params.set("level", Array.from(store.degree).join(","));
  params.set("highlight", Array.from(store.highlight).join(","));
  params.set("term", store.term);
  if (store.showStubs) params.set("external", "1");
  const focus = store.selected || store.searchFocus;
  if (focus) params.set("focus", focus.id);
  const url = `${location.pathname}?${params.toString()}`;
  if (push) history.pushState({}, "", url);
  else history.replaceState({}, "", url);
}

function restoreFromParams(params) {
  // Level is a one-of toggle. An old link naming both levels
  // ("Undergraduate,Graduate") keeps its first one.
  const level = (params.get("level") || "").split(",")[0];
  store.degree = new Set([level === "Graduate" ? "Graduate" : "Undergraduate"]);
  const highlight = params.get("highlight");
  store.highlight = new Set(highlight ? highlight.split(",").filter(Boolean) : ["new", "season", "other"]);
  const term = params.get("term");
  setTerm(store.allTerms.includes(term) ? term : computeDefaultTerm(store.allTerms));
  store.showStubs = params.get("external") === "1";

  document.querySelectorAll("#degreeLegend .chip[data-degree]").forEach(chip => {
    const on = store.degree.has(chip.dataset.degree);
    chip.querySelector("input").checked = on;
    chip.classList.toggle("active", on);
  });
  document.querySelectorAll("#highlightLegend .chip[data-highlight]").forEach(chip => {
    const on = store.highlight.has(chip.dataset.highlight);
    chip.querySelector("input").checked = on;
    chip.classList.toggle("active", on);
  });
  termSelect.value = store.term;
  stubToggle.checked = store.showStubs;
  stubChip.classList.toggle("active", store.showStubs);

  relayout();
  applyFilters(false);

  const focusNode = store.nodeById.get(params.get("focus"));
  // A focus= naming a course the URL's own filters hide (e.g. a merged
  // 4xy/6xy course under Undergraduate in a term only its 6xy runs) opens
  // nothing, matching applyFilters() closing the panel on such a course.
  // The search text isn't in the URL, so it doesn't count here.
  if (focusNode && focusNode.passesFilters) { selectNode(focusNode); centerOn(focusNode, 1.6); }
  else deselect();
  draw();
}

function applyFilters(pushHistory) {
  const q = store.search.trim().toLowerCase();
  let matchedNode = null, matchCount = 0;
  let selectedFilteredOut = false;
  for (const n of store.nodes) {
    let visible = true;
    if (!store.showStubs && n.stub) visible = false;
    // n.degreeLevel is null for stub/external courses (no registrar level
    // data) and for a merged 4xy/6xy course whose two numbers both run this
    // term (see termView() in course-utils.js) — both pass either level.
    if (visible && n.degreeLevel && !store.degree.has(n.degreeLevel)) visible = false;
    // n.terms is always empty for stub/external courses (no term data of
    // their own); exempt them here too, matching nodesForLayout().
    if (visible && !n.stub && !n.terms.includes(store.term)) visible = false;
    // Mirrors the isNew/seasonOnly precedence in render.js: a course new
    // this term never also counts as "Fall or Spring only" (it only has
    // one term on record so far, which isn't a pattern yet).
    if (visible) {
      const isNew = n.firstTerm === store.term;
      const category = isNew ? "new" : n.seasonOnly ? "season" : "other";
      if (!store.highlight.has(category)) visible = false;
    }
    // The free-text search below only dims/hides within the current view;
    // a selected course the other filters now hide closes the panel.
    n.passesFilters = visible;
    if (n === store.selected && !visible) selectedFilteredOut = true;
    if (visible && q) {
      // Only instructors teaching the currently-selected term count — an
      // instructor who taught this course in some other term shouldn't
      // surface it here, since the section shown in the panel won't be theirs.
      const instructors = n.sections
        ? n.sections.filter(s => s.term === store.term).flatMap(s => s.instructors || [])
        : [];
      const hay = (n.label + " " + (n.title || "") + " " + (n.description || "") + " " + instructors.join(" ")).toLowerCase();
      visible = hay.includes(q);
    }
    n.visible = visible;
    n.matched = q ? visible : true;
    if (q && visible) { matchCount++; matchedNode = n; }
  }
  store.activeEdges = store.edges.filter(e => e.source.visible && e.target.visible);

  // Node radius = how many currently-visible courses require this one as
  // a prerequisite (outgoing "prerequisite" edges only — not exclusion,
  // and not incoming edges). Recomputed on every filter change since the
  // count only makes sense against what's actually on screen right now.
  const outCount = new Map();
  for (const e of store.activeEdges) {
    if (e.type !== "prerequisite") continue;
    outCount.set(e.source.id, (outCount.get(e.source.id) || 0) + 1);
  }
  for (const n of store.nodes) {
    n.r = Math.max(3, Math.min(7, 3 + Math.sqrt(outCount.get(n.id) || 0)));
  }

  const shown = store.nodes.filter(n => n.visible).length;
  statusEl.textContent = `${shown} course${shown === 1 ? "" : "s"} · ${store.activeEdges.length} connection${store.activeEdges.length === 1 ? "" : "s"}`;

  if (selectedFilteredOut) clearSelection();

  store.searchFocus = matchCount === 1 ? matchedNode : null;
  if (store.searchFocus) centerOn(store.searchFocus, 1.6);
  syncURL(!!pushHistory);
  draw();
}

function initFilterControls() {
  searchInput.addEventListener("input", e => {
    store.search = e.target.value;
    searchWrap.classList.toggle("has-text", store.search.length > 0);
    applyFilters(false);
  });
  searchClear.addEventListener("click", () => {
    searchInput.value = "";
    store.search = "";
    searchWrap.classList.remove("has-text");
    applyFilters(false);
    searchInput.focus();
  });
  termSelect.addEventListener("change", e => {
    setTerm(e.target.value);
    relayout();
    applyFilters(true);
    refreshPanel(); // the open course's code, level and sections depend on the term
  });
  const degreeChips = document.querySelectorAll("#degreeLegend .chip[data-degree]");
  degreeChips.forEach(chip => {
    const input = chip.querySelector("input");
    input.addEventListener("change", () => {
      if (!input.checked) return;
      store.degree = new Set([chip.dataset.degree]);
      degreeChips.forEach(c => c.classList.toggle("active", c === chip));
      relayout();
      applyFilters(true);
    });
  });
  document.querySelectorAll("#highlightLegend .chip[data-highlight]").forEach(chip => {
    const highlight = chip.dataset.highlight;
    const input = chip.querySelector("input");
    input.addEventListener("change", () => {
      if (input.checked) store.highlight.add(highlight); else store.highlight.delete(highlight);
      chip.classList.toggle("active", input.checked);
      relayout();
      applyFilters(true);
    });
  });
  stubToggle.addEventListener("change", e => {
    store.showStubs = e.target.checked;
    stubChip.classList.toggle("active", store.showStubs);
    relayout();
    applyFilters(true);
  });
}

// Populates the term <select>'s options from the loaded graph. Called once
// after store.allTerms is known, before the first restoreFromParams().
function populateTermOptions() {
  for (const t of store.allTerms) {
    const opt = document.createElement("option");
    opt.value = t; opt.textContent = t;
    termSelect.appendChild(opt);
  }
}

// Restores state from the current address bar without writing history
// (used on load), then normalizes the address bar to the resolved state.
function initFromLocation() {
  suppressHistory = true;
  restoreFromParams(new URLSearchParams(location.search));
  suppressHistory = false;
  syncURL(false); // normalize the address bar to the resolved state, even on a fresh visit

  window.addEventListener("popstate", () => {
    suppressHistory = true;
    restoreFromParams(new URLSearchParams(location.search));
    suppressHistory = false;
  });
}

export { syncURL, applyFilters, initFilterControls, populateTermOptions, initFromLocation };
