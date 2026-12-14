# WaveForce — gasket crating and load planner (3D)

Upload a PRN and WaveForce:

1. **stacks** each line's gaskets (no taller than the tallest-stack setting, split
   evenly). A stack is a gasket on every **cardboard square** as wide as its OD,
   drawn as the square with the ring raised off it;
2. **nests** the smaller stacks inside the bores of the bigger ones, on the same
   cardboard squares — largest first, each into the tightest bore with room, laid
   out on the crate's floor plan (2D): one in the middle, several of a size evenly
   round it, or sizes mixed in one bore, and a nested gasket taking a smaller one in
   its own bore. Only gaskets over 6″ nest, both the one inside and the one round
   it; nested gaskets keep **50 mm (4–5 cm) clear of the bore and of each other**, and
   are at least 120 mm smaller in OD. Smaller gaskets go inside too, with
   **Small gaskets nest too** on (the default; some clients do not want it), but only
   inside a gasket over 6″, 50 mm clear; nothing goes inside a small gasket;
3. packs the squares into **crates made to measure**: each crate is a grid of cells
   the size of its largest square, filled with squares nearly as big, smaller
   squares stacked on bigger ones; the grid is chosen to use the least deck area
   once the crates stand on the vehicle, within the longest-side, height and
   weight limits; the crate is then sized round its contents with the wall
   clearance and lid headroom;
