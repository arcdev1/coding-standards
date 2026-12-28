---
name: visual-directions
title: A menu of visual directions
summary: Sixteen visual directions that differ in concept, type, color, surface, motion, and layout, each with the apps it fits, where it fails, and how it holds up under reduced motion and in dark mode, plus the default looks that are never proposed. Read it when proposing the directions for a new visual system or a redesign (§10.1).
---

# A menu of visual directions

This menu supports the core's
[§10.1 Visual design](CODING_STANDARDS.md#101-visual-design) rule on proposing
directions. When you propose an app's two or three directions, start each one from a
different entry here and name the entry. The owner then chooses between looks that differ
in kind. Why: a model with no menu returns its default look, and a design skill run three
times returns one metaphor three times. The sources are in [`docs/sources/visual-directions.md`](https://github.com/arcdev1/coding-standards/blob/main/docs/sources/visual-directions.md).

## 1. How to use the menu

In the entries, "ground" means the page background, and "face" means a typeface. [note]

- **Use an entry as a starting point.** [judgment: people] The app's domain and users supply the specific
  hues, faces, imagery, and copy. Two apps that start from the same entry should end with
  two systems that no one would confuse.
- **Pick entries that are far apart.** [judgment: people] Two directions taken from similar entries (Swiss
  grid and the ledger, for example) give the owner one choice in two variants. Aim for
  directions that differ in three ways: the ground (light, mid, or dark), the class of
  display type, and how much of the screen the color takes.
- **Follow "Fits".** [judgment: design] An entry marked _public pages only_ is a look for a site. On a screen
  that someone operates all day it costs speed and attention. A tool may still use one
  element of it (a cinematic sign-in page, a grain texture on an empty state) while the
  working screens follow another entry.
- **Name the color posture**, which is how the color is spread over the screen. [judgment: people] Each entry
  gives one of four:
  - _restrained_: an accent on under about 5% of a screen
  - _committed_: one color covers 30 to 60% of the surface
  - _full_: three or four named colors share the surface
  - _drenched_: the ground itself is the color
- **Do not default to the overused faces.** [judgment: people] §18 lists the faces that models choose whatever the brief.
  Each entry suggests a type class and a few open faces as examples. Choose from the class.
  Prefer a face from the subject's world to one of the examples.
- **Meet §10.1 with every entry.** [check: accessibility-check, color-literal; judgment: people] That means contrast at WCAG AA in both themes, a visible
  focus ring, semantic tokens, and motion that stops under `prefers-reduced-motion`. An
  entry's texture or motion never excuses a failure on any of them. The "Fails" line names
  where each entry tends to break them.

| #   | Entry              | Ground       | Display type           | Color posture | Fits                         |
| --- | ------------------ | ------------ | ---------------------- | ------------- | ---------------------------- |
| 2   | Swiss grid         | light        | heavy grotesk          | committed     | tools, public pages          |
| 3   | Blueprint          | mid, blue    | condensed sans         | drenched      | technical tools, docs        |
| 4   | Ledger             | light, cool  | tabular sans           | restrained    | finance and data-dense tools |
| 5   | Wayfinding         | light        | signage sans           | full          | consumer apps, tools         |
| 6   | Industrial utility | mid, grey    | condensed industrial   | committed     | operations tools             |
| 7   | Color field        | mid, colored | heavy grotesk          | drenched      | consumer apps, public pages  |
| 8   | Risograph          | light        | heavy grotesk          | full          | playful and craft, public    |
| 9   | Raw web            | light        | system faces           | restrained    | tools, personal sites        |
| 10  | Deco geometry      | dark, jewel  | geometric display      | committed     | events, hospitality          |
| 11  | Cut paper          | light        | rounded heavy sans     | full          | consumer apps, family, play  |
| 12  | Illustrated world  | any          | lettered display       | full          | consumer apps, public pages  |
| 13  | Open canvas        | any          | quiet sans             | restrained    | creative tools, portfolios   |
| 14  | Kinetic type       | solid        | variable display       | committed     | public pages only            |
| 15  | Grain and glow     | dark         | wide display           | full          | public pages only            |
| 16  | Cinematic chapters | photographic | condensed or fine sans | restrained    | public pages only            |
| 17  | Object in space    | dark or mid  | geometric sans         | restrained    | public product pages only    |
| 18  | Do not propose     |              |                        |               |                              |

## 2. Swiss grid

Information set on a strict modular grid, where alignment and scale do the work that
decoration does elsewhere. [note]

- **Type.** One heavy grotesk, flush left and ragged right, at a wide range of sizes:
  very large for page titles, small and dense for everything else (Archivo, Schibsted
  Grotesk, Hanken Grotesk).
- **Color.** White or a cool light grey, black type, and one committed field color
  (vermilion, cobalt, or a yellow) that fills whole blocks.
- **Surface.** Flat, with no shadows, no radius, and rules only where the grid needs them.
- **Motion.** Almost none: state changes cut or fade in under 150 ms.
- **Layout.** A visible 6- or 12-column grid; headings hang in their own column;
  large empty areas are part of the composition.
- **Fits:** data-dense tools, documentation, public pages for a firm or a
  conference.
- **Fails:** in a tool, a committed red field looks like an error state. Pick a field color
  the status palette does not use. Tight grids break at 390px unless the columns are
  designed to collapse.
- **Reduced motion and dark mode.** Little motion to remove. Dark mode inverts to
  near-black with white type, and the field color keeps its hue at a lighter step.

## 3. Blueprint

A technical drawing: white linework on a deep blue ground, with dimensions and
annotations as interface elements. [note]

- **Type.** A condensed technical sans for labels and headings (Barlow Condensed,
  Saira Condensed), a mono for measured values only (Martian Mono, Azeret Mono).
- **Color.** Drenched Prussian or cobalt blue ground, white and pale-blue lines and
  type, one warm signal (amber) for the item that needs action.
- **Surface.** A faint construction grid, hairline borders, dimension lines and
  leader arrows as dividers and callouts.
- **Motion.** Lines draw in once when a diagram first appears; everything else is
  still.
- **Layout.** Panels framed like drawing sheets, with a title block (name, revision,
  date) in one corner.
- **Fits:** engineering and infrastructure tools, internal documentation, architecture
  diagrams.
- **Fails:** long text on a saturated blue is tiring to read, so keep body copy panels a
  step lighter. A grid texture under text lowers contrast, so stop it at text containers.
- **Reduced motion and dark mode.** Lines appear drawn. The blue ground is already
  dark; the light theme is the printed sheet: white paper, blue linework, the same signal.

## 4. Ledger

Ruled paper that holds figures, built for reading numbers down a column. [note]

- **Type.** A sans with true tabular figures for everything (Source Sans 3, Chivo,
  Public Sans), with weight and size to separate levels.
- **Color.** Cool white, ruled lines in a pale green-grey, one bank-note green as
  the restrained accent, red kept for negatives and errors.
- **Surface.** Horizontal rules that separate the rows, a double rule above totals,
  no cards.
- **Motion.** None beyond focus and a brief highlight on a changed value.
- **Layout.** Wide tables as the main surface, numbers right-aligned, totals pinned,
  filters in a narrow column at the side.
- **Fits:** finance, timesheets, inventory, any tool whose main job is reading and
  entering figures.
- **Fails:** on a phone a 10-column ledger needs a designed card or row-detail view.
  Green against red needs a second cue (sign, icon) for color-blind readers.
- **Reduced motion and dark mode.** The highlight becomes a static tint. Dark mode
  uses a green-black ground with grey rules; check rule contrast at 3:1.

## 5. Wayfinding

The signage system of a transit network or a hospital: each section has a color, a
pictogram, and a short name, and the reader always knows where they are. [note]

- **Type.** A high-legibility signage sans with open apertures (Atkinson
  Hyperlegible, Overpass, Lexend).
- **Color.** A full palette of four to six saturated route colors on white, each
  assigned to one area of the app; neutrals do not draw attention.
- **Surface.** Rounded plates and pill badges like enamel signs; pictograms drawn
  in one stroke weight.
- **Motion.** Short directional slides that show where a navigation step went.
- **Layout.** A persistent route bar or color-coded side nav; every page heading
  carries its area's plate.
- **Fits:** consumer apps with several distinct areas, booking and scheduling, tools
  that new staff learn on the job.
- **Fails:** color alone cannot identify the route, so always show the pictogram and name
  with it. Check six saturated colors on white one by one for AA on text.
- **Reduced motion and dark mode.** Slides become cuts. Dark mode keeps the route
  hues and darkens the ground; plates keep light text on the route color.

## 6. Industrial utility

The look of a factory floor: raw concrete grey, safety orange, stencil labels, and controls
that look usable with a gloved hand. [note]

- **Type.** A condensed industrial sans for headings (Big Shoulders Display, Archivo
  Narrow), a plain sans for body.
- **Color.** Mid-grey concrete ground, black type, safety orange committed to actions
  and the current item; hazard yellow kept for warnings.
- **Surface.** Hard edges, thick borders, hazard striping only on destructive or
  dangerous controls.
- **Motion.** Mechanical: short, linear, with a visible end stop.
- **Layout.** Large hit targets, panels in a fixed rack, status set large.
- **Fits:** operations, logistics, field and maintenance tools, anything used on a
  tablet in a warehouse or a plant.
- **Fails:** mid-grey grounds make AA contrast tight for secondary text. Hazard
  stripes used as decoration teach users to ignore them.
- **Reduced motion and dark mode.** Motion is already short and can stop. Dark mode
  uses a graphite ground, keeps the orange, and lightens grey text.

## 7. Color field

One saturated color is the ground of the whole app, and every surface is a tint or
shade of it. [note]

- **Type.** A heavy grotesk with character (Bricolage Grotesque, Familjen Grotesk),
  set large on the color.
- **Color.** Drenched: the brand hue fills the background, cards are lighter or
  darker steps of the same hue, and one contrasting hue marks actions.
- **Surface.** Flat tonal layers; depth comes from value steps instead of shadow.
- **Motion.** Color transitions between sections or states, kept slow and broad.
- **Layout.** Large blocks, few of them per screen, square-cropped images.
- **Fits:** consumer apps with a strong brand, music and media, public pages.
- **Fails:** dark and light text cannot both meet AA on a mid-value hue, so pick a hue that
  is clearly dark or clearly light. Long sessions on a saturated ground are tiring, so
  dense tools need a calmer work area inside the field.
- **Reduced motion and dark mode.** Color transitions become instant. Dark mode keeps
  the hue and drops its value; a hue that only works light fails this entry.

## 8. Risograph

Two or three fluorescent inks printed slightly out of register on rough stock, with
halftone images. [note]

- **Type.** A heavy grotesk or a quirky display face (Rubik, Archivo Black), body in a
  plain sans.
- **Color.** Full: fluorescent pink, medium blue, and yellow over off-white, with
  overprint where two inks cross.
- **Surface.** Halftone dots on images, a paper-grain texture, offset color layers.
- **Motion.** A small misregistration shift on hover; nothing autonomous.
- **Layout.** Loose, poster-like stacking with overlaps, cut-out images.
- **Fits:** playful and craft apps, community and event pages, zines, small shops.
- **Fails:** misregistered text and fluorescent ink on off-white both fail contrast in body
  copy, so keep the effect on display type and images. Grain textures as large images add
  download size, so use a small tiled image or an SVG filter.
- **Reduced motion and dark mode.** Hover shifts stop. Dark mode prints on black
  stock: inks stay fluorescent, overprint switches to a screen blend.

## 9. Raw web

The page as a document with its structure exposed: system faces, default-looking
links, visible borders, and no decoration that the browser did not supply. [note]

- **Type.** System stacks (`system-ui`, `ui-monospace`, `ui-serif`) at a small set of
  sizes.
- **Color.** Restrained: white, black, link blue, visited purple; one more color at
  most.
- **Surface.** One-pixel borders, no radius, no shadow, native form controls.
- **Motion.** None.
- **Layout.** Single column or a plain table layout, content first, navigation as a
  list of links.
- **Fits:** internal tools, documentation, personal sites, apps whose users value
  speed above polish.
- **Fails:** it looks unfinished to a consumer audience. It easily becomes the neo-brutalist
  cliché (hard offset shadows, black boxes on flat saturated color), which §18 lists as a
  default look.
- **Reduced motion and dark mode.** Nothing moves. Dark mode follows
  `color-scheme: light dark` and the system colors.

## 10. Deco geometry

Symmetry, stepped geometric ornament, and metallic accents on a deep jewel ground. [note]

- **Type.** A geometric display face with high stroke contrast or inline detail
  (Poiret One, Limelight), a geometric sans for body (Josefin Sans, Jost).
- **Color.** Deep emerald, sapphire, or oxblood ground, brass or gold committed to
  frames and headings, ivory type.
- **Surface.** Thin double frames, fan and chevron ornaments at section breaks,
  a fine metallic gradient on rules only.
- **Motion.** Ornament unfolds symmetrically once on load.
- **Layout.** Centered, symmetrical compositions, framed panels, generous margins.
- **Fits:** events, hospitality, invitations, premium consumer products.
- **Fails:** thin display faces lose legibility below about 24px. Gold on a dark ground
  looks rich but often fails AA for small text.
- **Reduced motion and dark mode.** Ornament appears complete. The entry is dark
  first; its light theme is ivory paper with deep jewel type and the same brass.

## 11. Cut paper

Layers of bright cut paper and soft clay shapes with real, offset shadows: tactile,
friendly, and a little toy-like. [note]

- **Type.** A rounded heavy sans (Baloo 2, Fredoka, Nunito).
- **Color.** Full primary and secondary inks on a light ground, each layer one flat
  color.
- **Surface.** Stacked layers with soft directional shadows, generous radius, shapes
  with a slightly irregular edge.
- **Motion.** Springy press and release on controls; layers lift on hover.
- **Layout.** Large touch targets, cards that look physical, a playful but
  predictable grid.
- **Fits:** family and kids' apps, learning, habit and fitness trackers, onboarding.
- **Fails:** shadows and radius on everything give dense data no room, so keep tables
  flat. Spring motion repeated on every tap becomes tiring.
- **Reduced motion and dark mode.** Springs become a color change on press. Dark mode
  uses deep-colored paper (navy, aubergine) with brighter inks; shadows become
  lighter rims.

## 12. Illustrated world

A commissioned or drawn set of illustrations gives the app its identity: characters, spot
drawings, and hand-lettered headings that make the app feel made by people. [note]

- **Type.** A lettered or brush display face for headings (from the illustrator, or
  Caveat Brush and Patrick Hand as stand-ins), a friendly sans for body.
- **Color.** Full, taken from the illustrations' palette; the UI around the drawings
  stays neutral so they stand out.
- **Surface.** Hand-drawn borders and icons in the same line, paper or flat ground as
  the illustration style needs.
- **Motion.** Small idle loops and micro-interactions on illustrated elements, such
  as a character reacting to a completed task.
- **Layout.** Illustrations hold the empty states, onboarding, and section headers;
  working screens stay conventional.
- **Fits:** consumer apps, community products, public pages that need warmth.
- **Fails:** it needs real illustration work, because generated or clip-art drawings look
  generic. Lettered faces fail in body text and long labels.
- **Reduced motion and dark mode.** Idle loops stop on a resting frame. Each
  illustration needs a dark variant with adjusted fills. A white-background drawing
  placed on a dark ground fails.

## 13. Open canvas

The content sits on a large plane that the user pans and zooms, arranged by meaning
or by the user, instead of a stack of pages. [note]

- **Type.** One quiet sans for everything (Figtree, Albert Sans); the arrangement
  gives the app its character.
- **Color.** Restrained: a neutral plane, items colored by type or owner.
- **Surface.** Items float with light shadows or outlines; a subtle dot grid gives
  scale.
- **Motion.** Smooth pan and zoom, items rearranging with layout animation.
- **Layout.** A spatial map, with a list or outline view as a second way in.
- **Fits:** whiteboards, mind-mapping, planning and rehearsal tools, portfolios.
- **Fails:** finding items and using the keyboard are hard on a free plane. The list view is
  therefore required, and every item is reachable by Tab. Performance degrades with
  thousands of items.
- **Reduced motion and dark mode.** Pan and zoom jump to their target; rearranging
  cuts. Dark mode is a dark plane with the same item colors at a lighter step.

## 14. Kinetic type

_Public pages only._ Type at the size of the viewport fills the page, and it moves:
words stretch, shift weight, or assemble as the reader scrolls. [note]

- **Type.** A variable display face with weight or width axes (Anybody, Roboto Flex,
  Big Shoulders Display) for statements; a plain sans for anything a visitor reads.
- **Color.** Committed: one solid ground per section, black and white or a single
  strong hue.
- **Surface.** Flat, with no imagery beyond the letterforms.
- **Motion.** Scroll-linked changes to the variable axes, text reveals, horizontal
  runs of type.
- **Layout.** One statement per screen, followed by conventional content sections.
- **Fits:** launches, portfolios, campaign pages.
- **Fails:** scroll-linked motion is slow on low-end phones, and harms users with
  vestibular disorders unless it stops. Text split into spans for animation must
  still read as one string to a screen reader.
- **Reduced motion and dark mode.** Each statement renders at its final weight and
  width, and nothing tracks scroll. Dark mode swaps ground and type.

## 15. Grain and glow

_Public pages only._ Glowing, saturated shapes on a dark, noisy ground, with
chromatic fringes and negative-color effects: polished light against a raw texture. [note]

- **Type.** A wide or extended display face (Unbounded, Krona One), body in a neutral
  sans.
- **Color.** Full: two or three saturated gradient forms over a muted dark ground.
- **Surface.** Film grain, blur, chromatic aberration on edges, occasional inverted
  regions.
- **Motion.** Gradient forms drift slowly; grain may flicker.
- **Layout.** A centered statement over the glow, then quieter content.
- **Fits:** music, events, creative studios, launches.
- **Fails:** blur and animated grain are slow to paint, so render them once to an image or a
  single canvas. Text over shifting gradients loses contrast, so put it on a solid layer. On
  a working screen the look distracts from the task.
- **Reduced motion and dark mode.** Forms and grain hold still. The entry is dark;
  its light theme is a pale noisy ground with the same hues desaturated.

## 16. Cinematic chapters

_Public pages only._ Full-bleed photography or video with large, simple type, and a
page that unfolds in chapters, some of them scrolling sideways. [note]

- **Type.** A condensed or fine wide sans at large size over images (Antonio, Tenor
  Sans), a plain sans for body.
- **Color.** Restrained: the imagery supplies the color; type is white or black with
  one accent.
- **Surface.** Edge-to-edge images, dark scrims where type sits.
- **Motion.** Cuts between shots, horizontal galleries or timelines inside a vertical
  page, slow pans on still images.
- **Layout.** Full-viewport chapters, each one image and one message.
- **Fits:** hospitality, travel, film, places, products with strong photography.
- **Fails:** heavy media slows loading, so poster frames, compressed video, and lazy loading
  are required. Sideways scroll confuses trackpad and keyboard users unless buttons and
  arrow keys also work. The look needs real photography.
- **Reduced motion and dark mode.** Video shows its poster frame and a play control;
  sideways chapters become a vertical stack. Scrims keep type legible in both themes.

## 17. Object in space

_Public product pages only._ A 3D model of the product, or an abstract form, that the
visitor turns, tilts, or explores with the pointer and scroll. [note]

- **Type.** A clean geometric sans (Sora, Lexend) that stays out of the object's way.
- **Color.** Restrained: the object carries the color and material; the ground is
  dark or a mid tone that flatters it.
- **Surface.** Real lighting and reflections on the object, flat everywhere else.
- **Motion.** The object responds to pointer and scroll; scenes transition as the
  page advances.
- **Layout.** The object at the center of each screen, short text beside it.
- **Fits:** physical products, hardware, visual identities with a signature form.
- **Fails:** WebGL is heavy, drains the battery, and shows a blank screen when the GPU path
  fails. A static image fallback is required, and no content may depend on the 3D scene.
- **Reduced motion and dark mode.** The object renders as a still image at a chosen
  angle. Each theme needs its own lighting and ground.

## 18. Do not propose

Never propose one of these looks as one of the two or three directions. [judgment: people] A model produces them by
default, so a direction that matches one gives the owner no choice. An owner who asks for one by
name gets it.

- **Warm paper and serif.** [judgment: people] An off-white or cream ground near `#F4F1EA`, near-black
  ink, a serif display (Newsreader, Fraunces, Instrument Serif, Playfair Display,
  Cormorant), one terracotta or clay accent, hairline rules, A to Z letter gutters
  or index columns down the margin, small tracked capitals above headings, and mono
  metadata joined by middle dots. Its broadsheet variant adds dense newspaper
  columns and zero radius.
- **The shadcn default.** [judgment: people] Slate or zinc neutrals, one indigo or violet accent, Geist
  or Inter, `rounded-lg` cards each with the same soft grey shadow, and every
  section cut into identical cards with a gradient wash behind the hero.
- **Near-black and one neon.** [judgment: people] A `#0B0B0B` ground with one acid-green, cyan, or
  vermilion accent and glowing edges.
- **Neo-brutalist kit.** [judgment: people] Flat saturated fields, black boxes, hard offset shadows, and
  heavy condensed display type.

Use these faces in a direction only with a reason specific to the app, because models choose them
whatever the brief: [waiting] Fraunces, Playfair Display, Cormorant, Lora,
Newsreader, Instrument Serif, Syne, Space Grotesk, Space Mono, IBM Plex, Inter as a
display face, Geist, DM Sans, DM Serif, Outfit, and Plus Jakarta Sans.
