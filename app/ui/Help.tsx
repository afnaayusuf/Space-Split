import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from './icons';

const TOPICS: { id: string; title: string; body: ReactNode }[] = [
  {
    id: 'start',
    title: 'Getting started',
    body: (
      <>
        <ol>
          <li>
            <b>Upload the PRN</b> (Excel .xlsx or CSV), or drop the file anywhere on the window.
          </li>
          <li>WaveForce stacks the gaskets, nests the small stacks inside the big ones, packs them into crates and loads the crates on the vehicle.</li>
          <li>
            Check the load in 3D, step through the loading order, open any crate, then print or download the <b>Report</b>.
          </li>
        </ol>
        <p>Set the clearances, the crate limits and your vehicles once, under Settings (the gear). They are kept on this computer.</p>
      </>
    ),
  },
  {
    id: 'prn',
    title: 'The PRN file',
    body: (
      <>
        <p>
          The table is found by its header row. Columns read: <b>SL No</b>, <b>Item Code</b>, <b>Description</b>, <b>Total Qty</b> (or Actual Qty), <b>STD / N-STD</b>, <b>OD</b>, <b>ID</b>, <b>THK</b>,{' '}
          <b>Matl</b>, <b>Weight per ring</b> and <b>Each ring wtg</b> (preferred when both are there).
        </p>
        <p>
          On standard lines, where OD and ID hold the nominal size and the class, the outer-ring OD, inner-ring ID and weight come from the spiral wound chart (the SPW tab of the
          comparative sheet), and ring joints from the R-ring table (R11 to R105) and API 6A BX150 to BX155. A ring written OD × ID × height takes that height; an
          O-ring its cord (… MM DIA) as its height, its OD or ID from the other; a rope (… MM DIA X … MM LENGTH) and a rubber O-ring over 300 mm go coiled, as the
          works pack them, round a core no tighter than the cord bends. Lines with no quantity, or no size anywhere, are listed under <b>Lines</b> as not planned.
        </p>
        <p>
          Sizes from a table show in <span className="is-table">blue</span>; estimated weights in <span className="is-est">amber</span>.
        </p>
        <p>
          <b>EasyCargo's import template</b> is read as it is: Group, Description, Pieces, Length, Width, Height (in the units on the row under the header), weight per piece, and
          the <b>Stackable · Tiltable · Rotable</b> flags. Each gasket is its Length × Width square, Height thick, unless the description names a standard size. Not stackable: one
          gasket per square, nothing on top of it, and its crate carries nothing on the vehicle. Not rotatable: its crate keeps its way round on the deck. Gaskets never tilt.
        </p>
      </>
    ),
  },
  {
    id: 'pack',
    title: 'Stacks, nesting and crates',
    body: (
      <>
        <p>
          Each line becomes stacks of gaskets no taller than <b>Tallest stack</b>, split evenly. The gaskets of a stack lie on <b>cardboard squares</b> as wide as the
          stack's OD — one under every <i>Gaskets to a cardboard</i>.
        </p>
        <p>
          <b>Nesting.</b> A stack inside a stack, worked out on the crate's floor plan (2D; the height comes last). A bore takes one stack in the middle, several of a size
          evenly round it, as far from each other as from the bore, or sizes mixed side by side, the group centred; a nested stack's own bore takes smaller ones again.
          Nested gaskets keep 40 mm clear of the bore and of each other (<i>Nested gaskets apart, and from the bore</i>); stacks side by side on the floor 35 mm, and 35 mm
          from the crate walls. Only gaskets over 6" nest; with <i>Small gaskets nest too</i> on (the default), smaller ones go inside them as well.
        </p>
        <p>
          <b>The tube engine</b> (on by default; off: the previous engine, kept as it was). A column is a stack on the crate floor with the stacks nested in its bore.
          Its cardboard comes in 3 mm sheets as wide as the column's biggest gasket, full squares: one under every 3 gaskets of a size (<i>Gaskets to a cardboard</i>)
          and one between two sizes stacked on each other, every stack of the column on the same sheets, the nested gaskets lying on them beside the one round
          them; a sheet has a hole only where a bore has nothing on it. A nested stack has <b>no more gaskets than the stack round it</b>: it never rises above it. A gasket of another size may go on a stack if it
          is at most <i>Another size on a stack</i> (25 %) smaller in OD than the gasket under it, the bigger always under, and only <b>ring on ring</b>:
          the cardboard is no floor over a bore. Put down centred, its outer edge lies 5 mm over the lower ring all round. In transit it slides till its
          edge is flush with the lower one's, where the buffer holding the lower stack stops it (and 3 mm more): its far edge must then still be over the
          lower ring, or no more than 10 % of that ring's width past the lip of the bore (a soft-cut gasket, which sags, not at all) — it still bears on
          more than half its round and cannot drop into the bore. And its ring is at least 85 % as wide as the lower one, or wider: the wider, the surer
          it stays on. Nothing of another size goes on a ring joint (a narrow flat or a round top), and kits and gaskets of no known kind stack
          only with their own size. A gasket with no ring to stand on goes in a bore, on another column or on a floor. No column is taller than 7 times its
          width (<i>A stack no taller than</i>): a slender stack tips and buckles, and the works' own stacks of small gaskets go up to some 6.6 times theirs.
          No more than three sizes stand one on another in a stack. A crate is built as a packer builds one: its stacks of like size side by side
          (the narrowest at least half the widest) and <b>level</b> as the tilt test has it — each stack in wraps of film (10 gaskets of a line at most),
          buffers between stacks as high as the stack beside and 25 mm more: no wrap of the tallest stack wholly above the buffer beside it, where it would
          slide off onto the next stack at some 22°; a crate of several stacks no longer than 5 times its
          height, and one over a foot high no higher than 1.25 times its side. Low crates of about one width become one crate of <b>layers</b>: a 15 mm
          plywood deck on battens between them, a floor of its own, each layer's stacks again of like size and level. Stacks that vary that little are stacked on one another wherever the lid and the weight limit allow, so they take height,
          not floor. Crates are square, as the works' boxes are, and at most <i>Crate wider than its biggest gasket, at most</i> (14 in) wider than the biggest
          gasket in them: shippable, not long flat ones. Last, the crates are looked over as a packer would: the lightest is emptied into the others where
          its stacks go (in a bore, on a stack of a size they may stand on, or on free floor, a crate growing to at most twice that room to save a whole crate;
          or in a bore taken by others, when they in turn go elsewhere); a crate of
          a side of its own is brought to the side of crates nearly as wide, so they stand on one another in the container; and the floor that frees is filled again. A size's ribbed lines go on its plain ones, and what is nested stays under the ribs.
          <b>Search deeper</b> (the bar under the top, for 1 to 30 minutes): the quick plan first, then every stack height, both ways of filling bores
          and three ways of spreading a size over stacks, each crated by a tree — every box height, four orders of filling each crate, or its widest column
          alone — searched branch and bound: a branch is dropped once its crates and the least the rest needs cannot beat the best plan found. Then
          the best is improved and gone over as a packer would, for longer. Every rule holds throughout. Its plan is shown if it has fewer crates, or
          as many with more nested or less volume; when its crates are as few as the weight and the big rings allow, no plan can have fewer.
          There is 1 inch between the top gasket and the lid. The crates can be no fewer than the order's weight over 300 kg, rounded up, nor than its big gaskets that
          share no floor and nest in nothing: that bound is the target. Nesting comes first, always: the whole order is nested (every gasket into the tightest bore
          anywhere that takes it) at a few stack heights, and also with each size that has a bore spread over twice as many stacks, so more bores take what would
          stand on its own (stacks left with nothing in them go back together). Only then are crates made round the nested columns; the search moves whole columns
          between crates and never takes a gasket out of a bore to fill a floor. Of the nestings, the one in the fewest crates, then the most nested. The crates are
          improved a few at a time until the bound or the search time (<i>Search for fewer crates, at most</i>, 60 s). Last, stacks of one size side by side in a
          crate go one on another where the lid allows, and a stack still standing on its own goes into a free bore that takes it.
        </p>
        <p>
          <b>Crate sizes.</b> With <i>Any crate size within the list's range</i> on (the default), a crate may be any size in whole inches between the list's least
          and greatest side (4–97 in, its short side no wider than the container's floor) and height (2–31 in). Each crate is filled in the biggest such box, then cut
          to the tightest box round what it holds: its floor from its stacks laid out, its height from its tallest stack and the room under the lid. So a stack holds
          as many gaskets as the crate is high for — its inside height less the headroom, over each gasket's thickness and its share of cardboard (31 in: some 760
          mm of gaskets, 160 spiral wound ones of 4.5 mm) — and the weight limit allows. Of plans with as many crates, the most nested wins, then the least volume.
          The notes name every crate whose size is not on the list.
        </p>
        <p>
          <b>Cargo floor.</b> One 40 ft HC container; an order too big for one takes as many as it needs. Crates stand on one another only on a crate of the same
          footprint, the heavier underneath, a stack no higher than 2 m from the floor (<i>Stack of crates, at most</i>).
        </p>
        <p>
          <b>Nesting first.</b> With <i>Nest the whole order first</i> on (the default), the whole order is nested before anything is crated: every gasket, the widest first,
          into the tightest bore anywhere in the order (gaskets under 6" take nothing), what no bore takes standing on its own; then those columns go into the fewest
          crates, the box that takes the most first, columns standing on columns of their own size as far as the lid allows (gaskets of different sizes never stand on one another; <i>Different sizes may stand on each other</i>, off by default, would let a big
          gasket stand on a bigger one, both over 7", covering 80 % of it). It is a search: at a few stack heights, bores filled tightest or roomiest
          first, and at each crate the few best ways of making it, the most hopeful kept; the fewest crates win, then the most nested, then the least volume. A size's
          lines go one on another in one bore, one tube up to the lid, before another bore is started. The crates can be no fewer than the order's weight over the 300 kg
          limit, rounded up (nor fewer than its big gaskets that share no floor); while the plan is above that, a tree over the bores: each light crate's big gasket is
          tried with its bore kept for a heavy size that stands on its own in another crate, a branch each, the three most hopeful carried on, up to three bores kept;
          a plan at the bound ends it. Last, a stack of one size still standing on its own goes into a free bore that takes it, in its own crate or another one under
          the weight limit and the lid.
        </p>
        <p>
          <b>As a packer packs.</b> With standard crate sizes and <i>Pack as a packer does</i> on, each crate starts with the biggest gasket left: it picks the box and
          stands on its floor, in one stack if the box is high enough. The smaller gaskets then go inside, size by size, each into the tightest bore that takes it, whatever
          is in it already, up to the lid; what goes in no bore stands beside, if all of it fits. The crate's height is chosen last: the lowest box with that floor that takes
          its tallest stack. The <b>floor plan</b> button in the Crates view shows the layout from above. A size stays together: it goes into a crate whole, or in
          fair stacks if it needs several anyway. What is left starts the next crate. With <i>Fewest crates first</i> (on) each crate is the box that takes the most of what is
          left (the smallest of those that take nearly as much), then shrunk to the smallest box that takes the same: fewer crates, a little more volume. In these crates the lid limits a stack, not <i>Tallest stack</i>.
        </p>
        <p>
          <b>Clearances.</b> <i>Nested gasket to the bore, all round</i> is kept between a nested stack and the bore it stands in (and at least as much between stacks in one bore); <i>Between stacks</i> between stacks and between squares; <i>To the crate wall</i>{' '}
          round the squares; <i>Under the lid</i> above the tallest stack.
        </p>
        <p>
          <b>Crates.</b> Every crate is made to measure. It starts with the largest square left and is a grid of cells that size; squares nearly as big fill the other cells, and
          smaller squares stand on the floor (several side by side in one cell) or straight on a square of nearly their size, never on a much bigger one; gaskets of different sizes never stand on each other (only the same size, or inside). The grid is chosen so the crates use the least deck area once they stand on the vehicle (two or
          three narrow crates across the deck rather than one wide one), within <i>Longest side</i> and <i>Most per crate</i>. The crate is then sized round what it holds, with the
          wall clearance and the lid headroom, to the nearest 10 mm. The layout name says how it is laid out: <b>1 × 3 · 600</b> is one cell across, three along, for 600 mm squares.
        </p>
        <p>
          <b>The works' way.</b> The starting settings are tuned to the boxes the works really used (the signed packing check lists of past orders). With <i>Square crates</i> a
          crate is a square grid; with <i>Stack same-size squares before widening</i> squares of a size stand on one another up to the height limit before another cell is added,
          so a big gasket gets a box of its own; <i>Room for smaller</i> widens a square crate so the smaller squares fit in it too, and its empty cells take them.{' '}
          <i>Height to side</i> keeps a crate's stacks no taller than that many times its largest square (0: only <i>Tallest inside</i>). <i>Smaller on bigger from</i> lets a
          square ride on a bigger one only if it is at least that share of its side (0: any). <i>Whole inches outside</i> rounds the outside up to whole inches, as on the annexure.{' '}
          <i>Wall room, at least</i> gives big gaskets more room: the clearance to the walls, both sides together, is at least that share of the largest gasket's OD (the
          works' big boxes run about 12 % wider than the gasket). <i>Share a size evenly over its crates</i> splits gaskets of a size that need several crates into equal
          crates — 40 in two of 20, not 30 and 10.
        </p>
        <p>
          A spiral wound gasket does not lie flat: each takes at least <i>Spiral wound bow</i> × its OD of height. A cardboard square goes under every <i>Gaskets to a cardboard</i>{' '}
          gaskets; a <i>Corrugated under KAM / DJ</i> square (3-ply) goes under every kammprofile and double jacketed one. <i>Nest in bores up to</i> stops bigger gaskets taking others in their bore (0: any); a gasket described{' '}
          <b>WITH RIB</b> has pass-partition ribs across its bore and never takes any. A crate with no more than <i>Light box up to</i> kg of gaskets is a light box —{' '}
          <i>Light box sides</i>, no skids — and skids go only under crates of more than <i>Skids from</i> kg.
        </p>
      </>
    ),
  },
  {
    id: 'load',
    title: 'Loading and balance',
    body: (
      <>
        <p>
          Crates stand in rows across the deck, kept <i>To the walls</i> and <i>Between crates</i> apart, in <b>columns</b> as a loader builds them (and as EasyCargo does): the
          biggest footprint first, each crate on top of a column whose top crate it stands on whole (same footprint or bigger, heavier underneath, under the roof and no more
          than <i>Most crates high</i>), else starting a column of its own; a smaller crate stands in the middle of the one under it. With <i>One crate across four</i> on, a
          crate may also ride across four identical crates in a 2 × 2 block, big enough to bear on all four and no heavier than half of them.{' '}
          <i>Stack when it saves a vehicle</i> keeps everything on the floor unless stacking means one vehicle fewer.
        </p>
        <p>
          <b>Centre of gravity.</b> The ideal point lies between the kingpin (or front axle) and the rear axles, in proportion to what each may carry (the green line on the deck).
          The rows are ordered to bring the centre of gravity onto it; a short load may start back from the front wall, which then needs blocking. Each row is mirrored
          if that keeps the load even side to side. The bars on the right show the load on each bearing point against its limit.
        </p>
        <p>
          <b>Vehicle type.</b> On <b>Auto</b> every type on the list is tried: the one that carries every crate in the fewest vehicles, and of those the least deck, wins; the last,
          part-full vehicle is then swapped for the smallest type that still takes its crates. The Load screen lists how each type would do; click one to use it. The list holds the
          common Indian bodies (Tata Ace to 40 ft trailer) with typical sizes and payloads. Bodies vary by builder, so the axle positions and limits are typical figures: enter your
          transporter's under Settings → Vehicle.
        </p>
        <p>
          <b>Each crate's centre of gravity.</b> After a crate is filled, its piles are moved about its grid, heaviest first, to bring its centre of gravity to the middle; the
          truck's centre of gravity is then worked out from each crate's own, where it stands.
        </p>
      </>
    ),
  },
  {
    id: 'view',
    title: 'The 3D view',
    body: (
      <>
        <ul>
          <li>
            Drag to turn, right-drag to move, scroll to zoom. Click a crate (or its row on the left) to pick it: the view closes in, its walls turn see-through over its
            stacks where they stand, and the crates round it go faint. Click it again, or empty space, to close it.
          </li>
          <li>
            The Crates screen shows one crate open, every layer drawn. The pull-apart button floats the squares apart, each tagged with its packing order and how many gaskets
            it carries (no tags on a crate of more than 40 squares, where they would hide one another); the Packing order list says where each square went.
          </li>
          <li>
            <b>The tilt test</b> (the tilted-crate button on the Crates screen): tilt the crate any of eight ways, up to 45°, and see which stack gives first. Each
            stack is in wraps of film (at most 10 gaskets of a line to a wrap; <i>Gaskets of a line in one wrap</i>), cardboard between wraps, and a buffer between
            stacks as high as the stack beside it and 25 mm more (the walls hold to the lid). A wrap wholly above its buffer is free: it slides off onto the next
            stack when the tilt passes the friction's angle (film on cardboard, 0.4: some 22°), or tips over the edge of the ring under it first if it is
            slender — not under a lid too close for it to turn over. The crate itself goes over its own edge when its centre of gravity passes it. Stacks
            leaning on their buffers turn amber, the harder the more; a part that goes turns red and is shown going. Tilting by θ is as a steady push of
            g·tan θ along the floor: 27° is 0.5 g (cornering), 39° is 0.8 g (braking). <i>Show its weak side</i> turns to the crate's weakest way and tilts
            it till something gives. The planner keeps every crate's stacks level by the same rule, so a crate it packs loses nothing short of going over itself.
          </li>
          <li>The round buttons give the 3D, side, top and rear views; the scan button shows inside the crates.</li>
          <li>The card over the view says how much of the container's space and payload the load takes, and how far the centre of gravity is from the ideal point.</li>
          <li>
            The container is drawn as its floor and walls; the walls between you and the load drop away whichever way you turn. Each crate is painted in its
            layout's colour, the same colour as its square in the list, with its number and size printed on every face. Pick a crate, in the list or in the view,
            to see what is in it. Inside, the gaskets are coloured by line, on their cardboard squares.
          </li>
          <li>
            <b>Your own truck.</b> Drop a tractor model (.glb or .gltf, without Draco compression) on the page, or upload it under Settings → Truck model. It is shown in the
            theme's colours and scaled to a 2.55 m width; <i>Turn 90°</i> if it faces the wrong way. Check the model's licence allows this use. Only the tractor is replaced;
            the trailer stays the cut-away load space. With a tractor, the container is drawn on its trailer.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: 'keys',
    title: 'Keys',
    body: (
      <table className="table compact">
        <tbody>
          <tr>
            <td>
              <kbd>Ctrl</kbd> + <kbd>O</kbd>
            </td>
            <td>Upload a PRN</td>
          </tr>
          <tr>
            <td>
              <kbd>1</kbd> – <kbd>4</kbd>
            </td>
            <td>Load, Crates, Lines, Report</td>
          </tr>
          <tr>
            <td>
              <kbd>F1</kbd>
            </td>
            <td>Help</td>
          </tr>
          <tr>
            <td>
              <kbd>Esc</kbd>
            </td>
            <td>Close a panel</td>
          </tr>
        </tbody>
      </table>
    ),
  },
];

export function HelpDialog({ onClose, version }: { onClose: () => void; version: string }) {
  const [at, setAt] = useState('start');
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  const topic = TOPICS.find((t) => t.id === at) ?? TOPICS[0];
  return (
    <div className="sheet-scrim center" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="help" role="dialog" aria-modal="true" aria-labelledby="help-title">
        <nav className="help-nav" aria-label="Help topics">
          <h2 id="help-title">Help</h2>
          {TOPICS.map((t) => (
            <button key={t.id} type="button" className={t.id === at ? 'is-on' : ''} onClick={() => setAt(t.id)}>
              {t.title}
            </button>
          ))}
          <p className="muted small help-version">WaveForce {version}</p>
        </nav>
        <article className="help-body">
          <header>
            <h3>{topic.title}</h3>
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
              <Icon name="close" />
            </button>
          </header>
          {topic.body}
        </article>
      </div>
    </div>
  );
}
