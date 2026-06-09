import React, { useCallback, useEffect, useRef, useState } from 'react';
import domo from 'ryuu.js';
import Sidebar from './components/Sidebar';
import Composer from './components/Composer';
import AnswerCard from './components/AnswerCard';
import ThinkingIndicator from './components/ThinkingIndicator';
import { GemDefs, Gem, Menu, Database, FileText } from './components/icons';
import { Sender, Message, ChatThread, CurrentUser, DatasetMeta, FilesetMeta, Suggestion } from './types';
import { ask, generateSuggestions } from './services/chatService';
import { listDatasetsPage, searchDatasets } from './services/discoveryService';
import { listFilesets } from './services/domoService';
import { getCurrentUser } from './services/identity';
import { listThreads, saveThread, logQuestion } from './services/appdbService';

const isMobile = () => window.matchMedia('(max-width: 860px)').matches;
const nowISO = () => new Date().toISOString();
// Open a dataset's details page in Domo (new tab) — matches the answer-card source chip.
const openDataset = (id?: string) => { if (id) (domo as any).navigate(`/datasources/${id}/details/overview`, true); };
let seq = 0;
const uid = () => `m${Date.now()}_${++seq}`;

// Deterministic, always source-bound starter questions. Used when the LLM
// suggestion generator fails or returns nothing answerable. Every suggestion is
// tied to a real dataset/library in THIS instance, so clicking one can never ask
// about data the instance doesn't have. (Replaces the old hard-coded placeholders
// like "Summarize our refund policy", which were unbound, fell through to the
// router, and failed because no such data existed.)
function groundedFallback(datasets: DatasetMeta[], filesets: FilesetMeta[]): Suggestion[] {
  const out: Suggestion[] = [];
  datasets.slice(0, 3).forEach((d) => out.push({ text: `How many records are in ${d.name}?`, dataset: d }));
  if (filesets[0]) out.push({ text: `What topics are covered in ${filesets[0].name}?`, fileset: filesets[0] });
  return out.slice(0, 4);
}

