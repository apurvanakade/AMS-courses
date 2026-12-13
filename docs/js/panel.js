// The course detail side panel: building its DOM from a selected node,
// and the drag-to-resize handle on its left edge.

import { store } from "./store.js";
import { LEVEL_LABEL } from "./constants.js";
import { termKey, sectionAtLevel, seatsLines } from "./course-utils.js";
import { draw } from "./render.js";
import { resizeCanvas } from "./camera.js";

const panel = document.getElementById("panel");
const panelBody = document.getElementById("panelBody");

// Called after selection changes, so the caller can persist it to the URL.
// Wired by main.js to filters.syncURL — kept as a callback (rather than
// importing filters.js directly) so this module doesn't need to know
// anything about URL state.
let onSelectionChange = () => {};

export function initPanel(onChange) {
  onSelectionChange = onChange;
  document.getElementById("closePanel").addEventListener("click", deselect);
  initPanelResize();
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "text") node.textContent = v;
    else if (k === "class") node.className = v;
    else node.setAttribute(k, v);
  }
  for (const c of children) node.appendChild(c);
  return node;
}

function courseLink(code) {
  const n = store.nodeById.get(code);
  const shown = n ? n.label : code;
  const label = n && n.title ? `${shown} — ${n.title}` : shown;
  const a = el("a", { class: "course-link", text: label });
  a.addEventListener("click", () => { if (n) selectNode(n); });
  return a;
}

function reqBlock(entries, prefix) {
  if (!entries.length) return null;
  const wrap = document.createElement("div");
  for (const req of entries) {
    const line = el("div", { class: "req-line" });
    const label = req.is_exclusion ? "Cannot also take: " : prefix;
    line.appendChild(document.createTextNode(label));
    renderTree(req.logic, line);
    wrap.appendChild(line);
    if (req.description) {
      const note = el("span", { class: "note", text: req.description });
      wrap.appendChild(note);
    }
  }
  return wrap;
}

function renderTree(node, container) {
  if (node.type === "COURSE") { container.appendChild(courseLink(node.course)); return; }
  const joiner = node.type === "ALL" ? " and " : " or ";
  node.children.forEach((c, i) => {
    if (i > 0) container.appendChild(document.createTextNode(joiner));
    const wrapParens = c.type !== "COURSE";
    if (wrapParens) container.appendChild(document.createTextNode("("));
    renderTree(c, container);
    if (wrapParens) container.appendChild(document.createTextNode(")"));
  });
}

export function deselect() {
  clearSelection();
  onSelectionChange();
}

// Closes the panel without onSelectionChange(), for a caller that records
// the URL itself (applyFilters() closing it on a course its filters hide,
// so one filter change adds one history entry, not two).
export function clearSelection() {
  panel.classList.remove("open");
  store.selected = null;
  resizeCanvas(); // closing the panel grows #canvasWrap back; see selectNode()
  draw();
}

export function selectNode(n) {
  const wasOpen = panel.classList.contains("open");
  store.selected = n;
  panel.classList.add("open");
  if (!wasOpen) resizeCanvas(); // opening the panel shrinks #canvasWrap via flexbox;
                                 // the canvas's pixel size only updates on a real window
                                 // resize otherwise, so it would keep covering the panel
  renderPanel(n);
  onSelectionChange();
  draw();
}

// Re-renders the open panel after a term or level change (its code, level
// and sections depend on the term; which sections are faded, on the
// level). Unlike selectNode(), it leaves
// the selection — and so the URL and history — alone.
export function refreshPanel() {
  if (store.selected) renderPanel(store.selected);
}

