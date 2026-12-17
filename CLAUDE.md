# CLAUDE.md

A scraper for JHU course listings, scoped to Applied Mathematics & Statistics (AMS), plus a database builder and a static visualizer that turn the scraped terms into a browsable map of how courses connect (prerequisites, exclusions).

| Piece | Role |
|---|---|
| `fetch_courses.py` | scraper: one term into `data/<Year> <Season>/` |
| `build_database.py` | extracts the connections into `db/courses.db` and `docs/graph.json` |
| `docs/` | the visualizer, published on GitHub Pages |
| `scripts/refresh_terms.py` | the daily refresh, run by `.github/workflows/refresh-courses.yml` |

## Keeping docs in sync

As part of every change (not as a followup), update this file and README.md wherever the change makes them stale: a new, removed or renamed file, a changed behavior or architectural decision, a changed import graph.

README.md's "File map" has a Mermaid diagram of `docs/js/`'s import graph (rooted at `main.js`, edges = imports) with the same per-file summaries as "docs/ (the visualizer)" below. Keep both in sync whenever a file under `docs/` is added or removed, or its imports or purpose change.

## Commands

```bash
pip install requests                                 # the only dependency (fetch_courses.py)

python3 fetch_courses.py                             # prompts for the term; blank accepts current_term()
python3 fetch_courses.py --term "Fall 2026"          # skip the prompt
python3 fetch_courses.py --term "Fall 2026" --yes    # also skip the overwrite confirmation

python3 build_database.py                            # rebuild db/courses.db + docs/graph.json from data/

python3 -m http.server                               # serve the repo root, then open http://localhost:8000/docs/
```

- No API key or registration is needed.
- No build, lint or test suite. `build_database.py` and `docs/` use only the Python/JS standard library: no `npm`, no bundler.
- The visualizer must be served over `http://`: its `fetch()` of `graph.json` fails from a `file://` open.
- After re-scraping a term, rerun `build_database.py` to regenerate `db/courses.db` and `docs/graph.json` (both gitignored, both fully reproducible).

## Automated refresh

`.github/workflows/refresh-courses.yml` runs `scripts/refresh_terms.py` as `github-actions[bot]`, then deploys `docs/`.

- **Triggers**:
  - daily at 06:00 UTC (2am Eastern Daylight Time, 1am Eastern Standard Time in winter: cron has no DST awareness);
  - `workflow_dispatch`;
  - a push to `main` touching `docs/**`, `fetch_courses.py`, `build_database.py`, `scripts/**` or the workflow file, so a change to the site or the pipeline deploys at once. Other pushes (e.g. README-only) don't trigger it.
- **What the script does**: re-fetches only the current term and the one after it (`fetch_courses.current_term()` / `next_term()`), reruns `build_database.py`, then calls `archive_stale_terms()`.
- **A term can hold zero course records** (e.g. `data/2027 Spring/`): JHU hasn't published its sections yet, and the daily run picks them up once it does.
- **What is committed**: `data/*/courses.json`, `data/*/courses.csv` and `docs/graph.json` are gitignored, because the workflow rewrites them every day.
  - `archive_stale_terms()` force-adds a term's pair on the first run after it leaves the current/next window: exactly one permanent commit, its historical record. Already-archived terms are untouched (force-adding an unchanged file is a no-op).
  - The commit/push step fires only when something is staged, so a routine refresh of the active terms produces no commit.
  - `docs/graph.json` is never committed, not even once (see "Deployment").
- **Deployment**: Pages deploys from this workflow's artifact (repo Settings → Pages → Source → GitHub Actions), not from the branch's `docs/` folder. Every run rebuilds `graph.json` and publishes the whole `docs/` folder (`actions/upload-pages-artifact` + `actions/deploy-pages`). The live site changes only once a change is pushed and the workflow runs.
- **On failure**: the workflow uploads `logs/fetch_courses.log` as the artifact `fetch-courses-log` (`actions/upload-artifact`, only if the file exists). The job never reaches the commit/push step, so this is the only way to get the traceback without rerunning the script locally.

## fetch_courses.py

