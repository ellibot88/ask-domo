import React, { useEffect, useRef, useState } from 'react';
import { Shield, Database, FileText, SendUp } from './icons';
import { DatasetMeta, FilesetMeta } from '../types';

interface SourceItem { id: string; name: string; rowCount?: number; }

interface Props {
  onSubmit: (text: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  datasets?: DatasetMeta[] | null;
  filesets?: FilesetMeta[] | null;
  selectedDatasets: DatasetMeta[];
  selectedFilesets: FilesetMeta[];
  onAddDataset: (d: DatasetMeta) => void;
  onRemoveDataset: (id: string) => void;
  onAddFileset: (f: FilesetMeta) => void;
  onRemoveFileset: (id: string) => void;
  onSearchDatasets?: (q: string) => Promise<DatasetMeta[]>;
  onLoadMoreDatasets?: () => void;
  datasetsHasMore?: boolean;
}

const PLACEHOLDER = 'Ask anything, search your data, documents, dashboards, and apps';
const PAGE = 60;

const XIcon: React.FC = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
);

const Composer: React.FC<Props> = ({
  onSubmit, disabled, autoFocus,
  datasets, filesets,
  selectedDatasets, selectedFilesets,
  onAddDataset, onRemoveDataset, onAddFileset, onRemoveFileset,
  onSearchDatasets, onLoadMoreDatasets, datasetsHasMore,
}) => {
  const [value, setValue] = useState('');
  const taRef = useRef<HTMLTextAreaElement>(null);
  const hasPills = selectedDatasets.length > 0 || selectedFilesets.length > 0;

  const grow = () => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 150) + 'px';
  };

  const submit = () => {
    const text = value.trim();
    if (!text || disabled) return;
    setValue('');
    if (taRef.current) taRef.current.style.height = 'auto';
    onSubmit(text);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
  };

  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      {hasPills && (
        <div className="scope-pills">
          {selectedDatasets.map((d) => (
            <Pill key={'d' + d.id} name={d.name} icon={<Database />} onRemove={() => onRemoveDataset(d.id)} />
          ))}
          {selectedFilesets.map((f) => (
            <Pill key={'f' + f.id} name={f.name} icon={<FileText />} onRemove={() => onRemoveFileset(f.id)} />
          ))}
        </div>
      )}

      <div className="composer-input-row">
        <span className="input-shield" title="Your data stays in Domo"><Shield /></span>
        <textarea
          ref={taRef}
          rows={1}
          placeholder={PLACEHOLDER}
          value={value}
          disabled={disabled}
          autoFocus={autoFocus}
          onChange={(e) => { setValue(e.target.value); grow(); }}
          onKeyDown={onKeyDown}
        />
      </div>
      <div className="composer-row">
        <SourcePicker
          tip="Add a dataset as context" heading="Datasets in this instance" emptyLabel="No datasets available." showRows
          icon={<Database />} items={datasets}
          onSearch={onSearchDatasets as any}
          onPick={(it) => onAddDataset(it as DatasetMeta)}
          onLoadMore={onLoadMoreDatasets}
          hasMore={datasetsHasMore}
        />
        <SourcePicker
          tip="Add a document as context" heading="Documents in this instance" emptyLabel="No documents available."
          icon={<FileText />} items={filesets}
          onPick={(it) => onAddFileset(it as FilesetMeta)}
        />
        <div className="spacer" />
        <button type="submit" className="send-btn" aria-label="Send" data-tip="Send your question" disabled={disabled || !value.trim()}><SendUp /></button>
      </div>
    </form>
  );
};

const Pill: React.FC<{ name: string; icon: React.ReactNode; onRemove: () => void }> = ({ name, icon, onRemove }) => (
  <span className="scope-pill" title={name}>
    {icon}
    <span className="scope-pill-name">{name}</span>
    <button type="button" className="scope-pill-x" aria-label={`Remove ${name}`} data-tip="Remove this source" onClick={onRemove}><XIcon /></button>
  </span>
);

