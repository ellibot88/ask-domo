import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import domo from 'ryuu.js';
import { Answer, DatasetMeta, FilesetMeta } from '../types';
import { Gem, Database, FileText, ChevronDown, AlertTriangle, ExternalLink, Download } from './icons';

// Open a dataset/file in Domo (new tab). domo.navigate is the sanctioned in-app navigation.
const openDataset = (id?: string) => { if (id) (domo as any).navigate(`/datasources/${id}/details/overview`, true); };
// Hit the /download endpoint (not the bare metadata path, which renders raw JSON)
// so the browser downloads the actual file.
const openFile = (filesetId?: string, fileId?: string) => { if (filesetId && fileId) (domo as any).navigate(`/api/files/v1/filesets/${filesetId}/files/${fileId}/download`, true); };

type Panel = 'answer' | 'data' | 'source';

const numeric = (v: string | number): boolean => {
  const s = String(v).trim();
  return /^[-+]?\$?[\d,]+(\.\d+)?%?$/.test(s) || /^[-+]?\d/.test(s) && /[%$,.\d]$/.test(s);
};

const Prose: React.FC<{ text: string }> = ({ text }) => (
  <div className="answer-prose"><ReactMarkdown>{text}</ReactMarkdown></div>
);

const AnswerCard: React.FC<{
  answer: Answer;
  onRetry?: () => void;
  onAnalyze?: (d: DatasetMeta, question: string) => void;
  onAnalyzeFileset?: (f: FilesetMeta, question: string) => void;
}> = ({ answer, onRetry, onAnalyze, onAnalyzeFileset }) => {
  const [panel, setPanel] = useState<Panel>('answer');

  if (answer.kind === 'error') {
    return (
      <div className="error-card">
        <span className="err-icon"><AlertTriangle /></span>
        <div className="err-body">
          <div className="err-title">Query failed</div>
          <div className="err-sub">{answer.message}</div>
          {onRetry && (
            <button className="retry-btn" type="button" onClick={onRetry} data-tip="Re-run this query">
              <ChevronDown /> Retry
            </button>
          )}
        </div>
      </div>
    );
  }

  if (answer.kind === 'chat') {
    return (
      <div className="answer-card">
        <div className="card-body"><Prose text={answer.prose} /></div>
      </div>
    );
  }

  if (answer.kind === 'datasets') {
    return (
      <div className="answer-card">
        <div className="card-body">
          <Prose text={answer.prose} />
          {answer.datasets.length > 0 && (
            <div className="found-datasets">
              {answer.datasets.map((d) => (
                <button type="button" className="found-ds" key={d.id} data-tip="Analyze this dataset"
                  onClick={() => onAnalyze && onAnalyze(d, answer.question)}>
                  <Database />
                  <span className="found-ds-name">{d.name}</span>
                  {typeof d.rowCount === 'number' && <span className="found-ds-rows">{d.rowCount.toLocaleString()} rows</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  const elapsed = (answer.elapsedMs / 1000).toFixed(2);

  const tabBtn = (id: Panel, label: string, icon: React.ReactNode, tip: string, count?: number) => (
    <button
      className={'tab' + (panel === id ? ' selected' : '')}
      role="tab"
      aria-selected={panel === id}
      data-tip={tip}
      onClick={() => setPanel(id)}
    >
      {icon}{label}{typeof count === 'number' && <span className="tab-count">{count}</span>}
    </button>
  );

  return (
    <div className="answer-card">
      <div className="card-head">
        <div className="tabs" role="tablist">
          {tabBtn('answer', 'Answer', <Gem />, 'Show the written answer')}
          {answer.kind === 'data' && tabBtn('data', 'Data', <Database />, 'Show the result table', answer.rowCount)}
          {answer.kind === 'data'
            ? tabBtn('source', 'Source', <ChevronDown />, 'Show the dataset and SQL used')
            : tabBtn('source', 'Source', <FileText />, 'Show the source documents', answer.sources.length)}
        </div>
        <div className="card-meta"><span className="badge-ai"><Gem /></span>{elapsed}s</div>
      </div>

      <div className="card-body">
        {panel === 'answer' && (
          <div className="panel">
            <Prose text={answer.prose} />

            {answer.kind === 'data' && (
              <div className="answer-citation">
                <span className="cite-label"><Database /> Source</span>
                <button type="button" className="citation-chip linkable" data-tip="Open this dataset in Domo"
                  onClick={() => openDataset(answer.datasetId)}>
                  <span>{answer.dataset}</span><span className="chip-ext"><ExternalLink /></span>
                </button>
                {answer.autoSelected && answer.question && answer.alternates && answer.alternates.length > 0 && (
                  <div className="alt-row">
                    <span className="alt-label">Not right?</span>
                    {answer.alternates.map((d) => (
                      <button type="button" className="alt-chip" key={d.id} data-tip="Answer using this dataset instead"
                        onClick={() => onAnalyze && onAnalyze(d, answer.question!)}>
                        <Database /><span>{d.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {answer.kind === 'doc' && (
              <div className="answer-citation">
                <span className="cite-label"><FileText /> Source</span>
                <span className="citation-chip"><span>{answer.fileset}</span></span>
                {answer.autoSelected && answer.question && answer.alternates && answer.alternates.length > 0 && (
                  <div className="alt-row">
                    <span className="alt-label">Not right?</span>
                    {answer.alternates.map((f) => (
                      <button type="button" className="alt-chip" key={f.id} data-tip="Answer using this library instead"
                        onClick={() => onAnalyzeFileset && onAnalyzeFileset(f, answer.question!)}>
                        <FileText /><span>{f.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {panel === 'data' && answer.kind === 'data' && (
          <div className="panel">
            <div className="table-scroll">
              <table className="result">
                <thead>
                  <tr>{answer.columns.map((c, i) => (
                    <th key={i} style={i === 0 ? undefined : { textAlign: 'right' }}>{c}</th>
                  ))}</tr>
                </thead>
                <tbody>
                  {answer.rows.map((r, ri) => (
                    <tr key={ri}>{r.map((cell, ci) => (
                      <td key={ci} className={ci !== 0 && numeric(cell) ? 'num' : undefined}>{String(cell)}</td>
                    ))}</tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="table-foot"><Database />{answer.rowCount} rows · returned in {elapsed}s</div>
          </div>
        )}

        {panel === 'source' && answer.kind === 'data' && (
          <div className="panel">
            <div className="src-label"><Database /> Dataset</div>
            <button type="button" className="dataset-chip linkable" onClick={() => openDataset(answer.datasetId)} data-tip="Open this dataset in Domo">
              <Database /><span>{answer.dataset}</span><span className="chip-ext"><ExternalLink /></span>
            </button>
            <div className="src-label"><ChevronDown /> Generated SQL</div>
            <pre className="sql-block">{answer.sql}</pre>
          </div>
        )}

        {panel === 'source' && answer.kind === 'doc' && (
          <div className="panel">
            <div className="src-label"><FileText /> Source documents</div>
            {answer.sources.map((s, i) => {
              const linkable = !!(answer.filesetId && s.fileId);
              return (
                <button
                  type="button"
                  className={'source-file' + (linkable ? ' linkable' : '')}
                  key={i}
                  disabled={!linkable}
                  data-tip={linkable ? 'Download this file' : 'File not downloadable'}
                  onClick={() => openFile(answer.filesetId, s.fileId)}
                >
                  <div className="sf-top">
                    <span className="sf-icon"><FileText /></span>
                    <span className="sf-name">{s.file}</span>
                    {s.page && <span className="sf-page">{s.page}</span>}
                    {linkable && <span className="sf-ext"><Download /></span>}
                  </div>
                  {s.snippet && <div className="sf-snippet">{s.snippet}</div>}
                </button>
              );
            })}
            <div className="fileset-foot"><Database /> Fileset: {answer.fileset}</div>
          </div>
        )}
      </div>
    </div>
  );
};

export default AnswerCard;
