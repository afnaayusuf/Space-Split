"""One Excel file per order of the packing history, ready to upload to the planner.

    python3 scripts/prn_excels.py [out dir]      (default: scorecard/prn, which git ignores)

Each file has two sheets:
  PRN           - what the planner reads: PRN No, Customer and Date above a table of
                  SL No, Description, Qty, UOM (descriptions exactly as on the packing list).
                  Struck-out lines of a partial shipment (quantity 0) are left out: they were not packed.
  Packing list  - for comparison only: the boxes the works packed (inches, pieces, gross kg),
                  every line with the box it went in, and the transcription notes. Its columns are named
                  so the planner never reads it as a table of gaskets.

Orders go in held-out/ (the test orders, never used for tuning) and tuning/. Orders with nothing the
planner can size (261000001, a rubber sheet roll) or no packing record (261000079) are left out.
"""

import json
import sys
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "scorecard/prn")
history = json.loads(Path("app/pack/history.json").read_text())

FONT = "Arial"
BASE = Font(name=FONT, size=10)
BOLD = Font(name=FONT, size=10, bold=True)
HEAD = Font(name=FONT, size=10, bold=True, color="FFFFFF")
TITLE = Font(name=FONT, size=12, bold=True)
NOTE = Font(name=FONT, size=9, italic=True, color="555555")
FILL = PatternFill("solid", fgColor="1F4E78")
THIN = Side(style="thin", color="BFBFBF")
BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
WRAP = Alignment(wrap_text=True, vertical="top")


def table(ws, row, cols, rows, widths=None):
    for i, name in enumerate(cols, 1):
        c = ws.cell(row=row, column=i, value=name)
        c.font = HEAD
        c.fill = FILL
        c.border = BOX
        c.alignment = Alignment(vertical="center")
    for r, values in enumerate(rows, row + 1):
        for i, v in enumerate(values, 1):
            c = ws.cell(row=r, column=i, value=v)
            c.font = BASE
            c.border = BOX
            if isinstance(v, str) and len(v) > 40:
                c.alignment = WRAP
    return row + len(rows) + 1


written = {"held-out": 0, "tuning": 0}
left_out = []
for o in history:
    lines = [l for l in o["lines"] if (l.get("qty") or 0) > 0]
    if o["split"] == "excluded" or not lines:
        left_out.append(f"{o['prn']} ({o.get('why') or 'no lines'})")
        continue
    folder = "held-out" if o["split"] == "test" else "tuning"
    wb = Workbook()

    # ---- the PRN: what the planner reads
    ws = wb.active
    ws.title = "PRN"
    for r, (k, v) in enumerate([("PRN No", o["prn"]), ("Customer", o["customer"]), ("Date", o["date"])], 1):
        ws.cell(row=r, column=1, value=k).font = BOLD
        ws.cell(row=r, column=2, value=v).font = BASE
    table(ws, 5, ["SL No", "Description", "Qty", "UOM"], [[l["sl"], l["desc"], l["qty"], l.get("uom") or "NOS"] for l in lines])
    ws.column_dimensions["A"].width = 11
    ws.column_dimensions["B"].width = 95
    ws.column_dimensions["C"].width = 8
    ws.column_dimensions["D"].width = 8
    ws.freeze_panes = "A6"

    # ---- the packing list, for comparison
    pl = wb.create_sheet("Packing list")
    pl["A1"] = f"How the works packed PRN {o['prn']} (from the signed packing check list)"
    pl["A1"].font = TITLE
    pl["A2"] = "For comparison only: the planner reads the PRN sheet."
    pl["A2"].font = NOTE
    row = table(
        pl,
        4,
        ["Box", "Length (in)", "Width (in)", "Height (in)", "Pieces", "Gross (kg)"],
        [[b["no"], b["L"], b["B"], b["H"], b["pcs"], b["kg"]] for b in o["boxes"]],
    )
    row = table(
        pl,
        row + 1,
        ["SL", "Gasket", "Packed", "In box"],
        [[l["sl"], l["desc"], l["qty"], l["box"] or "-"] for l in o["lines"]],
    )
    if o.get("doubts"):
        pl.cell(row=row + 1, column=1, value="Notes from reading the scanned list").font = BOLD
        for k, d in enumerate(o["doubts"], row + 2):
            c = pl.cell(row=k, column=1, value=d)
            c.font = NOTE
    for col, w in zip("ABCDEF", [7, 95, 10, 10, 9, 11]):
        pl.column_dimensions[col].width = w

    for sheet in (ws, pl):
        sheet.page_setup.orientation = "landscape"
        sheet.page_setup.fitToWidth = 1
        sheet.page_setup.fitToHeight = 0
        sheet.sheet_properties.pageSetUpPr.fitToPage = True
    path = OUT / folder / f"PRN {o['prn']}.xlsx"
    path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(path)
    written[folder] += 1

print(f"{OUT}: {written['held-out']} held-out + {written['tuning']} tuning orders; left out: {', '.join(left_out)}")
