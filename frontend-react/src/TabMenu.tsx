import { useEffect, useRef, type ReactNode } from "react";

export type MenuItem = [id: string, label: string, icon: string];
export interface MenuGroup { title: string; items: MenuItem[]; phoneOnly?: boolean }

/**
 * A top-bar menu: a button that opens a list of grouped items. Arrow keys
 * move through the items (Home/End jump, focus wraps), focus lands on the
 * first item when it opens, and Escape or a click outside closes it, with
 * focus back on the button. Only one menu is open at a time (the parent
 * holds which).
 */
export default function TabMenu({ label, button, groups, current, active, open, onToggle, onClose, onPick, className = "" }: {
  label: string;
  /** the button's content (text, or an icon); `label` names the menu either way */
  button: ReactNode;
  groups: MenuGroup[];
  current: string;
  active: boolean;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onPick: (id: string) => void;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        ref.current?.querySelector<HTMLElement>("button")?.focus();
      }
    };
    ref.current?.querySelector<HTMLElement>(".tab-menu-item")?.focus(); // keyboard users land on the first item
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  return (
    <div className={`tab-menu ${className}`} ref={ref}>
      <button className={`tab ${active ? "on" : ""} ${className.includes("tab-menu-icon-btn") ? "tab-icon" : ""}`}
              onClick={onToggle} aria-haspopup="true" aria-expanded={open} aria-label={typeof button === "string" ? undefined : label}
              title={typeof button === "string" ? undefined : label}>
        {button}
        {typeof button === "string" && <span className={`tab-caret ${open ? "open" : ""}`} aria-hidden="true" />}
      </button>
      {open && (
        <div
          className="tab-menu-list"
          role="menu"
          aria-label={label}
          onKeyDown={(e) => {
            const items = [...e.currentTarget.querySelectorAll<HTMLElement>(".tab-menu-item")].filter((el) => el.offsetParent !== null);
            const at = items.indexOf(document.activeElement as HTMLElement);
            const go = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[e.key];
            if (go === undefined) return;
            e.preventDefault();
            items[(go + items.length) % items.length]?.focus();
          }}
        >
          {groups.map((g) => (
            <div key={g.title} role="group" aria-label={g.title} className={g.phoneOnly ? "phone-only" : undefined}>
              <div className="tab-menu-h" aria-hidden="true">{g.title}</div>
              {g.items.map(([id, itemLabel, icon]) => (
                <button key={id} role="menuitem" className={`tab-menu-item ${current === id ? "on" : ""}`} onClick={() => onPick(id)}>
                  <span className="tab-menu-icon" aria-hidden="true">{icon}</span>
                  {itemLabel}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
