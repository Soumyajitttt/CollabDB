import { ArrowUturnLeftIcon, ArrowUturnRightIcon, BarsArrowDownIcon, PlusIcon } from "@heroicons/react/24/outline";

/** Placeholders shaped like the real content, so nothing jumps when it arrives. */
const Bar = ({ w }: { w: number | string }) => <span className="skel" style={{ width: w }} aria-hidden />;

export function TableListSkeleton() {
  // Same classes as a real row (DocList), so the columns line up.
  return (
    <div role="status" aria-label="Loading tables">
      <ul aria-hidden>
        {[120, 90, 150].map((w) => (
          <li key={w}>
            <div className="doccard">
              <span className="doccard-name"><Bar w={w} /></span>
              <span className="doccard-members">
                <span className="avatar skel" />
                <span className="avatar skel" />
                <span className="avatar skel" />
              </span>
              <span><Bar w={44} /></span>
            </div>
            <span className="row-action" />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function GridSkeleton() {
  return (
    <div className="skel-grid" role="status" aria-label="Opening table">
      {/* Real buttons, disabled until the table has loaded: their labels never change. */}
      <div className="grid-tools">
        <div className="tool-group">
          <button className="btn" disabled><PlusIcon className="icon" aria-hidden />Add row</button>
          <button className="btn" disabled><BarsArrowDownIcon className="icon" aria-hidden />Insert below</button>
        </div>
        <div className="tool-group">
          <button className="btn" disabled aria-label="Undo"><ArrowUturnLeftIcon className="icon" aria-hidden /></button>
          <button className="btn" disabled aria-label="Redo"><ArrowUturnRightIcon className="icon" aria-hidden /></button>
        </div>
      </div>
      {Array.from({ length: 12 }, (_, r) => (
        <div key={r} className={r === 0 ? "skel-row head" : "skel-row"}>
          <Bar w={14} />
          {[0, 1, 2, 3].map((c) => <Bar key={c} w={`${40 + ((r * 3 + c * 5) % 7) * 7}%`} />)}
        </div>
      ))}
    </div>
  );
}