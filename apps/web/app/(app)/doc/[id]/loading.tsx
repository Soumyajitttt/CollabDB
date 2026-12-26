import Link from "next/link";
import { ArrowLeftIcon, ClockIcon, Square3Stack3DIcon } from "@heroicons/react/24/outline";
import { GridSkeleton } from "@/components/Skeletons";

export default function Loading() {
  return (
    <main className="shell work">
      <header className="top">
        <div className="title">
          <Link href="/" className="btn back-btn" aria-label="All tables"><ArrowLeftIcon className="icon" aria-hidden /></Link>
          <span className="skel" style={{ width: 160, height: 18 }} aria-hidden />
        </div>
        <div className="actions">
          <button className="btn" disabled><ClockIcon className="icon" aria-hidden />History</button>
          <button className="btn" disabled><Square3Stack3DIcon className="icon" aria-hidden />Versions</button>
        </div>
      </header>
      <div className="workarea"><GridSkeleton /></div>
    </main>
  );
}