- **Source**: the Typesense search backend behind JHU's public course search (https://courses.jhu.edu), not the documented SIS API (https://sis.jhu.edu/api). That API never populates `SectionDetails` (no prerequisites, restrictions or catalog descriptions) and requires a registered key.
- **Requests**, the same ones courses.jhu.edu makes:
  1. Fetch the connection info (node host + a public, search-only-scoped key that every visitor's browser downloads unauthenticated) from `https://api.sis.jhu.edu/api/coursesearch/configuration`.
  2. Query `https://{node}/collections/sections/documents/search`, paginating with `page`/`per_page` until every hit for the term is collected.
- **The filter matches `AllDepartments`, not `Department`**, as courses.jhu.edu does. Filtering on `Department` silently drops courses cross-listed into AMS from another primary department (e.g. `EN.500.113` has `Department: "EN General Engineering"` but cross-lists into every WSE department).
- **Default scope**: school `Whiting School of Engineering`, department `EN Applied Mathematics & Statistics`. `--school` / `--department` scrape another JHU department.
- **`term_to_folder()`** maps the API's term string `"Fall 2026"` to `data/2026 Fall/`: the API orders season/year, the folders year/season.
- **`current_term()`** guesses the term from today's date: Jan–Jun → `Spring {year}`, Jul–Dec → `Fall {year}`. It is the prompt's default and, with `next_term()`, picks the terms the refresh fetches, so the script and a bare manual run never disagree on "current". The visualizer's default term deliberately differs (see `computeDefaultTerm()` below).
- **Output**, per term:
  - `courses.json`: the raw Typesense section documents, one per section, each with a nested `SectionDetails` (`Prerequisites`, `Restrictions`, `CoRequisites`, the full catalog `Description`);
  - `courses.csv`: the same, flattened; list/dict fields are JSON-encoded into one cell.
- **Overwrite check**: if either output file exists, it prompts to confirm (`--yes`/`-y` skips). The check runs before the Typesense call, so declining wastes no request.
- **Errors**: if the configuration or search request fails, it appends a timestamped traceback to `logs/fetch_courses.log` (gitignored, created on first error) and exits with status 1, so the unattended daily run leaves a record to debug from.

## Data layout

`data/<Year> <Season>/` holds one `courses.json` + `courses.csv` pair per fetched term (e.g. `data/2023 Spring/`).

- A term that is no longer current or next: its pair is committed, a permanent historical record.
- The current and next term: gitignored, rebuilt by each refresh (see "Automated refresh").

## build_database.py

Reads every `data/*/courses.json` and collapses the per-term, per-section records into one row per course, extracting the relationships between courses.

### Relationships

- **Prerequisites**: JHU encodes them as a string like `"(^A[C]^OR^B[C]^)^AND^C[C]"`. Splitting on `^` gives course codes, `AND`/`OR` and parens. A few expressions mix `AND` and `OR` at one nesting depth without full parens (e.g. `EN.553.488`'s); the parser uses conventional precedence (`AND` binds tighter), since JHU's own human-readable description leaves the ambiguity unresolved.
- **Exclusions**: `IsNegative: "Y"` on a prerequisite entry.
- **`CoRequisites` is dropped.** Despite the name it is always a same-term mutual-exclusion rule ("may not be taken concurrently with"), never a true corequisite. The graph isn't scoped to one term, so it can't show "can't combine in the same term", and labelling it a generic exclusion would be wrong.

### Which courses get a node

- **Only `EN.553.*` codes are real AMS courses.** Any other code referenced as a prerequisite of an AMS course (e.g. `AS.110.202` Calculus III, or a cross-listed `EN.500`/`EN.601` course pulled in by the `AllDepartments` match) gets a stub node, even if it was scraped as its own record. Its title comes from JHU's `PrereqCoursesCatalogs` metadata or its own scraped title; with neither, it is dropped.
- **`EN.550.*` is the department's retired numbering** (now `EN.553.*`). It never appears as a scraped course, only as a stale reference in another course's prerequisite data.
  - The renumbering changed only the prefix, so a reference `EN.550.NNN` with a live `EN.553.NNN` is remapped onto it (`deprecated_map` in `build_courses()`): `EN.553.720`'s exclusion against `EN.550.620` means `EN.553.620`.
  - A reference with no live counterpart (a discontinued course) is dropped, with no stub node (`is_deprecated_code()` / `strip_codes()` in `build_courses()`).
- **500-level, 800-level and "Independent Academic Work"-level sections are dropped** before collapsing (`is_excluded()`): they are one-off student/faculty arrangements with little navigational value. Nothing references them as a prerequisite, so no dangling stub is left.

### Merged 4xy/6xy pairs

Many AMS courses are cross-listed as a 4xy undergraduate number and a 6xy graduate number with an identical title. JHU's data often records the real prerequisites under only one number and leaves the other with just a mutual "can't take both" exclusion.

- `merge_grad_undergrad_pairs()` merges each pair into one node, `EN.553.4xy/6xy`: it combines every field losslessly and remaps every course's prerequisite references (not just the pair's own) from the two old codes to the merged one.
- The node is flagged `is_merged` (SQLite column) / `merged` (graph node field).
- Its node identity (`id`, URLs, edges) is always `EN.553.4xy/6xy`. What the visualizer shows depends on the selected term (`termView()` in `docs/js/course-utils.js`, applied by `setTerm()` in `docs/js/store.js`), which sets `label`, `col`, `degreeLevel`, `levelText` (the half of the pair's combined level string matching the number shown) and `combined`:

  | Sections that term | Shown as |
  |---|---|
  | both numbers | `EN.553.4xy/6xy` in a combined color, in the 400s column (beside the 400-level courses with no 6xy partner), visible under either Undergraduate or Graduate, badged "Cross-listed 4xy/6xy" in the detail panel |
  | one number | that number alone (e.g. `EN.553.665`), in its own column, level and color, as if never merged |

- **JHU's `CrossListed` flag is not used.** It is set on courses with no partner section that term (e.g. `EN.553.665` in Spring 2026), unset on some pairs that run together, and never names the partner.

### Outputs

- **`db/courses.db`** (SQLite): the queryable source of truth.
  - Prerequisite logic is stored as a tree (`prereq_nodes`, via `parent_id`), not flattened, so `(A or B) and C` round-trips exactly.
  - `courses` and `prereq_nodes` are keyed by the collapsed course. `course_sections` instead keeps one row per section per term (`instructors`, `syllabus_url`, `max_seats`, `seats_available`, `waitlisted`, `status`, `meetings`, `building`), because one course can have many sections in a term, taught by different people.
  - `course_sections.offering_code` is the code the section was scraped under; it differs from `code` only for a merged 4xy/6xy course, where it is the original 4xy or 6xy side.
  - `course_terms` holds one `(code, term)` row per term a course is offered in; `metadata` is a key/value table holding `generated_at`.
  - `meetings` is JHU's human-readable schedule string (e.g. `"MWF 12:00PM - 12:50PM, T 9:00AM - 9:50AM"`, one comma-separated entry per meeting block), not the raw `DaysOfWeek`/`StartTime`/`EndTime` fields, which hold only a section's first block.
  - `building` is comma-separated in step with `meetings`. `ordered_building()` rebuilds it from the per-meeting `SectionDetails.Meetings` list (each entry carries its `Building`, in the order `Meetings` was built from). JHU's top-level `Building` field is not used: it is a deduped, alphabetically sorted set, out of step with `Meetings`.
- **`docs/graph.json`**: a nodes/edges flattening of the same data, fetched directly by the visualizer. Each node's `sections` array mirrors `course_sections` and is rendered as a per-section table in the detail panel.

## docs/ (the visualizer)

`docs/index.html` is a thin HTML shell. The CSS files are plain `<link>` stylesheets and the JS files are native ES modules (`docs/js/main.js`, loaded with `<script type="module">`), so there is no build step.

| File | Holds |
|---|---|
| `docs/css/theme.css` | light/dark color tokens (custom properties) |
| `docs/css/base.css` | reset and the top-level flex shell |
| `docs/css/header.css` | title bar and the filter/legend row |
| `docs/css/graph.css` | canvas, tooltip, hint/status overlays |
| `docs/css/panel.css` | the course detail side panel and its section table |
| `docs/css/loading.css` | the loading/error states shown over the canvas |
| `docs/css/mobile-warning.css` | the one-time small-screen notice |
| `docs/js/constants.js` | static lookup tables |
| `docs/js/course-utils.js` | pure term / course-code / label-text helpers with no shared state: `termView()` (a course's per-term label, column, level), `hasOpenSeats()` (a course has a registrable section in a term), `registrationOpen()` (a term is open for registration), `computeDefaultTerm()` (the default term: the latest loaded one), `seatsLines()` (a section's Seats cell) |
| `docs/js/store.js` | the one shared mutable state object (loaded graph, camera, current filters, hover/selection/search focus) that every module reads and writes through; `buildFromGraph()` populates it from a fetched `graph.json`; `setTerm()` is the one way the selected term changes (it re-applies every course's `termView()`); `passesFilters()` is the one rule for which courses are shown (every filter but the free-text search), used by the layout and `applyFilters()` |
| `docs/js/layout.js` | the static layered layout (see "Layout") |
| `docs/js/camera.js` | pan/zoom/resize and the canvas pointer/wheel wiring |
| `docs/js/render.js` | `draw()`, the only thing that touches the canvas 2D context |
| `docs/js/tooltip.js` | the hover tooltip |
| `docs/js/theme.js` | reads resolved CSS custom properties (`cssVar()`, `isDarkMode()`); wires the sun/moon theme switch (`role="switch"`), which overrides the OS light/dark preference via `[data-theme]` |
| `docs/js/ribbon.js` | the arrow toggle that collapses the header controls and filters ribbon down to just the title |
| `docs/js/panel.js` | the detail side panel's DOM and its resize handle |
| `docs/js/filters.js` | filter state, the URL query-string round-trip, the filter controls' DOM wiring (see "Filters and full courses") |
| `docs/js/mobile-warning.js` | a one-time "built for a bigger screen" notice below 992px wide, dismissed for good via localStorage (`ams-mobile-warning-dismissed`) |
| `docs/js/main.js` | entry point: wires the modules together and drives the initial `graph.json` fetch |

- **No circular imports**: where a cycle would form, a module takes a callback at init time instead of importing the other (e.g. `panel.js` takes `onSelectionChange` instead of importing `filters.js`'s URL-sync function).
- **Analytics**: `docs/index.html` loads Umami Cloud (cookieless page-view counting, so no consent banner). Its `data-domains` attribute limits tracking to `apurvanakade.github.io`, so local previews aren't counted.

### Default term

`computeDefaultTerm()` is not date-based: the visualizer opens to the latest term in `graph.json` with at least one section, and falls back to `current_term()`'s date rule only if no terms load. So once JHU publishes the next term's roster and the daily run scrapes it, the landing view advances by itself: Spring becomes the default in late October while `current_term()` still says Fall (which must stay current so the refresh keeps updating it).

### Filters and full courses

- **Level is a one-of toggle** (Undergraduate | Graduate). A `level=` URL naming both keeps the first.
- **`applyFilters()` sets each course's `full`**: the selected term is open for registration, and no section in it has a free seat while being neither canceled, closed nor waitlist-only (`sectionHasOpenSeats()`).
  - `registrationOpen()`: some section that term has a status other than Closed or Canceled. A term whose registration has closed has every section Closed or Canceled, and a past term has a blank status, so neither dims anything.
  - A merged 4xy/6xy course counts only the selected level's sections: its 4xy ones under Undergraduate, its 6xy ones under Graduate.
  - External (stub) courses are never `full`.
- **A `full` course keeps its place and is drawn dimmed** (`FULL_ALPHA`, by `render.js`), with a "No open seats this term" tooltip line. It is not a filter and not in the URL.
- **The panel's Seats column says why** (`seatsLines()`: "1/12", then "Waitlist Only (2)" on a line below) and fades a merged course's sections of the level not selected.

### Layout

Static: positions are computed once per filter change and never move on their own (no physics simulation). The only interactivity is pan/zoom/click.

- **Columns**: one per course level, the course number's hundreds digit (`EN.553.310` sits in "300s"). Each is as wide as its widest label (titles cut at `TITLE_MAX_CHARS`); its header shows the level's visible-course count, e.g. "400s (24)".
- **Order within a column**: a barycenter sweep against connected courses, to reduce crossings.
- **Vertical position**: each course sits as close as possible to the mean height of its neighbours in other columns, keeping its column's order and a one-row gap (an isotonic-regression fit per column, alternating sweeps), so a short column sits beside what it connects to, not at the midpoint.
- **Initial fit**: never zooms below `MIN_READABLE_SCALE`. A graph that doesn't fit at that zoom is aligned to the top-left and the user pans.
- **Encoding**: node fill color is the degree (two hues) with a lightness ramp across levels; edge dash pattern is the relationship (solid + arrow = prerequisite, dashed = mutually exclusive).
