---
name: visual-directions
title: A menu of visual directions
summary: Sixteen visual directions that differ in concept, type, color, surface, motion, and layout, each with the apps it fits, where it fails, and how it holds up under reduced motion and in dark mode, plus the default looks that are never proposed. Read it when proposing the directions for a new visual system or a redesign (§10.1).
---

# A menu of visual directions

The menu behind the core's
[§10.1 Visual design](CODING_STANDARDS.md#101-visual-design) rule on proposing
directions. When an app proposes its two or three directions, each one starts from a
different entry here and names it, so the owner chooses between looks that differ in
kind. A model asked for a direction with no menu in front of it returns its default
look, and a design skill run three times returns one metaphor three times. Sources
are listed at the end.

## 1. How to use the menu

- **An entry is a starting point.** The app's domain and users supply the specific
  hues, faces, imagery, and copy. Two apps that start from the same entry should end
  with two systems that no one would confuse.
- **Pick entries that are far apart.** Two directions taken from neighbouring
  entries (Swiss grid and the ledger, say) give the owner one choice in two variants.
  Aim for directions that differ on ground (light, mid, or dark), on display type
  class, and on how much of the screen the color takes.
- **Respect "Fits".** An entry marked _public pages only_ is a site-level look: on a
  screen that someone operates all day it costs speed and attention. A tool may still
  borrow one move from it (a cinematic sign-in page, a grain texture on an empty
  state) while the working screens follow another entry.
- **Name the color posture.** Each entry gives one of four postures: _restrained_
  (an accent on under about 5% of a screen), _committed_ (one color carries 30 to
  60% of the surface), _full_ (three or four named colors share the surface), or
  _drenched_ (the ground itself is the color).
- **Look past the saturated faces.** Faces that models reach for whatever the brief
  are listed in §18. Each entry suggests a type class and a few open faces as
  examples. Choose from the class, and pick from the subject's world before the
  examples.
- **Every entry still meets §10.1.** Contrast at WCAG AA in both themes, a visible
  focus ring, semantic tokens, motion that stops under `prefers-reduced-motion`. An
  entry's texture or motion never excuses a failure on any of them, and the "Fails"
  line names where each entry tends to break them.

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
decoration does elsewhere.

- **Type.** One heavy grotesk, flush left and ragged right, at a wide range of sizes:
  very large for page titles, small and dense for everything else (Archivo, Schibsted
  Grotesk, Hanken Grotesk).
- **Color.** White or a cool light grey, black type, and one committed field color
  (vermilion, cobalt, or a yellow) that fills whole blocks.
- **Surface.** Flat. No shadows, no radius, rules only where the grid needs them.
- **Motion.** Almost none: state changes cut or fade in under 150 ms.
- **Layout.** A visible 6- or 12-column grid; headings hang in their own column;
  large negative space is part of the composition.
- **Fits:** data-dense tools, documentation, public pages for a firm or a
  conference.
- **Fails:** a committed red field reads as an error state in a tool, so pick a
  field color the status palette does not use. Tight grids break at 390px unless
  the columns collapse by design.
- **Reduced motion and dark mode.** Little motion to remove. Dark mode inverts to
  near-black with white type, and the field color keeps its hue at a lighter step.

## 3. Blueprint

A technical drawing: white linework on a deep blue ground, with dimensions and
annotations as the interface's language.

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
- **Fails:** long-form reading on a saturated blue tires the eye; keep body copy
  panels a step lighter. A grid texture under text lowers contrast, so stop it at
  text containers.
- **Reduced motion and dark mode.** Lines appear drawn. The blue ground is already
  dark; the light theme is the printed sheet: white paper, blue linework, the same signal.

## 4. Ledger

Ruled paper that holds figures, built for reading numbers down a column.

- **Type.** A sans with true tabular figures for everything (Source Sans 3, Chivo,
  Public Sans), with weight and size to separate levels.
- **Color.** Cool white, ruled lines in a pale green-grey, one bank-note green as
  the restrained accent, red kept for negatives and errors.
- **Surface.** Horizontal rules that carry the rows, a double rule above totals,
  no cards.
- **Motion.** None beyond focus and a brief highlight on a changed value.
- **Layout.** Wide tables as the main surface, numbers right-aligned, totals pinned,
  filters in a narrow column at the side.
- **Fits:** finance, timesheets, inventory, any tool whose main job is reading and
  entering figures.
- **Fails:** on a phone a 10-column ledger needs a designed card or row-detail view,
  and green-versus-red needs a second cue (sign, icon) for color-blind readers.
- **Reduced motion and dark mode.** The highlight becomes a static tint. Dark mode
  uses a green-black ground with grey rules; check rule contrast at 3:1.

## 5. Wayfinding

The signage system of a transit network or a hospital: each section has a color, a
pictogram, and a short name, and the reader always knows where they are.

- **Type.** A high-legibility signage sans with open apertures (Atkinson
  Hyperlegible, Overpass, Lexend).
- **Color.** A full palette of four to six saturated route colors on white, each
  assigned to one area of the app; neutrals stay quiet.
- **Surface.** Rounded plates and pill badges like enamel signs; pictograms drawn
  in one stroke weight.
- **Motion.** Short directional slides that show where a navigation step went.
- **Layout.** A persistent route bar or color-coded side nav; every page heading
  carries its area's plate.
- **Fits:** consumer apps with several distinct areas, booking and scheduling, tools
  that new staff learn on the job.
- **Fails:** color alone cannot carry the route, so the pictogram and name always
  travel with it. Six saturated colors on white need checking one by one for AA on
  text.
- **Reduced motion and dark mode.** Slides become cuts. Dark mode keeps the route
  hues and darkens the ground; plates keep light text on the route color.

## 6. Industrial utility

The plant floor: raw concrete grey, safety orange, stencil labels, and controls that
look like they could take a gloved hand.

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
  uses a graphite ground, orange stays, grey text lightens.

## 7. Color field

One saturated color is the ground of the whole app, and every surface is a tint or
shade of it.

- **Type.** A heavy grotesk with character (Bricolage Grotesque, Familjen Grotesk),
  set large on the color.
- **Color.** Drenched: the brand hue fills the background, cards are lighter or
  darker steps of the same hue, and one contrasting hue marks actions.
- **Surface.** Flat tonal layers; depth comes from value steps instead of shadow.
- **Motion.** Color transitions between sections or states, kept slow and broad.
- **Layout.** Large blocks, few of them per screen, square-cropped images.
- **Fits:** consumer apps with a strong brand, music and media, public pages.
- **Fails:** a mid-value hue cannot hold both dark and light text at AA, so pick a
  hue that is clearly dark or clearly light. Long sessions on a saturated ground
  fatigue; dense tools need a calmer work area inside the field.
- **Reduced motion and dark mode.** Color transitions become instant. Dark mode keeps
  the hue and drops its value; a hue that only works light fails this entry.

## 8. Risograph

Two or three fluorescent inks printed slightly out of register on rough stock, with
halftone images.

- **Type.** A heavy grotesk or a quirky display face (Rubik, Archivo Black), body in a
  plain sans.
- **Color.** Full: fluorescent pink, medium blue, and yellow over off-white, with
  overprint where two inks cross.
- **Surface.** Halftone dots on images, a paper-grain texture, offset color layers.
- **Motion.** A small misregistration shift on hover; nothing autonomous.
- **Layout.** Loose, poster-like stacking with overlaps, cut-out images.
- **Fits:** playful and craft apps, community and event pages, zines, small shops.
- **Fails:** misregistered text and fluorescent ink on off-white both fail contrast
  if used for body copy, so keep the effect on display type and images. Grain
  textures as large images cost bytes; use a small tiled image or an SVG filter.
- **Reduced motion and dark mode.** Hover shifts stop. Dark mode prints on black
  stock: inks stay fluorescent, overprint switches to a screen blend.

## 9. Raw web

The page as a document with its structure exposed: system faces, default-looking
links, visible borders, and no decoration that the browser did not supply.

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
- **Fails:** reads as unfinished to a consumer audience. It drifts toward the
  neo-brutalist cliché (hard offset shadows, black boxes on flat saturated color),
  which §18 lists as a default look.
- **Reduced motion and dark mode.** Nothing moves. Dark mode follows
  `color-scheme: light dark` and the system colors.

## 10. Deco geometry

Symmetry, stepped geometric ornament, and metallic accents on a deep jewel ground.

- **Type.** A geometric display face with high stroke contrast or inline detail
  (Poiret One, Limelight), a geometric sans for body (Josefin Sans, Jost).
- **Color.** Deep emerald, sapphire, or oxblood ground, brass or gold committed to
  frames and headings, ivory type.
- **Surface.** Thin double frames, fan and chevron ornaments at section breaks,
  a fine metallic gradient on rules only.
- **Motion.** Ornament unfolds symmetrically once on load.
- **Layout.** Centered, symmetrical compositions, framed panels, generous margins.
- **Fits:** events, hospitality, invitations, premium consumer products.
- **Fails:** thin display faces lose legibility below about 24px. Gold on a dark
  ground looks rich and often fails AA for small text.
- **Reduced motion and dark mode.** Ornament appears complete. The entry is dark
  first; its light theme is ivory paper with deep jewel type and the same brass.

## 11. Cut paper

Layers of bright cut paper and soft clay shapes with real, offset shadows: tactile,
friendly, and a little toy-like.

- **Type.** A rounded heavy sans (Baloo 2, Fredoka, Nunito).
- **Color.** Full primary and secondary inks on a light ground, each layer one flat
  color.
- **Surface.** Stacked layers with soft directional shadows, generous radius, shapes
  with a slightly irregular edge.
- **Motion.** Springy press and release on controls; layers lift on hover.
- **Layout.** Large touch targets, cards that look physical, a playful but
  predictable grid.
- **Fits:** family and kids' apps, learning, habit and fitness trackers, onboarding.
- **Fails:** shadows and radius on everything give dense data no room; keep tables
  flat. Spring motion repeated on every tap becomes tiring.
- **Reduced motion and dark mode.** Springs become a color change on press. Dark mode
  uses deep-colored paper (navy, aubergine) with brighter inks; shadows become
  lighter rims.

## 12. Illustrated world

A commissioned or drawn set of illustrations carries the identity: characters, spot
drawings, and hand-lettered headings that make the app feel made by people.

- **Type.** A lettered or brush display face for headings (from the illustrator, or
  Caveat Brush and Patrick Hand as stand-ins), a friendly sans for body.
- **Color.** Full, taken from the illustrations' palette; UI chrome stays neutral so
  the drawings lead.
- **Surface.** Hand-drawn borders and icons in the same line, paper or flat ground as
  the illustration style needs.
- **Motion.** Small idle loops and micro-interactions on illustrated elements, such
  as a character reacting to a completed task.
- **Layout.** Illustrations hold the empty states, onboarding, and section headers;
  working screens stay conventional.
- **Fits:** consumer apps, community products, public pages that need warmth.
- **Fails:** needs real illustration work; generated or clip-art drawings read as
  generic. Lettered faces fail in body text and long labels.
- **Reduced motion and dark mode.** Idle loops stop on a resting frame. Each
  illustration needs a dark variant with adjusted fills; a white-background drawing
  dropped on a dark ground fails.

## 13. Open canvas

The content sits on a large plane that the user pans and zooms, arranged by meaning
or by the user, instead of a stack of pages.

- **Type.** One quiet sans for everything (Figtree, Albert Sans); the arrangement
  carries the personality.
- **Color.** Restrained: a neutral plane, items colored by type or owner.
- **Surface.** Items float with light shadows or outlines; a subtle dot grid gives
  scale.
- **Motion.** Smooth pan and zoom, items rearranging with layout animation.
- **Layout.** A spatial map, with a list or outline view as a second way in.
- **Fits:** whiteboards, mind-mapping, planning and rehearsal tools, portfolios.
- **Fails:** findability and keyboard access are hard on a free plane, so the list
  view is required and every item is reachable by Tab. Performance degrades with
  thousands of items.
- **Reduced motion and dark mode.** Pan and zoom jump to their target; rearranging
  cuts. Dark mode is a dark plane with the same item colors at a lighter step.

## 14. Kinetic type

_Public pages only._ Type at the size of the viewport carries the page, and it moves:
words stretch, shift weight, or assemble as the reader scrolls.

- **Type.** A variable display face with weight or width axes (Anybody, Roboto Flex,
  Big Shoulders Display) for statements; a plain sans for anything a visitor reads.
- **Color.** Committed: one solid ground per section, black and white or a single
  strong hue.
- **Surface.** Flat, with no imagery beyond the letterforms.
- **Motion.** Scroll-linked changes to the variable axes, text reveals, horizontal
  runs of type.
- **Layout.** One statement per screen, followed by conventional content sections.
- **Fits:** launches, portfolios, campaign pages.
- **Fails:** scroll-linked motion is costly on low-end phones and fails users with
  vestibular disorders unless it stops. Text split into spans for animation must
  still read as one string to a screen reader.
- **Reduced motion and dark mode.** Each statement renders at its final weight and
  width, and nothing tracks scroll. Dark mode swaps ground and type.

## 15. Grain and glow

_Public pages only._ Glowing, saturated shapes on a dark, noisy ground, with
chromatic fringes and negative-color effects: polished light against a raw texture.

- **Type.** A wide or extended display face (Unbounded, Krona One), body in a neutral
  sans.
- **Color.** Full: two or three saturated gradient forms over a muted dark ground.
- **Surface.** Film grain, blur, chromatic aberration on edges, occasional inverted
  regions.
- **Motion.** Gradient forms drift slowly; grain may flicker.
- **Layout.** A centered statement over the glow, then quieter content.
- **Fits:** music, events, creative studios, launches.
- **Fails:** blur and animated grain are costly to paint, so render them once to an
  image or a single canvas. Text over shifting gradients loses contrast; put it on
  a solid layer. On a working screen it pulls attention from the task.
- **Reduced motion and dark mode.** Forms and grain hold still. The entry is dark;
  its light theme is a pale noisy ground with the same hues desaturated.

## 16. Cinematic chapters

_Public pages only._ Full-bleed photography or video with large, simple type, and a
page that unfolds in chapters, some of them scrolling sideways.

- **Type.** A condensed or fine wide sans at large size over images (Antonio, Tenor
  Sans), a plain sans for body.
- **Color.** Restrained: the imagery supplies the color; type is white or black with
  one accent.
- **Surface.** Edge-to-edge images, dark scrims where type sits.
- **Motion.** Cuts between shots, horizontal galleries or timelines inside a vertical
  page, slow pans on still images.
- **Layout.** Full-viewport chapters, each one image and one message.
- **Fits:** hospitality, travel, film, places, products with strong photography.
- **Fails:** heavy media hurts load time, so poster frames, compressed video, and lazy
  loading are required. Sideways scroll confuses trackpad and keyboard users unless
  it is also reachable with buttons and arrow keys. Needs real photography.
- **Reduced motion and dark mode.** Video shows its poster frame and a play control;
  sideways chapters become a vertical stack. Scrims keep type legible in both themes.

## 17. Object in space

_Public product pages only._ A 3D model of the product, or an abstract form, that the
visitor turns, tilts, or explores with the pointer and scroll.

- **Type.** A clean geometric sans (Sora, Lexend) that stays out of the object's way.
- **Color.** Restrained: the object carries the color and material; the ground is
  dark or a mid tone that flatters it.
- **Surface.** Real lighting and reflections on the object, flat everywhere else.
- **Motion.** The object responds to pointer and scroll; scenes transition as the
  page advances.
- **Layout.** The object at the center of each screen, short text beside it.
- **Fits:** physical products, hardware, visual identities with a signature form.
- **Fails:** WebGL weight, battery drain, and blank screens when the GPU path fails.
  A static image fallback is required, and no content may depend on the 3D scene.
- **Reduced motion and dark mode.** The object renders as a still image at a chosen
  angle. Each theme needs its own lighting and ground.

## 18. Do not propose

These looks are what a model produces when nothing pushes it elsewhere, so a
direction that lands on one gives the owner no choice. Never propose them as one of
the two or three directions. An owner who asks for one by name gets it.

- **Warm paper and serif.** An off-white or cream ground near `#F4F1EA`, near-black
  ink, a serif display (Newsreader, Fraunces, Instrument Serif, Playfair Display,
  Cormorant), one terracotta or clay accent, hairline rules, A to Z letter gutters
  or index columns down the margin, small tracked capitals above headings, and mono
  metadata joined by middle dots. Its broadsheet variant adds dense newspaper
  columns and zero radius.
- **The shadcn default.** Slate or zinc neutrals, one indigo or violet accent, Geist
  or Inter, `rounded-lg` cards each with the same soft grey shadow, and every
  section cut into identical cards with a gradient wash behind the hero.
- **Near-black and one neon.** A `#0B0B0B` ground with one acid-green, cyan, or
  vermilion accent and glowing edges.
- **Neo-brutalist kit.** Flat saturated fields, black boxes, hard offset shadows, and
  heavy condensed display type.

Faces that models reach for regardless of brief, and that a direction uses only with
a reason specific to the app: Fraunces, Playfair Display, Cormorant, Lora,
Newsreader, Instrument Serif, Syne, Space Grotesk, Space Mono, IBM Plex, Inter as a
display face, Geist, DM Sans, DM Serif, Outfit, and Plus Jakarta Sans.

## Sources

1. Really Good Designs, "Web design trends 2026" (October 2025):
   https://reallygooddesigns.com/web-design-trends-2026/ (entries 12 to 17: motion as
   identity, typographic statements, noise and chromatic effects, illustrated
   worlds, exploratory layouts, cinematic heroes, mixed scroll directions, 3D).
2. Anthropic, `frontend-design` skill:
   https://github.com/anthropics/skills/tree/main/skills/frontend-design (the list of
   tones in its first version, and the calibration list of generated-design defaults
   in the current one).
3. Moddingflow, Better Design:
   https://github.com/Moddingflow/better-design (`references/materials.md` and
   `references/direction-deal.md`: material families, ground and posture axes, the
   common rut).
4. Impeccable: https://github.com/pbakaus/impeccable
   (`reference/new-work.md` and `reference/new-work-world.md`: color strategies,
   the saturated-face list, the category test, ranking several directions before
   choosing).
