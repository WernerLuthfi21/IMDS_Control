"use client";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type MenuItem =
  | { sep: true }
  | { sep?: false; label: string; sub?: string; glyph?: string; tone?: string; current?: boolean; danger?: boolean; disabled?: boolean; run: () => void };

/**
 * A small action menu (the legacy Tracker's row menu): opens under its button, keeps next to it while the
 * page or a dialog scrolls, arrows / Home / End move, Escape or Tab closes and returns focus to the button.
 * Rendered into the nearest open <dialog> (top layer) or the body, so it stays above modal content.
 */
type Props = { label: string; title: string; button: ReactNode; className?: string; disabled?: boolean; items: () => MenuItem[] };

export function Menu({ label, title, button, className = "btn", disabled, items }: Props) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const [list, setList] = useState<MenuItem[]>([]);
  const [host, setHost] = useState<Element | null>(null);

  const place = () => {
    const b = opener.current?.getBoundingClientRect(), el = box.current;
    if (!b || !el) return;
    if (b.bottom < 0 || b.top > window.innerHeight) { setOpen(false); return; }
    const w = el.offsetWidth, h = el.offsetHeight;
    let top = b.bottom + 6; if (top + h > window.innerHeight - 8) top = Math.max(8, b.top - h - 6);
    setPos({ left: Math.min(Math.max(8, b.right - w), window.innerWidth - w - 8), top });
  };
  useLayoutEffect(() => { if (open) { place(); (box.current?.querySelector<HTMLButtonElement>(".trk-menu-item.current:not([disabled])") || box.current?.querySelector<HTMLButtonElement>(".trk-menu-item:not([disabled])"))?.focus(); } }, [open]);
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node) && !opener.current?.contains(e.target as Node)) setOpen(false); };
    const sc = (e: Event) => { if (!box.current?.contains(e.target as Node)) place(); };
    document.addEventListener("pointerdown", out, true); document.addEventListener("scroll", sc, true); window.addEventListener("resize", place);
    return () => { document.removeEventListener("pointerdown", out, true); document.removeEventListener("scroll", sc, true); window.removeEventListener("resize", place); };
  }, [open]);

  function close(focus = true) { setOpen(false); if (focus) opener.current?.focus(); }
  function key(e: KeyboardEvent) {
    const btns = [...(box.current?.querySelectorAll<HTMLButtonElement>(".trk-menu-item:not([disabled])") || [])];
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === "Tab") { e.preventDefault(); close(); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); btns[(i + (e.key === "ArrowDown" ? 1 : -1) + btns.length) % btns.length]?.focus(); }
    else if (e.key === "Home" || e.key === "End") { e.preventDefault(); btns[e.key === "Home" ? 0 : btns.length - 1]?.focus(); }
  }
  return <>
    <button ref={opener} type="button" className={className} aria-haspopup="menu" aria-expanded={open} aria-label={label} disabled={disabled}
      onClick={() => { if (open) { close(false); return; } setHost(opener.current?.closest("dialog[open]") || opener.current?.closest("[data-tracker-shell]") || document.body); setList(items()); setOpen(true); }}>{button}</button>
    {open && host && createPortal(
      <div ref={box} className="trk-menu" role="menu" aria-label={title} style={{ left: pos.left, top: pos.top }} onKeyDown={key}>
        <div className="trk-menu-h" aria-hidden="true">{title}</div>
        {list.map((it, i) => it.sep ? <div key={i} className="trk-menu-sep" role="separator"/> :
          <button key={i} type="button" role="menuitem" className={"trk-menu-item" + (it.current ? " current" : "") + (it.danger ? " danger" : "")} disabled={it.disabled}
            onClick={() => { close(); it.run(); }}>
            <span className={"trk-menu-g " + (it.tone || "")} aria-hidden="true">{it.glyph || ""}</span>
            <span className="trk-menu-l">{it.label}{it.sub && <small>{it.sub}</small>}</span>
            {it.current && <span className="trk-menu-now">Now</span>}
          </button>)}
      </div>, host)}
  </>;
}
