import type { ReactNode } from "react";

// The frame every screen shares: a serif title, one line of context, then
// the content in a column. Spacing and width live in index.css (.page).
export default function PageFrame({
  title,
  lede,
  lead,
  children,
}: {
  title: string;
  lede?: ReactNode;
  /** Sits before the title, e.g. Home's mark. */
  lead?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="page">
      <div className="page__col">
        <header className="page__head">
          {lead}
          <div>
            <h1>{title}</h1>
            {lede && <p>{lede}</p>}
          </div>
        </header>
        {children}
      </div>
    </main>
  );
}
