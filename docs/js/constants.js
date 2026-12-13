// Static lookup tables shared across the layout and rendering modules.
// Nothing here depends on the loaded graph or on app state.

export const SEASON_ORDER = { Spring: 0, Summer: 1, Fall: 2, Intersession: 3 };

export const LEVEL_LABEL = {
  1: "100s", 2: "200s", 3: "300s", 4: "400s", 5: "500s",
  6: "600s", 7: "700s", 8: "800s", 9: "other",
};

export const EDGE_STYLE = {
  prerequisite: { dash: [], arrow: true, width: 1 },
  exclusion:    { dash: [6, 4], arrow: false, width: 1 },
};

// Color is keyed by degree (Undergraduate/Graduate — two hues, fixed) with
// an ordinal lightness ramp across the course-number column (100s
// lightest, 800s darkest) inside each hue, rather than a different hue per
// column: level and degree are two different axes, and eight distinct hues
// was more identity-work than the graph needed.
export const DEGREE_HUE = {
  Undergraduate: { h: 213, s: 68 }, // blue
  Graduate:      { h: 152, s: 45 }, // teal-green
};

// Merged 4xy/6xy undergrad/grad courses whose two numbers both run in the
// selected term (node.combined — see termView() in course-utils.js and
// merge_grad_undergrad_pairs() in build_database.py) belong to both
// degrees at once, so they're colored as a blend of both hues rather than
// either alone.
export const COMBINED_HUE = {
  h: (DEGREE_HUE.Undergraduate.h + DEGREE_HUE.Graduate.h) / 2,
  s: (DEGREE_HUE.Undergraduate.s + DEGREE_HUE.Graduate.s) / 2,
};

export const ROW_HEIGHT = 28;

// Columns are sized to their widest label: LEVEL_GAP between levels,
// titles cut at TITLE_MAX_CHARS, and the label font both layout
// (measuring) and render (drawing) use.
export const LEVEL_GAP = 48;
export const TITLE_MAX_CHARS = 34;
export const LABEL_FONT = "11px system-ui, sans-serif";
// Smallest initial zoom: labels below this are too small to read, so the
// initial fit pans instead of shrinking further.
export const MIN_READABLE_SCALE = 0.85;

// Opacity of a course with no open seats in the selected term (see
// hasOpenSeats() in course-utils.js). The legend chip in header.css matches.
export const FULL_ALPHA = 0.4;
