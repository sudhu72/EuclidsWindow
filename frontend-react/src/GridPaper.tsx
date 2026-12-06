import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { announce } from "./announce";

export interface GridState {
  cells: string[][];
  lines: boolean[]; // a rule under the row (the answer line in column sums)
}

export interface GridHandle {
  type: (ch: string) => void;
  move: (dc: number, dr?: number) => void;
  erase: () => void;
  focus: () => void;
}

export const newGrid = (rows = 8, cols = 12): GridState => ({
  cells: Array.from({ length: rows }, () => Array(cols).fill("")),
  lines: Array(rows).fill(false),
});

const SPOKEN: Record<string, string> = { "+": "plus", "-": "minus", "×": "times", "÷": "divided by", "=": "equals", ".": "point", "": "blank" };

/**
 * Digital graph paper for column arithmetic: every digit in its own square,
 * so place value stays lined up without a pen. One focusable grid, moved
 * with the arrow keys; typing fills the square and steps on (left-to-right,
 * or right-to-left the way column sums are worked).
 */
const GridPaper = forwardRef<GridHandle, { grid: GridState; onChange: (g: GridState) => void }>(function GridPaper({ grid, onChange }, ref) {
  const [pos, setPos] = useState<[number, number]>([0, grid.cells[0].length - 1]);
  const [rtl, setRtl] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  const rows = grid.cells.length, cols = grid.cells[0].length;

  const cellName = (r: number, c: number, v = grid.cells[r][c]) => `Row ${r + 1}, column ${c + 1}: ${SPOKEN[v] ?? v}`;

  function moveTo(r: number, c: number) {
    const nr = Math.max(0, Math.min(rows - 1, r)), nc = Math.max(0, Math.min(cols - 1, c));
    setPos([nr, nc]);
  }
  function setCell(r: number, c: number, v: string) {
    const cells = grid.cells.map((row) => row.slice());
    cells[r][c] = v;
    onChange({ ...grid, cells });
  }
  function type(ch: string) {
    const [r, c] = pos;
    setCell(r, c, ch);
    moveTo(r, c + (rtl ? -1 : 1));
  }
  function erase() {
    const [r, c] = pos;
    setCell(r, c, "");
    moveTo(r, c + (rtl ? 1 : -1));
  }
  function toggleLine() {
    const lines = grid.lines.slice();
    lines[pos[0]] = !lines[pos[0]];
    onChange({ ...grid, lines });
    announce(lines[pos[0]] ? `Line drawn under row ${pos[0] + 1}.` : `Line under row ${pos[0] + 1} removed.`);
  }
  function readRow() {
    const r = pos[0];
    const text = grid.cells[r].join("").trim();
    announce(text ? `Row ${r + 1}: ${grid.cells[r].filter(Boolean).map((v) => SPOKEN[v] ?? v).join(" ")}` : `Row ${r + 1} is empty.`);
  }

  useImperativeHandle(ref, () => ({
    type,
    move: (dc, dr = 0) => moveTo(pos[0] + dr, pos[1] + dc),
    erase,
    focus: () => box.current?.focus(),
  }));

  function onKey(e: React.KeyboardEvent) {
    const [r, c] = pos;
    const map: Record<string, () => void> = {
      ArrowUp: () => moveTo(r - 1, c), ArrowDown: () => moveTo(r + 1, c),
      ArrowLeft: () => moveTo(r, c - 1), ArrowRight: () => moveTo(r, c + 1),
      Home: () => moveTo(r, 0), End: () => moveTo(r, cols - 1),
      Backspace: erase, Delete: () => setCell(r, c, ""),
      Enter: () => moveTo(r + 1, rtl ? cols - 1 : 0),
    };
    if (map[e.key]) { e.preventDefault(); map[e.key](); return; }
    const ch = e.key === "*" ? "×" : e.key === "/" ? "÷" : e.key;
    if (/^[0-9+\-×÷=.]$/.test(ch) && !e.ctrlKey && !e.metaKey) { e.preventDefault(); type(ch); }
  }

  return (
    <div className="gridpaper">
      <div className="gridpaper-tools">
        <button className="btn" onClick={toggleLine}>{grid.lines[pos[0]] ? "Remove line under row" : "Line under this row"}</button>
        <button className="btn" onClick={() => setRtl((v) => !v)} aria-pressed={rtl}>
          Writing {rtl ? "right to left ←" : "left to right →"}
        </button>
        <button className="btn" onClick={readRow}>🔊 Read row</button>
        <button className="btn" onClick={() => onChange(newGrid(rows, cols))}>Clear grid</button>
      </div>
      <div
        ref={box}
        className="gridpaper-grid"
        role="grid"
        tabIndex={0}
        aria-label="Grid paper. Arrow keys move, digits and + − × ÷ = fill a square."
        aria-activedescendant={`gp-${pos[0]}-${pos[1]}`}
        onKeyDown={onKey}
        style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}
      >
        {grid.cells.map((row, r) => (
          <div key={r} role="row" className="gp-row">
          {row.map((v, c) => (
            <div
              key={`${r}-${c}`}
              id={`gp-${r}-${c}`}
              role="gridcell"
              aria-label={cellName(r, c)}
              className={`gp-cell ${grid.lines[r] ? "lined" : ""} ${pos[0] === r && pos[1] === c ? "active" : ""}`}
              onClick={() => { moveTo(r, c); box.current?.focus(); }}
            >
              {v}
            </div>
          ))}
          </div>
        ))}
      </div>
    </div>
  );
});

export default GridPaper;