function renderPanel(n) {
  panelBody.innerHTML = "";

  panelBody.appendChild(el("div", { class: "code", text: n.label }));
  panelBody.appendChild(el("div", { class: "title", text: n.title || (n.stub ? "Referenced course (outside AMS scrape scope)" : "") }));

  const meta = el("div", { class: "meta" });
  if (n.col) meta.appendChild(el("span", { text: LEVEL_LABEL[n.col] || n.col }));
  // levelText: for a merged course shown as one number this term, that
  // number's half of the pair's combined "… / …" level (see termView()).
  if (n.levelText) meta.appendChild(el("span", { text: n.levelText }));
  if (n.credits) meta.appendChild(el("span", { text: n.credits + " cr" }));
  if (n.department) meta.appendChild(el("span", { text: n.department.replace(/^EN |^AS /, "") }));
  const currentSections = (n.sections || []).filter(s => s.term === store.term);
  // Cross-listing is derived from what actually runs this term, not JHU's
  // own CrossListed flag (set on courses with no partner section, and
  // unset on some that have one). Only a merged 4xy/6xy node has a known
  // partner: badge it when both numbers have sections this term. When only
  // one does, the node is shown as that number alone (see termView()).
  if (n.combined) meta.appendChild(el("span", { text: `Cross-listed ${n.id.split(".").pop()}` }));
  const isNew = n.firstTerm === store.term;
  if (n.seasonOnly && !isNew) meta.appendChild(el("span", { text: `${n.seasonOnly} only` }));
  if (isNew) meta.appendChild(el("span", { text: "New this term" }));
  panelBody.appendChild(meta);

  if (currentSections.length) {
    panelBody.appendChild(el("h3", { text: `Sections — ${store.term}` }));
    const table = el("table", { class: "sections" });
    const thead = el("tr");
    for (const h of ["Sec", "Instructor(s)", "Meets", "Building", "Seats", ""]) {
      thead.appendChild(el("th", { text: h }));
    }
    table.appendChild(thead);
    const level = [...store.degree][0];
    const sorted = [...currentSections].sort((a, b) =>
      (a.offering_code + a.section).localeCompare(b.offering_code + b.section));
    for (const s of sorted) {
      // Sections of the level not selected don't count toward the course
      // having open seats (see hasOpenSeats()), so they're drawn fainter.
      const otherLevel = !sectionAtLevel(n, s, level);
      const row = el("tr", otherLevel
        ? { class: "other-level", title: `A ${level === "Graduate" ? "undergraduate" : "graduate"} section` }
        : {});
      // A merged 4xy/6xy course's sections come from two different course
      // codes (see build_database.py's merge_grad_undergrad_pairs()) — tag
      // each section with the short number (e.g. "420") it was scraped
      // under so grad/undergrad sections stay distinguishable. Only needed
      // when both numbers run this term.
      const secLabel = n.combined
        ? `${s.offering_code.split(".").pop()}-${s.section || ""}`
        : (s.section || "");
      row.appendChild(el("td", { class: "section-term", text: secLabel }));
      row.appendChild(el("td", { class: "section-instructors", text: (s.instructors || []).join(", ") }));
      row.appendChild(el("td", { class: "section-meetings", text: s.meetings || "" }));
      row.appendChild(el("td", { text: s.building || "" }));
      row.appendChild(el("td", {}, seatsLines(s).map(line => el("div", { text: line }))));
      const linkCell = el("td");
      if (s.syllabus_url) {
        linkCell.appendChild(el("a", {
          class: "course-link", text: "Syllabus",
          href: s.syllabus_url, target: "_blank", rel: "noopener noreferrer",
        }));
      }
      row.appendChild(linkCell);
      table.appendChild(row);
    }
    const scroll = el("div", { class: "table-scroll" }, [table]);
    panelBody.appendChild(scroll);
  }

  if (n.description) {
    panelBody.appendChild(el("h3", { text: "Description" }));
    panelBody.appendChild(el("div", { class: "desc", text: n.description }));
  }

  const preBlock = reqBlock(n.prerequisites || [], "Requires: ");
  if (preBlock) {
    panelBody.appendChild(el("h3", { text: "Prerequisites" }));
    panelBody.appendChild(preBlock);
  }

  const unlocks = store.edges.filter(e => e.type === "prerequisite" && e.source.id === n.id).map(e => e.target.id);
  const excludedBy = store.edges.filter(e => e.type === "exclusion" && (e.source.id === n.id || e.target.id === n.id))
    .map(e => (e.source.id === n.id ? e.target.id : e.source.id));

  if (unlocks.length) {
    panelBody.appendChild(el("h3", { text: "Is a prerequisite for" }));
    const list = document.createElement("div");
    Array.from(new Set(unlocks)).forEach(code => { list.appendChild(courseLink(code)); list.appendChild(document.createElement("br")); });
    panelBody.appendChild(list);
  }
  if (excludedBy.length) {
    panelBody.appendChild(el("h3", { text: "Mutually exclusive with" }));
    const list = document.createElement("div");
    Array.from(new Set(excludedBy)).forEach(code => { list.appendChild(courseLink(code)); list.appendChild(document.createElement("br")); });
    panelBody.appendChild(list);
  }

  const otherTerms = (n.terms || []).filter(t => t !== store.term);
  if (otherTerms.length) {
    panelBody.appendChild(el("h3", { text: "Also offered" }));
    const sorted = [...otherTerms].sort((a, b) => termKey(b) - termKey(a));
    panelBody.appendChild(el("div", { class: "termlist", text: sorted.join(", ") }));
  }
}

// Drag the panel's left edge to resize it — the canvas shrinks/grows to
// match, same as it does when the panel opens/closes.
function initPanelResize() {
  const panelResizer = document.getElementById("panelResizer");
  let resizingPanel = false, resizeStartX = 0, resizeStartWidth = 0;
  panelResizer.addEventListener("pointerdown", e => {
    resizingPanel = true;
    resizeStartX = e.clientX;
    resizeStartWidth = panel.getBoundingClientRect().width;
    panelResizer.classList.add("dragging");
    panelResizer.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  panelResizer.addEventListener("pointermove", e => {
    if (!resizingPanel) return;
    const maxWidth = Math.max(340, window.innerWidth * 0.7);
    const width = Math.min(maxWidth, Math.max(280, resizeStartWidth + (resizeStartX - e.clientX)));
    panel.style.width = width + "px";
    resizeCanvas();
    draw();
  });
  function endPanelResize(e) {
    if (!resizingPanel) return;
    resizingPanel = false;
    panelResizer.classList.remove("dragging");
    panelResizer.releasePointerCapture(e.pointerId);
  }
  panelResizer.addEventListener("pointerup", endPanelResize);
  panelResizer.addEventListener("pointercancel", endPanelResize);
}
