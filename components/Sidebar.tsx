import React, { useState, useRef } from 'react';
import { ChatThread } from '../types';
import { Menu, Compose, Search } from './icons';

const XIcon: React.FC = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
);

interface Props {
  collapsed: boolean;
  drawerOpen: boolean;
  threads: ChatThread[];
  activeThreadId?: string;
  onToggleCollapse: () => void;
  onNewChat: () => void;
  onSelectThread: (t: ChatThread) => void;
}

const Sidebar: React.FC<Props> = ({
  collapsed, drawerOpen, threads, activeThreadId, onToggleCollapse, onNewChat, onSelectThread,
}) => {
  const cls = 'sidebar' + (collapsed ? ' collapsed' : '') + (drawerOpen ? ' drawer-open' : '');
  const noThread = !activeThreadId;
  const [searchOpen, setSearchOpen] = useState(false);
  const [q, setQ] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const query = q.trim().toLowerCase();
  const shown = query ? threads.filter((t) => (t.title || '').toLowerCase().includes(query)) : threads;

  const openSearch = () => { setSearchOpen(true); requestAnimationFrame(() => searchRef.current?.focus()); };
  const closeSearch = () => { setQ(''); setSearchOpen(false); };

  // Drag-to-resize the sidebar (desktop). Width persists across collapse toggles.
  const [width, setWidth] = useState<number | null>(null);
  const [resizing, setResizing] = useState(false);
  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    setResizing(true);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
    const onMove = (ev: MouseEvent) => setWidth(Math.min(480, Math.max(220, ev.clientX)));
    const onUp = () => {
      setResizing(false);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  return (
    <aside className={cls + (resizing ? ' resizing' : '')} style={!collapsed && width ? { width } : undefined}>
      {!collapsed && <div className="sb-resize" onMouseDown={startResize} role="separator" aria-label="Resize sidebar" />}
      <div className="sb-top">
        <button className="hamburger" onClick={onToggleCollapse} data-tip="Collapse or expand the sidebar" data-tip-pos="down" aria-label="Toggle sidebar"><Menu /></button>
      </div>

      <div className="sb-scroll">
        <button className={'nav-item' + (noThread ? ' active' : '')} onClick={onNewChat} data-tip="Start a new conversation">
          <Compose /><span>New chat</span>
        </button>

        <div className="sb-section">
          {!searchOpen && <span>Chats</span>}
          {threads.length > 0 && (
            <div className={'sb-search-box' + (searchOpen ? ' open' : '')}>
              <input
                ref={searchRef}
                className="sb-search"
                placeholder="Search chats…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onBlur={() => { if (!q.trim()) setSearchOpen(false); }}
                aria-label="Search previous chats"
                tabIndex={searchOpen ? 0 : -1}
              />
              <button
                type="button"
                className="sb-search-toggle"
                data-tip={searchOpen ? 'Close search' : 'Search previous chats'}
                aria-label={searchOpen ? 'Close search' : 'Search previous chats'}
                onClick={() => (searchOpen ? closeSearch() : openSearch())}
              >
                {searchOpen ? <XIcon /> : <Search />}
              </button>
            </div>
          )}
        </div>

        {threads.length === 0 ? (
          <div className="chat-empty">No conversations yet.</div>
        ) : shown.length === 0 ? (
          <div className="chat-empty">No matching chats.</div>
        ) : (
          shown.map((t) => (
            <button
              key={t.id}
              className={'chat-item' + (t.id === activeThreadId ? ' active' : '')}
              onClick={() => onSelectThread(t)}
              title={t.title}
            >
              {t.title}
            </button>
          ))
        )}
      </div>
    </aside>
  );
};

export default Sidebar;