interface PickerProps {
  tip: string;
  heading: string;
  emptyLabel: string;
  icon: React.ReactNode;
  items?: SourceItem[] | null;   // null = still loading
  showRows?: boolean;
  onPick: (item: SourceItem) => void;
  onSearch?: (q: string) => Promise<SourceItem[]>; // server relevance search (dataset) mode
  onLoadMore?: () => void;                          // fetch next network page (browse mode)
  hasMore?: boolean;                                // more browse pages exist on the server
}

const SourcePicker: React.FC<PickerProps> = ({ tip, heading, emptyLabel, icon, items, showRows, onPick, onSearch, onLoadMore, hasMore }) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [visible, setVisible] = useState(PAGE);
  const [serverResults, setServerResults] = useState<SourceItem[] | null>(null);
  const [searchBusy, setSearchBusy] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (!open) { setSearch(''); setVisible(PAGE); setServerResults(null); setSearchBusy(false); return; }
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('click', onDoc);
    return () => document.removeEventListener('click', onDoc);
  }, [open]);

  // server-side search (datasets) — debounced
  useEffect(() => {
    if (!onSearch) return;
    const qq = search.trim();
    if (!qq) { setServerResults(null); setSearchBusy(false); return; }
    setSearchBusy(true);
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      try { setServerResults(await onSearch(qq)); } catch { setServerResults([]); }
      setVisible(PAGE); setSearchBusy(false);
    }, 300);
    return () => clearTimeout(debounceRef.current);
  }, [search, onSearch]);

  const loading = items === null || items === undefined;
  const q = search.trim().toLowerCase();
  const showSearch = !!onSearch || (!!items && items.length > 8);

  let display: SourceItem[] = [];
  let footer: string | null = null;
  if (onSearch && q) {
    // dataset server relevance search
    const r = serverResults || [];
    display = r.slice(0, visible);
    if (searchBusy) footer = 'Searching…';
    else if (r.length === 0) footer = 'No matches.';
    else if (display.length < r.length) footer = `Showing ${display.length} of ${r.length}`;
  } else {
    // browse (datasets already created-desc) or static (filesets) — client filter + lazy render
    const base = items || [];
    const filtered = (!onSearch && q) ? base.filter((it) => it.name.toLowerCase().includes(q)) : base;
    display = filtered.slice(0, visible);
    if (q && filtered.length === 0) footer = 'No matches.';
    else if (display.length < filtered.length) footer = `Showing ${display.length} of ${filtered.length}`;
  }

  const onScroll = () => {
    const el = bodyRef.current;
    if (!el) return;
    const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
    if (!atEnd) return;
    setVisible((v) => v + PAGE);   // lazy-render more of what's loaded
    // Browse mode (not server-search): once we've nearly rendered everything loaded and
    // the server has more pages, fetch the next network page.
    const browseMode = !(onSearch && search.trim());
    if (browseMode && hasMore && onLoadMore && (items?.length ?? 0) - visible <= PAGE) onLoadMore();
  };

  return (
    <div className="ds-wrap" ref={wrapRef}>
      <button type="button" className={'icon-btn' + (open ? ' on' : '')} data-tip={tip} aria-label={tip}
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}>
        {icon}
      </button>
      {open && (
        <div className="ds-popover" onClick={(e) => e.stopPropagation()}>
          <div className="ds-head">{icon}<span>{heading}</span></div>
          {showSearch && (
            <div className="ds-search-wrap">
              <input className="ds-search" placeholder="Search by name…" value={search} autoFocus
                onChange={(e) => { setSearch(e.target.value); setVisible(PAGE); }} />
            </div>
          )}
          <div className="ds-body" ref={bodyRef} onScroll={onScroll}>
            {loading && <div className="ds-status">Loading…</div>}
            {!loading && items && items.length === 0 && <div className="ds-status">{emptyLabel}</div>}
            {!loading && display.map((it) => (
              <button type="button" className="ds-item" key={it.id} title={it.name} onClick={() => { onPick(it); setOpen(false); }}>
                {icon}
                <span className="ds-name">{it.name}</span>
                {showRows && typeof it.rowCount === 'number' && <span className="ds-rows">{it.rowCount.toLocaleString()} rows</span>}
              </button>
            ))}
            {!loading && footer && <div className="ds-status">{footer}</div>}
          </div>
        </div>
      )}
    </div>
  );
};

export default Composer;