const App: React.FC = () => {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [current, setCurrent] = useState<ChatThread | null>(null);
  const [loading, setLoading] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [datasets, setDatasets] = useState<DatasetMeta[] | null>(null);   // all datasets, created-desc (loaded once)
  const [filesets, setFilesets] = useState<FilesetMeta[] | null>(null);
  const [selectedDatasets, setSelectedDatasets] = useState<DatasetMeta[]>([]);
  const [selectedFilesets, setSelectedFilesets] = useState<FilesetMeta[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(true);
  const suggestionsDone = useRef(false);
  const lastQuestion = useRef<string>('');
  const lastScope = useRef<DatasetMeta[]>([]);
  const lastFilesetScope = useRef<FilesetMeta[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [dsHasMore, setDsHasMore] = useState(false);   // more browse pages on the server
  const dsLoadingMore = useRef(false);
  const DS_PAGE = 200;                                  // browse page size (created-desc)

  // ---- init ---- (threads per-user; datasets paged in, created-desc, in the background)
  useEffect(() => {
    getCurrentUser()
      .then((u) => {
        setUser(u);
        return listThreads(u.id);
      })
      .then((t) => t && setThreads(t))
      .catch(() => { setUser(null); listThreads().then(setThreads).catch(() => setThreads([])); });
    listDatasetsPage(DS_PAGE, 0)
      .then((p) => { setDatasets(p); setDsHasMore(p.length === DS_PAGE); })
      .catch(() => setDatasets([]));
    listFilesets().then(setFilesets).catch(() => setFilesets([]));
  }, []);

  // Fetch the next browse page when the picker scrolls near the bottom (network pagination,
  // so a huge catalog is paged in instead of loaded all at once — see CE timeout fix).
  const loadMoreDatasets = useCallback(async () => {
    if (dsLoadingMore.current || !dsHasMore) return;
    dsLoadingMore.current = true;
    try {
      const cur = datasets || [];
      const next = await listDatasetsPage(DS_PAGE, cur.length);
      if (next.length) setDatasets([...cur, ...next]);
      setDsHasMore(next.length === DS_PAGE);
    } catch { /* keep what we already have */ }
    finally { dsLoadingMore.current = false; }
  }, [datasets, dsHasMore]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; });
  }, [current, loading]);

  // Once instance context (datasets + filesets + user) is loaded, generate starter
  // questions grounded in THIS instance. We only ever surface source-bound
  // suggestions (each tied to a real dataset/library) so a recommended question is
  // always answerable; the deterministic groundedFallback covers a generator miss.
  useEffect(() => {
    if (suggestionsDone.current || !datasets || !filesets) return;   // user is optional (only used for the greeting name)
    suggestionsDone.current = true;
    const fallback = groundedFallback(datasets, filesets);
    generateSuggestions(datasets, filesets, user?.firstName || 'there')
      .then((s) => {
        const bound = s.filter((x) => x.dataset || x.fileset);   // drop anything not tied to a real source
        setSuggestions(bound.length ? bound : fallback);
      })
      .catch(() => setSuggestions(fallback))
      .finally(() => setSuggestionsLoading(false));
  }, [datasets, filesets, user]);

  useEffect(() => {
    const close = () => setMenuOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);

  const firstName = user?.firstName || 'there';
  const monogram = (firstName[0] || 'U').toUpperCase();
  const avatarKey = user?.avatarKey;

  const upsertThread = useCallback((t: ChatThread) => {
    setThreads((prev) => [t, ...prev.filter((x) => x.id !== t.id)]);
  }, []);

  // Core: run a query against a thread snapshot that already ends with the user message.
  const runQuery = useCallback(async (base: ChatThread, question: string, scope: DatasetMeta[], fScope: FilesetMeta[]) => {
    setLoading(true);
    lastQuestion.current = question;
    lastScope.current = scope;
    lastFilesetScope.current = fScope;
    let botMsg: Message;
    let meta: { route: string; datasetUsed?: string; sql?: string; latencyMs: number };
    try {
      const result = await ask(question, scope, fScope);
      botMsg = { id: uid(), sender: Sender.Assistant, answer: result.answer, timestamp: nowISO() };
      meta = { route: result.route, datasetUsed: result.datasetUsed, sql: result.sql, latencyMs: result.latencyMs };
    } catch (e: any) {
      const message = e?.message || 'Couldn’t reach the data. Please try again.';
      botMsg = { id: uid(), sender: Sender.Assistant, answer: { kind: 'error', message }, timestamp: nowISO() };
      meta = { route: 'error', latencyMs: 0 };
    }

    const withBot: ChatThread = { ...base, messages: [...base.messages, botMsg], updatedAt: nowISO() };
    setCurrent(withBot);
    setLoading(false);

    // persist (non-fatal) + analytics log
    const userId = user?.id || '';
    const saved = await saveThread(withBot, userId);
    setCurrent(saved);
    upsertThread(saved);
    logQuestion({
      userId,
      userName: user?.displayName || 'Unknown',
      text: question,
      route: meta.route,
      datasetUsed: meta.datasetUsed,
      sql: meta.sql,
      latencyMs: meta.latencyMs,
      threadId: saved.id,
      timestamp: nowISO(),
    });
  }, [user, upsertThread]);

  const handleSubmit = useCallback((text: string) => {
    if (loading) return;
    if (isMobile()) setDrawerOpen(false);
    // Stamp the attached sources onto the message so they show as pills in the transcript.
    // Pills stay sticky in the composer (selected* is not cleared) for follow-up questions.
    const userMsg: Message = { id: uid(), sender: Sender.User, text, datasets: selectedDatasets, filesets: selectedFilesets, timestamp: nowISO() };
    const base: ChatThread = current
      ? { ...current, messages: [...current.messages, userMsg], updatedAt: nowISO() }
      : {
          title: text.length > 60 ? text.slice(0, 57) + '…' : text,
          createdAt: nowISO(),
          updatedAt: nowISO(),
          messages: [userMsg],
        };
    setCurrent(base);
    runQuery(base, text, selectedDatasets, selectedFilesets);
  }, [current, loading, runQuery, selectedDatasets, selectedFilesets]);

  // Composer's dataset picker searches by name -> name wildcard via the new search CE function.
  const searchDatasetsByName = useCallback((q: string) => searchDatasets({ nameContains: q, count: 50 }), []);

  const addDataset = useCallback((d: DatasetMeta) => {
    setSelectedDatasets((prev) => (prev.some((x) => x.id === d.id) ? prev : [...prev, d]));
  }, []);
  const removeDataset = useCallback((id: string) => {
    setSelectedDatasets((prev) => prev.filter((x) => x.id !== id));
  }, []);
  // Click a found dataset -> scope to it + analyze (runs the full SQL answer on that dataset).
  const analyzeWithDataset = useCallback((d: DatasetMeta, q: string) => {
    if (loading) return;
    setSelectedDatasets((prev) => (prev.some((x) => x.id === d.id) ? prev : [...prev, d]));
    const userMsg: Message = { id: uid(), sender: Sender.User, text: q, datasets: [d], timestamp: nowISO() };
    const base: ChatThread = current
      ? { ...current, messages: [...current.messages, userMsg], updatedAt: nowISO() }
      : { title: q.length > 60 ? q.slice(0, 57) + '…' : q, createdAt: nowISO(), updatedAt: nowISO(), messages: [userMsg] };
    setCurrent(base);
    runQuery(base, q, [d], []);
  }, [current, loading, runQuery]);

  const addFileset = useCallback((f: FilesetMeta) => {
    setSelectedFilesets((prev) => (prev.some((x) => x.id === f.id) ? prev : [...prev, f]));
  }, []);
  const removeFileset = useCallback((id: string) => {
    setSelectedFilesets((prev) => prev.filter((x) => x.id !== id));
  }, []);
  // Scope a document library + ask against it (RAG), bypassing the router.
  const analyzeWithFileset = useCallback((f: FilesetMeta, q: string) => {
    if (loading) return;
    setSelectedFilesets((prev) => (prev.some((x) => x.id === f.id) ? prev : [...prev, f]));
    const userMsg: Message = { id: uid(), sender: Sender.User, text: q, filesets: [f], timestamp: nowISO() };
    const base: ChatThread = current
      ? { ...current, messages: [...current.messages, userMsg], updatedAt: nowISO() }
      : { title: q.length > 60 ? q.slice(0, 57) + '…' : q, createdAt: nowISO(), updatedAt: nowISO(), messages: [userMsg] };
    setCurrent(base);
    runQuery(base, q, [], [f]);
  }, [current, loading, runQuery]);

  // Starter-question click: route grounded suggestions straight to their source
  // (no fragile re-search); plain-text ones fall through to the AI router.
  const handleSuggestion = useCallback((s: Suggestion) => {
    if (s.dataset) analyzeWithDataset(s.dataset, s.text);
    else if (s.fileset) analyzeWithFileset(s.fileset, s.text);
    else handleSubmit(s.text);
  }, [analyzeWithDataset, analyzeWithFileset, handleSubmit]);

  const handleRetry = useCallback(() => {
    if (!current) return;
    // drop a trailing error answer, keep the user message that precedes it
    const msgs = [...current.messages];
    if (msgs.length && msgs[msgs.length - 1].sender === Sender.Assistant) msgs.pop();
    const base: ChatThread = { ...current, messages: msgs };
    setCurrent(base);
    runQuery(base, lastQuestion.current, lastScope.current, lastFilesetScope.current);
  }, [current, runQuery]);

  const handleNewChat = useCallback(() => {
    setCurrent(null);
    setSelectedDatasets([]);
    setSelectedFilesets([]);
    if (isMobile()) setDrawerOpen(false);
  }, []);

  const handleSelectThread = useCallback((t: ChatThread) => {
    setCurrent(t);
    if (isMobile()) setDrawerOpen(false);
  }, []);

  const toggleSidebar = useCallback(() => {
    if (isMobile()) setDrawerOpen(false);
    else setCollapsed((v) => !v);
  }, []);

  const messages = current?.messages ?? [];
  const showWelcome = current === null;

  return (
    <div className="app">
      <GemDefs />

      <Sidebar
        collapsed={collapsed}
        drawerOpen={drawerOpen}
        threads={threads}
        activeThreadId={current?.id}
        onToggleCollapse={toggleSidebar}
        onNewChat={handleNewChat}
        onSelectThread={handleSelectThread}
      />

      <div className={'scrim' + (drawerOpen ? ' show' : '')} onClick={() => setDrawerOpen(false)} />

      <main className="main">
        <div className="main-top">
          <div className="main-top-left">
            <button className="menu-mobile" aria-label="Open menu" data-tip="Open navigation menu" data-tip-pos="down" onClick={() => setDrawerOpen(true)}><Menu /></button>
          </div>
          <div className="user-corner" data-tip="Account menu" data-tip-pos="down">
            <button
              className="avatar"
              aria-label="Account"
              onClick={(e) => { e.stopPropagation(); setMenuOpen((v) => !v); }}
            >
              {avatarKey && (
                <img
                  className="avatar-img"
                  src={avatarKey}
                  alt={firstName}
                  onError={(e) => {
                    const img = e.currentTarget;
                    img.style.display = 'none';
                    const sib = img.nextElementSibling as HTMLElement | null;
                    if (sib) sib.style.display = '';
                  }}
                />
              )}
              <span className="avatar-mono" style={avatarKey ? { display: 'none' } : undefined}>{monogram}</span>
            </button>
            {menuOpen && (
              <div className="user-menu" onClick={(e) => e.stopPropagation()}>
                <div className="um-head"><div className="um-name">{user?.displayName || firstName}</div><div className="um-sub">Signed in</div></div>
              </div>
            )}
          </div>
        </div>

        <div className="scroll-area" ref={scrollRef}>
          {showWelcome ? (
            <section className="welcome">
              <div className="welcome-inner">
                <div className="greeting-line">
                  <span className="spark"><Gem /></span>
                  <span>Hello, {firstName}</span>
                </div>
                <h1 className="headline">Let's get some work done!</h1>
                <div className="welcome-input-wrap">
                  <div className="composer-dock">
                    <Composer onSubmit={handleSubmit} disabled={loading} datasets={datasets} filesets={filesets} selectedDatasets={selectedDatasets} selectedFilesets={selectedFilesets} onAddDataset={addDataset} onRemoveDataset={removeDataset} onAddFileset={addFileset} onRemoveFileset={removeFileset} onSearchDatasets={searchDatasetsByName} onLoadMoreDatasets={loadMoreDatasets} datasetsHasMore={dsHasMore} autoFocus />
                  </div>
                </div>
                {suggestionsLoading ? (
                  <div className="suggestions-loading"><span className="spinner" aria-hidden="true" />Loading recommendations…</div>
                ) : suggestions.length > 0 ? (
                  <div className="suggestions">
                    {suggestions.map((s) => (
                      <button className="suggestion" key={s.text} onClick={() => handleSuggestion(s)}><Gem /><span>{s.text}</span></button>
                    ))}
                  </div>
                ) : null}
              </div>
            </section>
          ) : (
            <section className="thread-view">
              {messages.map((m) => (
                <div className={'msg-row' + (m.sender === Sender.User ? ' user-msg' : ' assistant-row')} key={m.id}>
                  {m.sender === Sender.User ? (
                    <>
                      {((m.datasets && m.datasets.length > 0) || (m.filesets && m.filesets.length > 0)) && (
                        <div className="msg-pills">
                          {m.datasets?.map((d) => (
                            <button type="button" className="msg-pill linkable" key={'d' + d.id} data-tip="Open this dataset in Domo" data-tip-pos="down" onClick={() => openDataset(d.id)}><Database /><span className="msg-pill-name">{d.name}</span></button>
                          ))}
                          {m.filesets?.map((f) => (
                            <span className="msg-pill" key={'f' + f.id} title={f.name}><FileText /><span className="msg-pill-name">{f.name}</span></span>
                          ))}
                        </div>
                      )}
                      <div className="user-bubble">{m.text}</div>
                    </>
                  ) : (
                    <>
                      <div className="assistant-avatar"><Gem /></div>
                      <div className="assistant-body">
                        {m.answer && <AnswerCard answer={m.answer} onRetry={m.answer.kind === 'error' ? handleRetry : undefined} onAnalyze={analyzeWithDataset} onAnalyzeFileset={analyzeWithFileset} />}
                      </div>
                    </>
                  )}
                </div>
              ))}
              {loading && (
                <div className="msg-row assistant-row">
                  <div className="assistant-avatar"><Gem /></div>
                  <div className="assistant-body"><ThinkingIndicator /></div>
                </div>
              )}
            </section>
          )}
        </div>

        {!showWelcome && (
          <div className="composer-dock">
            <Composer onSubmit={handleSubmit} disabled={loading} datasets={datasets} filesets={filesets} selectedDatasets={selectedDatasets} selectedFilesets={selectedFilesets} onAddDataset={addDataset} onRemoveDataset={removeDataset} onAddFileset={addFileset} onRemoveFileset={removeFileset} onSearchDatasets={searchDatasetsByName} onLoadMoreDatasets={loadMoreDatasets} datasetsHasMore={dsHasMore} />
          </div>
        )}
      </main>
    </div>
  );
};

export default App;