4. **loads** the crates on the vehicle in rows across the deck, in **columns** as a
   loader (and EasyCargo) builds them: the biggest footprint first, each crate on top
   of a column whose top crate it stands on whole — same footprint or bigger, heavier
   underneath, under the roof, at most "Most crates high" (3) — else starting a
   column; a smaller crate stands in the middle of the one under it. ("One crate
   across four" identical crates in a 2 × 2 block is there too, off by default.)
   On EasyCargo's own job for KNPC lot 1 (33 crates, a 40 ft HC container), EasyCargo
   took 10.6 m of the container; the columns take 9.3 m with no gaps (9.7 m with the
   works' 50 / 40 / 100 mm).
   The rows are ordered so the **centre of gravity** lands on the ideal point
   between the kingpin (or front axle) and the rear axles, and each row is
   mirrored if that keeps the load even side to side.

The 3D view shows the container as its floor and walls (the walls between the
camera and the load drop away from any angle) and each crate as a box painted
in its layout's colour, with its number and size printed on every face, as
cargo-loading programs draw them. It has views from the side, top and
rear, an X-ray of the crate contents, the centre of gravity against its target (in the card over the view),
the load on each axle against its limit, and the loading order played crate by
crate. Picking a crate on the truck turns it see-through and lifts its stacks out
to hang above it. Each crate also opens on its own with
every layer drawn, and can be pulled apart the same way. The Report prints the
loading list and every crate's contents, and downloads them to Excel.

A tractor model of your own (.glb / .gltf, no Draco) can be dropped on the page
or uploaded under Settings → Truck model: it is recoloured to the theme, scaled
to 2.55 m wide and placed over the kingpin; a trailer in the model (named
"trailer", or found by the gap in the wheels) is cut off. The model is kept in
the browser's IndexedDB. Check its licence allows the use.

Explanations of every setting are in Help (F1).

## The PRN file

Excel (.xlsx) or CSV, first sheet with gasket lines. The header row is found by
name: SL No, Item Code, Description, Total Qty, STD / N-STD, OD, ID, THK, Matl,
Weight per ring, Each ring wtg. Standard lines that carry the nominal size and
class in the OD / ID columns take their dimensions and weight from the spiral
wound chart (the SPW tab of the works' comparative sheet, `app/model/tables.ts`)
and the R-ring table. A plain check list (description and quantity) also works.

## Running it

| Where | How |
| --- | --- |
| The website | https://waveforce.pages.dev — installs as an app and keeps working offline |
| Packing lists against the planner | https://waveforce-compare.pages.dev — every order of the works' history, as the works packed it and as the planner packs it |
| On one PC | Double-click `dist/index.html` |
| claude.ai | The published artifact |

Settings and the last PRN are kept in the browser that opened them.

```bash
npm install
npm run dev            # http://localhost:5173 while developing
npm test               # planner rules, the works' history score (and Book1.xlsx, when it is in the folder)
npm run tune           # re-tune the crate settings to the works' history (about 2 minutes)
python3 scripts/prn_excels.py  # scorecard/prn/: one uploadable PRN Excel per order of the history, with its packing list
npm run scorecard      # scorecard/WaveForce-scorecard.xlsx: the planner's crates against the real boxes, order by order and line by line
npm run build          # dist/: index.html (the whole app), sw.js, manifest, icon
npm run build:artifact # dist-artifact/waveforce.html for claude.ai
npm run build:compare  # dist-compare/: the planner with the works' packing lists beside it
npx wrangler pages deploy dist --project-name waveforce --branch main
npx wrangler pages deploy dist-compare --project-name waveforce-compare --branch main
```

**Packing lists against the planner** (`npm run build:compare`). The same app with the works' packing
check lists (pack/history.json) built in: pick an order (or put its PRN after `#` in the address, or step
with `[` and `]`) and flick between **Packing list** — the boxes as the works packed it — and **Simulator** —
the crates the planner makes of the same lines — with `V`; the bar shows each side's boxes, volume, gross
weight and vehicles. The check list gives each box's size, pieces and gross weight and each line's box, not
where each stack stood, so every box is laid out by the planner at its own size with what the check list puts
in it: by the works' rules where they take it, else with tighter gaps, else as close as the packers put them
(round gaskets in corners, mixed sizes in one bore, a stack across two others); a line spread over several
boxes is shared out by the boxes' piece counts. A box that does not take its contents even so shows the rest
above its lid (3 boxes of 176: elliptical gaskets, which the planner takes for round, and 2 m spiral wounds,
which it takes as bowed 1 % of their OD). Both sides are loaded by the planner. The build carries no customer
names, dates or transcription notes.

The earlier 2-D version (2.2) is kept at https://v2.waveforce.pages.dev; its
source is the `src/` folder, which is no longer built and can be deleted.

## Project layout

```
app/
  model/   types, starting crate sizes and vehicles, SPW and R-ring tables, weight estimates
  parse/   Excel / CSV reader, PRN reader, description reader
  pack/    stacks and nesting, crate packing, vehicle loading and balance, worker, tests
  three/   3D models (container, tractor, trailer, crates, stacks) and the stage
  state/   storage and the planning hook
  ui/      screens: load, crates, lines, report, settings, help
public/    offline worker, web manifest and icon
```

The axle positions and limits are starting figures; enter the transporter's
vehicles under Settings.

## Tuned to the works' packing history

The crate settings are tuned to how the works really packed: `app/pack/history.json`
holds 85 orders (PRN 261000001–102) read off their signed packing check lists — every
line with its box number, and every box's outside size in inches and gross weight.

**The score.** For each order the planner packs the lines and its crates are paired
with the real boxes, biggest with biggest. A pair scores the product of its three size
ratios (long side, short side, height: a box 10 % too big every way scores 0.75); a box
with no partner scores 0; the order scores the pairs' total over the larger box count.
100 means the same number of boxes at the same sizes. Weights are shown but not scored:
most line weights are estimates.

**The split.** Order 261000001 is a rubber-sheet roll with no box and is left out. Of
the other 24, every fifth (261000004, 009, 014, 022, 029) is the **test** set, never used
for tuning; the other 19 are the **train** set. `npm run tune` searches the settings on
the train orders only (coordinate descent from the works' written rules, the 3.1
settings and random starts; how big a gain a change must bring is chosen by 5-fold
cross-validation inside the train set), then scores the test orders once.

| Settings | Train (19) | Test (5, held out) |
| --- | --- | --- |
| 3.1 defaults | 26.1 | 22.7 |
| 3.2 defaults (tuned) | 53.1 | 36.6 |

Cross-validation put the expected score on unseen orders at 35.6; the held-out test
orders scored 36.6. `npm test` fails if a change drops either set by more than a point.

A second tune with three more settings (`wallPct`, `card`, `evenSplit`) reached 57.2 on
train but only 29.7 on test, with no real gain in cross-validation: with 19 orders the
extra freedom fits noise. Those three ship switched off; more packing lists in
`history.json` are what will let them earn their keep.

What the history taught (each one a setting, explained in Help):

- boxes are **square**, outside sizes in **whole inches**; a big gasket gets a box of
  its own, its squares **stacked on one another** before the box is widened;
- small orders go in **light boxes** (thin sides, no skids) up to 10 kg of gaskets;
- boxes are low: about 500 mm inside at most, stacks no taller than 1.5 × the
  largest square; small squares share the big box when there is room (**fill**);
- a spiral wound gasket takes about **1 % of its OD** in height (it is not flat);
  a cardboard square to every 5 gaskets;
- the works' spacing rules: **10 mm between stacks** side by side, **50 mm to the crate walls**
  (standard boxes and crates made to measure alike), and 50 mm round a nested gasket and between
  stacks in one bore;
- gaskets of **different sizes never stand on each other** (the works' rule; Settings can allow it for big ones, both
  over 7″, the upper covering 80 % of the one under): a stack goes on
  the floor, on a stack of its own size (same OD and bore, with the same sizes nested in it where
  they would stand one over the other: stacks of a size are nested alike, whatever line they are),
  or inside a bigger one. A crate of many
  sizes with few pieces each therefore needs more floor; **Lower lid when the stacks are low** (off)
  keeps a standard box's floor at the lowest height on the list over its stacks, and **Most crates
  high** lets low crates stack higher on the vehicle;
- nothing nests in a bore over 1000 mm OD, nor in a gasket **WITH RIB** (pass-partition
  ribs across the bore);
- the 300 kg box limit is the works' written rule; the history did not need a limit.

Large Series B spiral wound (ASME B16.47 B, class 150, 26–36″) are read from the
ASME B16.20 sizes; they are not on the works' chart, so check them and add weights.

**Compaction first.** The planner packs for compaction at three tiers, and the Load screen
shows each: gaskets nest (gaskets over 6" nominal, inside bigger ones; one in mm, if its bore
is wider than a 6" pipe; smaller ones too with the switch on), squares fill standard boxes,
and crates fill the deck.
No crate is over 1 t/m³ gross. Inside a box a square rides on another only as a straight
column (at least 80 % of its side): never a smaller one on a bigger one, alone or side by side. A small
stack goes on the floor, stacked on its own size, or inside a bigger one.
Crates of one size have their contents shared out evenly; a smaller last crate becomes one
more of the size before it when that costs at most half a crate. The load starts at the
front wall (the centre of gravity is a tie-breaker; Settings can bring the old front gap
back), and crates are stacked on the deck whenever that is shorter. The centre of gravity is a matter for the deck only:
stacks are not moved about inside a crate for it, and the crate view shows none. Every standard crate is then laid out
again (`level`), each gasket in as few stacks as its box is high for: the squares fall into families (a line, or
a host line with the same lines nested in it), families of one gasket size make one stack, and its layers go in
one column if the box is high enough, otherwise in the fewest columns that are, shared out evenly (11 where 10
fit stand as 6 and 5, never 10 and 1). Crates of one size keep one size, in the smallest box no wider than
theirs that takes them. A bore takes the widest line that goes in whole (it then needs no floor of its own),
failing that the line that fills it most; the only stack of its size takes a full stack in its bore, standing
above it, and then carries nothing on top. Gaskets are coloured by size (OD × bore): lines of one size look alike. In the Crates view,
tapping a stack (or its row in the packing order) opens it up: the squares standing on one another are one
stack, shown as one block and one label to a gasket size (the same gasket from every square and line of
the stack together), while the rest of the crate stays as packed. The packing order and the numbered tags
of the pulled-apart view count stacks, not squares. `npm run compaction`
measures every tier on the history against the previous engine and against the packing
lists' own boxes on the same trailer.

**The tube engine** (`app/pack/tubes.ts`; Settings → *Tube engine*, on; off runs the previous engine,
`app/pack/sizes.ts`, kept as it was). The works' rules: nested gaskets 40 mm clear of the bore and of each other;
stacks side by side 35 mm apart and 10 mm from the crate walls; 300 kg a crate; 1 inch from the top gasket to the
lid. A column is a stack on the crate floor with the stacks nested in its bore (and in theirs). Its cardboard comes in
3 mm sheets (`sheet`), full squares as wide as the column's biggest gasket: a sheet under every 3 gaskets of a
size (`sheetEvery`) and one between two sizes stacked on each other (`sheetStarts`), every stack of the column, all of them on the same sheets — a plane of gaskets on each, the nested
ones lying beside the one round them; a sheet has holes only where a bore has nothing on that plane. A plane is as
high as the most any of its stacks has on it, the column the sum of its planes and sheets (`planesOf`). A nested
stack has no more gaskets than the stack whose bore holds it, so it never rises above it. A stack is one size, or a
smaller size on a bigger one when it is at most `stackPct` (25 %) smaller in OD and bears on its ring, not on the
cardboard over its bore (*Ring on ring*, below) — the bigger always under; after nesting, stacks that vary that little go on one
another wherever the lid and 300 kg allow (`stackAlike`), so they take height, not floor. A free crate size is square
and at most `crateSlack` (14 in) wider than its biggest gasket — the works' boxes: 146 of 151 square, typically 5 in
and for nine in ten within 14 in wider than the biggest gasket in them — so crates stay shippable. Last
(`consolidate`): the lightest crate is emptied into the others where its columns go — in a bore of one of their
columns (`nestCol`), on a column or on free floor, a crate growing to at most twice `crateSlack` round its biggest
gasket to save a whole crate; failing all, in a bore taken by others when they in turn find a place (`eject`) —; a
crate with a side no other shares is brought to the side of crates within 15 % wider, so they stack in the container
(crates that already share a side keep it); the floor that frees is filled again, and a crate with a side of its own
shrinks to the least. On the works' history (132 orders with boxes, 257 boxes): 211 crates where the weight allows no
fewer than 166, 60.4 m³, every gasket of another size on a ring; a size's
ribbed lines go on its plain ones, and what is nested stays under the plane of the first ribbed gasket.

**Ring on ring.** The rule for one size on another is worked out from what holds a ring up, not from what the
works happened to do. A 3 mm board over a bore is no floor for a ring: a rigid ring on it alone presses its edge
into the board, sags it, and drops in when the crate tilts. So the upper ring must bear on the lower one. Put down by
hand it is a little off centre — `ringOff` (2 %) of the lower OD, 3 to 15 mm, but never more than 3 mm past the
lower's edge, an overhang being seen and set right — and its outer edge must still lie `ringBear` (5 mm) over the lower
ring all round: OD₁/2 − ID₂/2 ≥ off + 5 mm. In transit it may slide until it meets the crate wall, d = (OD₂ − OD₁)/2 +
10 mm; the points of its rim a quarter turn from the slide are then √(d² + R₁²) > R₁ > r₂ + 5 mm from the lower's
centre, over its ring, so it still bears on more than half its round, its centre stays inside its support, and it
cannot tip into the bore. Steel takes the rest: a ring spanning a gap of half a metre on the board sees about 12 MPa
and bends under a millimetre. A soft-cut gasket (fibre, PTFE, graphite, rubber) is held the same way: where it
overhangs the bore the board under it sags a few mm (4 mm under 8 kg across a 270 mm bore) in a dish a metre or more
across, which it takes without harm (`softRest`, 0, asks for a share of its ring on the ring below if wanted). A ring
joint (RTJ) has a narrow flat or a round top: nothing of another size stands on it (it may stand on a wide ring).
Kits (ISK), plugs and gaskets of no known kind stack only with their own size. `stackPct` (25 %) still caps how far
apart two sizes on one stack may be.

Judged so, 69 of the 280 steps between sizes the planner made at 25 % without this were unsound: 26 rings wholly
over the bore below, 33 on its rim, 9 on a ring joint, 1 kit — the 512 × 459 on a 545 × 522 ring joint and the
452 × 410 on 512 × 459 (inside its bore) of 261000088 among them. Of the 57 steps the works stacked in their
single-column boxes, 45 are sound; the 12 that are not stand on rims 1.7 to 15 mm wide (606.6 × 500.1 on 717.6 ×
603.3, 222.3 on 279.4 × 215.9, 1559 on 1584 × 1552 …). Now every step is sound (200 on the history), and where a
gasket has no ring to stand on, the search puts it in a bore, on another column or on a floor, and goes over the
crates again — in 261000029 the 1407 DJ goes into the 1674 ring's bore in place of the 1490s, those all on one
column: two crates, not three. 116 crates became 135 (the works: 174); the four orders that need more crates than
the works used are those where the works stood a ring on a rim or nested it under 40 mm clear (261000024: 880 in a
935 bore, 27.5 mm; 261000058: 1559 on 1584 × 1552, 3.5 mm; 261000031, 261000096: heat-exchanger rings of 1.4 to
1.9 m, several with ribs). Book1: 398 crates, 10 containers (387 and 7 when its rings stood on rims and over bores;
758 and 24 with no two sizes on one stack). The settings are under *Another size on a stack*.

**The December batch (49 orders, 261000103–166).** Read off the scanned packing check lists (one more, 261000162,
has a delivery challan of another order in place of its list, and is left out): 83 boxes, 29.5 m³. Planned: 75
crates, 17.2 m³ (the weight allows no fewer than 57). What the batch taught:
- *Lines it could not read, or read wrong.* A ceramic rope (10 MM DIA X 40175 MM LENGTH) read as a 40 m disc of 7.6 t,
  so one order came to 18 crates and 1487 m³; it is now a coil round a core no tighter than it bends, weighed as rope.
  O-rings (… MM DIA, the cord) took 3 mm or a solid disc; now the cord is the height, and a rubber O-ring over 300 mm
  goes coiled, as the works pack it (a 1332 mm Viton ring went into a 15 × 12 × 2.5 in box, 959 mm nitrile rings into
  27 in boxes). A ring written OD × ID × height (RTJ as per drawing, PTFE sleeves) takes that height: six 1278 mm
  rings of 34.9 mm weigh 32 kg each, not 14. The R-ring table goes on to R105; API 6A BX150–BX155 are read. The chart's
  60″ class 150 spiral wound had its outer ring at 1857.5 mm, out of step with every other size; it is 1714.5 (four
  went into a 71 in box).
- *A stack's slenderness.* PTFE sleeves 32 mm across stood 24 high, 540 mm, making a 23 in crate of what the works put
  in an 11 × 11 × 5 in box. A column is now no taller than 7 times its width (`stackSlim`): the works' small gaskets go
  up to some 6.6 times theirs in a full box. With it and the batch's boxes on the standard list (crates up to 36 in
  high), the 82 earlier orders take 43.1 m³ (44.2 before) and Book1 9 containers, not 10.
- *The fixed rules.* Each box the works packed, replayed under the planner's rules (78 boxes): 33 go as packed; 23 go
  once a rule is eased — the 35/40/10 mm gaps (10 boxes), the inch under the lid (10), nesting only in gaskets over
  6″ and 120 mm smaller (3), ring on ring (3), cardboard (3), crate wood (2); 22 not even then (cartons 1 in high,
  folded rings, heat-exchanger rings nested 3 to 16 mm clear). Over the batch each of those rules, eased alone, saves
  at most some 7 % of the volume; the rules stay. Of the 31 steps between sizes the works stacked, 24 bear on a ring,
  7 stand on a rim.
- *Heat-exchanger rings* (261000126: 54 lines of 0.8 to 1.6 m rings, many with ribs): the works packed 6 boxes by
  nesting rings 3 to 16 mm clear and standing some on rims of a few mm; under 40 mm clear and ring on ring the planner
  needs 12 crates, though less than half the volume.

**The planner as mathematics (December).** No plywood, and for now no cardboard (`cardboard`, off: each stack its
gaskets alone, packed tight; on, 3 mm sheets as before). The model, piece by piece:
- *Levels (order theory).* j ⊏ i when j goes in i's bore (OD_j ≤ OD_i − 120 mm, OD_j + 80 mm ≤ bore_i): a partial
  order. level(i) = 0 if nothing of the order goes in i, else 1 + the highest level that does (Mirsky's theorem: the
  least number of layers with nothing in a layer going in another). Small = 0, medium = 1, big = 2 and over: the
  packers' split, from the order's own sizes. 261000088: 0 — 218, 181, 126, 111.3, RTJ 106.4, RTJ 93.7; 1 — 308,
  272, RTJ 222.3; 2 — 654.1, RTJ 544.5, 512, 452; 3 — 774.7.
- *The fewest stacks (Dilworth).* Plain stacks are linked "b stands on a" where it may (one size on another, a D-Stack: the bigger
  under, its outer radius at least 8 mm past the bore radius under it, at most three sizes); a maximum
  matching of the links (Hopcroft–Karp) leaves the fewest chains — stacks = columns − links. Each chain is then built
  from the bottom under the lid, the weight and three sizes. The greedy of before is kept where it does as well.
- *Bores (a flow).* A line goes in bores only if they take all of it or it then needs fewer stacks; the bores that take
  most of it first: a line in as few places as the bores allow (a nested stack never more gaskets than the one round it).
- *Crates (exact cover).* For an order of up to 40 columns: a pool of crates — each column the lead, in each height,
  filled in five orders, and each alone — and the fewest that take every column once, then the least volume, searched
  branch and bound against the least the rest needs by weight and by floor.
- *D-Stacks and nesting by height.* A D-Stack of heights h (its bottom size) and h′ (the whole) nests a stack of height
  H ≤ h in its bottom size's bore, or one with h′ − 25 mm ≤ H ≤ h′ through every size's bore (clear of the narrowest);
  a stack with h < H < h′ − 25 mm is not nested but stands alone. Each nested stack is filled to its full height before
  the next is started.
- *Shape.* A crate all big, or medium and small; its stacks level, but a stack no higher
  than an inch stands beside any (never a crate of its own); no crate split for being flat; walls drawn in round what a
  crate holds (its length kept, its width the least that takes its stacks).
- *Big bores.* For an order of a few dozen sizes, each big ring's bore is kept in turn for each other size that fits it
  (261000088: the 774.7 rings' bore for the 272s and the small ones, not the 512s): 2 crates, as the works packed it.
On the history (132 orders), with the 40 mm rule: 323 crates, 45.2 m³. With D-stacks (8 mm, up to three sizes),
nesting by height in them and nested stacks filled one at a time: **248 crates, 42.8 m³**, the median crate's floor
85 % taken. 261000088: 2 crates, as the works packed it — the 774.7 × 6, 654.1 and RTJ 544.5 one D-stack, the 512s
in its bore with the small ones in theirs. 261000042: the 111.3s in the 654.1 D-stack's bore one stack of 36 to the
top of the 654.1s (162 mm), not two of 18; the room it frees takes the 73.2s too. The packers' size groups (a crate
all big, or medium and small) and a band of widths are off by default: they cost crates (261000088: three, not two).

**A crate as a packer builds it.** Crates of several stacks had come out of the search flat (88 × 88 × 3 in), with
stacks of 15 sizes one on another and big and small stacks of very different heights side by side: hard to handle,
hard to unpack. Each crate is now built to a packer's rules (the tube engine, free sizes; Settings → *Another size
on a stack*):
- no more than three sizes in one stack (`stackSizes`), and of each ring on another size at least half its width
  (OD − ID)/2 on the ring under it, put down off centre (`ringShare`, 50 %): a ring held only at its edge rolls into
  the bore however close the two ODs are;
- the stacks side by side in a crate of like size — the narrowest at least half the widest (`sizeBand`) — and level,
  none lower than 60 % of the tallest (`stackLevel`) or more than an inch below it (`stackEven`, 25 mm, evened with
  cardboard);
- a crate of several stacks no longer than 5 times its height (`crateFlat`; only where a crate that wide could be
  high enough), and one over a foot high no higher than 1.25 times its side (`crateTall`); a stack no taller than
  that crate allows;
- low crates of about one width then become one crate of layers (`decks`): a 15 mm plywood deck (`deckThk`, weighed
  at 600 kg/m³) on battens between layers, each layer a floor of its own, its stacks again of like size and level.

**Ring on ring, as the works stack it.** A ring of another size on a stack (`stackPct`, 25 % at
most smaller in OD; R the outer radius, r the bore's, w = R − r the ring width; u the upper, l the lower):
- R_u − r_l ≥ 5 mm (`ringBear`): put down centred, its edge over the lower ring all round;
- R_u − (R_l − R_u + 3) ≥ r_l − 0.1·w_l (`ringRoom`): slid in transit till flush with the lower's edge, where the
  buffer holding the lower stack stops it (and 3 mm of give), its far edge still over the lower ring, or no more than a
  tenth of that ring's width past the lip of the bore (a soft-cut gasket, which sags, not at all). It then still bears
  on more than half its round: its centre stays inside its support and it cannot drop in;
- w_u ≥ 0.85·w_l (`ringWidth`): its ring about as wide as the lower one, or wider (bores need not match).
Walls 12 mm (`wall`), 35 mm between stacks, 40 mm in a bore.


On the history (132 orders): 211 crates as before, 51.1 m³ (60.4); 87 crates of layers (192 decks, at most 6 in one);
no stack of more than three sizes (15 before), no stacks side by side more than 21 mm apart in height where one is under
60 % of the other (75 crates before), none of very different sizes (79 before), none too tall; the long side over the
height 1.4 at the median and 6.2 for nine in ten (17 before) — the flat ones each a crate of layers of rings 0.7 to
2 m across, as wide as its biggest ring. Book1: 608 crates (400), but 7 containers (9), 225 m³ (308): many small
crates of single sizes, not a few flat ones of everything.

The problem, as an equation: min crates, every gasket in one tube under its crate's lid, every tube on a floor or
in a bore that takes it, each crate a box from the list (made to measure only round a gasket no box takes) within
300 kg. The bound: LB = max(⌈order kg / 300⌉, Σ over big sizes ⌈height / highest lid⌉) — a big size being one two
of which fit side by side in no box and which nests in nothing. The search, nesting always first: (1) the whole
order nested at six stack heights from the list (bores tightest first, and roomiest first for a few dozen sizes),
each size shared out evenly over the fewest tubes the lid and the weight limit allow — and again with each size that
has a bore spread over twice as many tubes, so twice the bores take what would stand alone (tubes left with nothing in
them joined again); (2) only then the crates, made round those columns by a beam search (at each crate the box taking
all that is left, else the one taking the most, the heaviest, and the smallest taking nearly as much); of the
nestings, the one in the fewest crates, then the most gaskets nested, then the least volume; (3) large neighbourhood
search: two to four crates, the emptiest with others, their whole columns crated again, kept if fewer crates (or as
many with the weight gathered into fewer), until the bound or 60 s (`searchSec`) — no gasket is ever taken out of a
bore to fill a floor; (4) stacks of one size side by side in a crate merged where the lid allows, and a stack
standing on its own moved into a free bore. Crate by crate (filling each crate's floor) is used only when a gasket is
too thick for every stack height. Against the search that also packed crate by crate: on the history the same 121
crates, 15,579 gaskets nested instead of 8,516 (36 % of them), no order nesting less; Book1 396 crates (397), 23 %
nested (18.7 %).

**Crate sizes, and the cargo floor.** With *Any crate size within the list's range* (`freeSizes`, on) the tube
engine may make a crate any size in whole inches between the list's least and greatest side (4–97 in; the short
side no wider than the container's floor: 90 in) and height (2–31 in). It fills each crate in the biggest such box at
each of the list's heights, and cuts it to the tightest box round what it holds: for each width the stacks laid out,
widest first, as close to one end as they go, the length they need; the height from the tallest stack, the headroom
and the floor. A stack holds as many gaskets as the crate is high for — (inside height − headroom) ÷ (thickness +
its share of cardboard) — within the weight limit. Plans are compared by the fewest crates, then the most nested
(the fewest stacks standing on their own), then the least volume. The notes name the crates whose size is not on
the list. The cargo floor is one 40 ft HC container (`vehicles`: the catalogue's other vehicles stay in `VEHICLES`
for the tests); crates stand on one another only on a crate of the same footprint (`crateStackSame`), the heavier
underneath, no stack over 2 m from the floor (`crateStackH`: the works' two 1 m boxes), with no count limit.
History (82 orders): 121 crates in 47 m³ by free sizes (the list only: 125 crates in 67 m³). Book1: 396 crates,
393 m³ in 23 containers by free sizes (filling the containers' floor is not a goal: nesting comes first, then the
fewest crates).

**Nesting first, then the fewest crates** (the previous engine; Settings → *Nest the whole order first*, on). With standard sizes the
whole order is nested before anything is crated: on one floor as long as it need be, every gasket, the widest
first, goes into the tightest bore anywhere in the order that takes it (the steps below, 2 and 3: the floor plan,
50 mm apart, sizes mixed, one inside another), and what no bore takes stands as a stack of its own; gaskets under
6″ take nothing in their bore. No column is over the crate's weight limit, nested gaskets and all. Then the columns
— each a disc with what is nested in it — go into crates, the fewest: crate by crate, the widest column left first,
the box that takes the most of what is left (as in step 4), the smallest box that takes the same, the lowest of its
floor. In a crate the columns stand in towers where the lid allows: a column on one of its own size (the rings
nested in them, one over the other, of one size too), or — with *Different sizes may stand on each other* — on a
bigger gasket of another size, both over 7″, the upper covering at least 80 % of the one under it and standing on
it whole, nothing nested rising above the one under. Big rings too wide to nest in one another or to stand side by
side then share a crate: on the history that would be 121 crates instead of 132. Off by default — the works'
rule is that gaskets of different sizes never stand on one another — so a big ring that neither nests in another
nor fits beside it takes a crate of its own. No column is over the crate's weight limit: a size's columns are
shared out by weight as well as height. A column no standard box
takes gets a crate made to measure round it (a 2.35 m gasket's bore full of smaller ones, as the works do it).
It is a search, not one guess (an order of a few dozen columns): at the root, every stack height and the bores
filled tightest first or roomiest first; then, crate by crate, the few best ways of making the next crate (the
smallest box taking all that is left; else the smallest taking nearly the most, the one taking the most, the
smallest taking half the most), the four most hopeful roads kept at each step — by the crates made plus the fewest
the rest could still need (by weight, by floor) — and of the finished roads the fewest crates, then the least
volume. A size's lines go one on another in one bore (one tube, up to the lid) before another bore is started:
each line its own stack in the plan, starting on the layer the one under it ends on — before, a nested stack held
one line, and the next line of the size went to another bore or stood on its own (261000086: 2 crates, now 1;
261000022: 3, now 2).

**The tree over the bores.** The nesting fills each bore with the tightest gasket that goes in: the least floor,
but a crate round a big ring can go out light while the heavy sizes stand in crates of their own (261000085: the
48″ crate 107 kg and the 46″ one 64 kg, their bores holding a 1007 and two 972s, while the 791s and 775s took two
crates more). The bound: no plan has fewer crates than ⌈order kg / 300⌉, nor fewer than its big rings that share
no floor. While the plan is above it, each light crate's big ring is tried with its bore kept for a heavy size
standing on its own in another crate (what would have gone in it going elsewhere): a branch each, the three most
hopeful carried on (the fewest crates, then the weight gathered into the fewest, Σ(kg/300)²), kept for a second
size and a third, at most 24 branches; a plan at the bound ends it, and no branch may use a crate made to measure
the plan did not need. 261000085 goes from 5 crates to 4 (961 kg: the bound), the 46″ bore carrying the 791s and
the 48″ the 775s. On the history 78 of 82 orders come out at that bound; three of the other four are at their
minimum too (a ring there fits neither inside nor beside the big ones at 50 mm), and 261000021 has two crates made
to measure. Last, a stack of one size still standing on its own goes into a free bore that takes it — in its own
crate first, else another under the weight limit — as one tube under the lid. What still stands apart then is held
by a rule: on the history, every such stack would put a crate over 300 kg, or its only free bore is under another
layer of its own size.
Last, crates are brought together: from the emptiest (under half full), each with another crate in turn, all that
is in the two nested afresh (the same nesting, so a ring of one may go into a bore of the other) and crated; if it
all goes in one box, that box takes the place of the two. (On the history none can: of 116 pairs, 65 would be over
the 300 kg limit together and the rest need two boxes — big rings that neither nest in one another at 50 mm nor
stand side by side, and may not lie on a ring of another size.) How
high the stacks may stand changes how much floor they need, so this is done at six heights from the list: the
fewest crates, then the fewest stacks of their own (the most nested), then the least volume.

**As a packer packs.** With *Nest the whole order first* off, the crates are made one by one, the way the packers
do it by hand (Settings → *Pack as a packer does*, on; off brings back the square-by-square routine described above):

1. the **biggest gasket** left picks the box and stands on its floor: all of it in one stack if a box is high
   enough, otherwise in the fewest stacks that are, shared out evenly. Each box on the list is packed in full to
   see; a box that takes all of that gasket comes before one that takes part, and of those the best filled wins;
2. then, size by size, the **smaller gaskets go inside**: each into the tightest bore in the crate that takes it,
   whatever stands in it already — placement is worked out on the floor plan alone (2D): each nested gasket a
   disc 50 mm clear of the bore and of its neighbours, the widest first, as far out as it goes so the middle is left
   for the next, so a bore may hold one in the middle, several of a size evenly round it (they are then spread
   out alike), or sizes mixed (the group then centred). A stack in a bore takes smaller ones in its own bore in
   turn, up to the lid. What goes in no bore stands on the floor beside, if all of it fits; at the end a stack
   still standing on its own that a bore put down late would take is moved into it;
3. a **size stays together**: it goes inside a crate only if all that is left of it does, or (a size that needs
   several stacks anyway) in stacks of at least a quarter of a full one. Never two pieces here and six there;
4. what is left starts the next crate, its biggest gasket first. **Fewest crates first** (Settings, on): each crate is
   the box that takes the most of what is left — of the boxes that take at least four fifths of that most, the
   smallest — and a box that takes all that is left beats several; once a crate's contents are known it gets the
   smallest box on the list that takes them all. Where one box takes everything still to pack, that box takes the
   place of the crates planned for it. (Off: a crate counts as its volume and 0.06 m³ more, the old balance.) On
   the history this packs 136 crates where the works used 174, at 81.5 m³ against their 64.6 m³; on Book1 476
   crates, 25 vehicles. Last, a stack standing alone that a free bore in another crate would take is moved
   there, and a crate left empty goes;
5. the **height comes last**: with the floor plan laid out, the crate is the lowest box on the list with that
   floor that takes its tallest stack under the lid (and its weight).

In the Crates view the **floor plan** button shows a crate as the planner lays it out: every stack as its ring
(OD and bore) where it stands, the nested ones in their bores with their clear space dashed.

The spacing rules hold throughout (between stacks, to the walls, round a nested gasket, the step in OD, and
no gasket on one of another size). In these crates the lid limits a stack, not the *Tallest stack* setting.
Small gaskets nest by default (*Small gaskets nest too*; switch it off for clients who do not want it).

**Standard crate sizes.** Crates are picked from a list of standard sizes (Settings →
Crates · standard sizes; it starts as every box size on the packing check lists that fits
across a deck), so the crate makers build the same boxes again and again. Each crate is
the smallest size on the list that takes its gaskets; a gasket of 800 mm or more shares
its box only with gaskets close to its size; a gasket no size takes gets a crate made to
measure, marked **Custom** in the plan. `npm run tune:sizes` tunes these settings on the
train orders, every order scored as a new one would be (the other train orders' sizes
only), with cross-validation to keep it from chasing noise. On the 85-order history:
46.8 train, **43.9 test** (made to measure: 38.6 / 41.0). Switch it off for crates made to
measure.

**Vehicle type.** The list holds the common Indian bodies (Tata Ace, pickup,
Tata 407, 14 / 17 / 19 / 20 / 22 / 24 ft, 32 ft SXL / MXL, 20 / 40 ft
container, 40 ft trailer) at typical sizes. On **Auto** every type is tried and
the one carrying every crate in the fewest vehicles (then the least deck) wins;
the last, part-full vehicle is swapped for the smallest type that takes it.

**Each crate's balance.** Once filled, a crate's piles are moved about its grid,
heaviest first, to bring its centre of gravity to the middle; the vehicle's
centre of gravity is then worked out from every crate's own.

**EasyCargo files.** The EasyCargo import template (Group, Description, Pieces,
Length, Width, Height, Total weight, Stackable, Tiltable, Rotable) is read
directly. Not stackable: one gasket per cardboard square, nothing on it, and its
crate carries nothing. Not rotatable: its crate keeps its way round.
