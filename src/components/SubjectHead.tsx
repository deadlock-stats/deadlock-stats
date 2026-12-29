import type { ReactNode } from "react";
import { Icon } from "./ui";

/** Underlined tabs that switch what a page shows; `aside` stands at the right end of the row. */
export function PageTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  aside,
}: {
  tabs: readonly { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  label: string;
  aside?: ReactNode;
}) {
  return (
    <div className="page-tabs">
      <div className="page-tab-list" role="tablist" aria-label={label}>
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" className="page-tab" aria-selected={value === t.id} onClick={() => onChange(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {aside}
    </div>
  );
}

/** Small rounded tabs inside a page, for a choice below the page's own tabs. */
export function PillTabs<T extends string>({ tabs, value, onChange, label }: { tabs: readonly { id: T; label: string; title?: string }[]; value: T; onChange: (id: T) => void; label: string }) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" className="tab" title={t.title} aria-selected={value === t.id} onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** The card a hero or a player is known by. It stays the same on every tab below it: who, their key figures, the tabs. */
export function SubjectHead({
  picture,
  name,
  onBack,
  below,
  marks,
  tabs,
}: {
  picture: ReactNode;
  name: ReactNode;
  /** The way back, above the name. */
  onBack?: () => void;
  /** One line under the name. */
  below?: ReactNode;
  marks: ReactNode;
  tabs: ReactNode;
}) {
  return (
    <section className="card subject">
      <div className="subject-id">
        {picture}
        <div className="subject-name">
          {onBack && (
            <button type="button" className="subject-back" onClick={onBack}>
              <Icon name="back" size={13} />
              Back
            </button>
          )}
          <div className="subject-title">{name}</div>
          {below}
        </div>
        <div className="subject-marks">{marks}</div>
      </div>
      {tabs}
    </section>
  );
}

/** One key figure in the head: the number, and below it what it is. */
export function Mark({ value, label, title, own }: { value: ReactNode; label: ReactNode; title?: string; own?: boolean }) {
  return (
    <div className={`mark${own ? " own" : ""}`} title={title}>
      <span className="mark-value">{value}</span>
      <span className="mark-label">{label}</span>
    </div>
  );
}
