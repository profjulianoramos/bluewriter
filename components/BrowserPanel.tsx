import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  RotateCw,
  Home,
  Search,
  Loader2,
  PlusCircle,
  ImagePlus,
  Quote,
  Check,
  AlertCircle,
  Link2,
} from 'lucide-react';
import {
  fetchBrowserPage,
  searchWikipediaPt,
  BrowserPageData,
  BrowserSearchResult,
} from '../services/browserService';

interface BrowserPanelProps {
  onInsertText: (text: string) => void;
  hasActiveDocument: boolean;
}

type HistoryEntry =
  | { kind: 'article'; url: string }
  | { kind: 'search'; query: string }
  | { kind: 'home' };

const SUGGESTED_ARTICLES = [
  { label: 'Linux', url: 'https://pt.wikipedia.org/wiki/Linux' },
  { label: 'Markdown', url: 'https://pt.wikipedia.org/wiki/Markdown' },
  { label: 'Inteligência artificial', url: 'https://pt.wikipedia.org/wiki/Intelig%C3%AAncia_artificial' },
  { label: 'História do Brasil', url: 'https://pt.wikipedia.org/wiki/Hist%C3%B3ria_do_Brasil' },
];

function isSafeHttpUrl(url?: string): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isWikipediaUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      /(^|\.)wikipedia\.org$/i.test(parsed.hostname)
    ) {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

const WikipediaEmblem: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg
    viewBox="0 0 36 36"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <text
      x="18"
      y="26.5"
      textAnchor="middle"
      fill="currentColor"
      fontFamily="Georgia, 'Times New Roman', serif"
      fontWeight="700"
      fontSize="26"
    >
      W
    </text>
  </svg>
);

const BrowserPanel: React.FC<BrowserPanelProps> = ({ onInsertText, hasActiveDocument }) => {
  const [searchBarInput, setSearchBarInput] = useState('');
  const [homeSearchInput, setHomeSearchInput] = useState('');
  const [page, setPage] = useState<BrowserPageData | null>(null);
  const [searchResults, setSearchResults] = useState<BrowserSearchResult[] | null>(null);
  const [searchQueryLabel, setSearchQueryLabel] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [history, setHistory] = useState<HistoryEntry[]>([{ kind: 'home' }]);
  const [historyIndex, setHistoryIndex] = useState(0);

  const [selectedText, setSelectedText] = useState('');
  const [insertedToast, setInsertedToast] = useState<string | null>(null);

  const readerRef = useRef<HTMLDivElement>(null);

  const showToast = useCallback((message: string) => {
    setInsertedToast(message);
    setTimeout(() => setInsertedToast(null), 1700);
  }, []);

  const updateSelection = useCallback(() => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !readerRef.current) {
      setSelectedText('');
      return;
    }
    const anchorInReader = sel.anchorNode && readerRef.current.contains(sel.anchorNode);
    const focusInReader = sel.focusNode && readerRef.current.contains(sel.focusNode);
    if (anchorInReader || focusInReader) {
      setSelectedText(sel.toString().trim());
    } else {
      setSelectedText('');
    }
  }, []);

  useEffect(() => {
    document.addEventListener('selectionchange', updateSelection);
    return () => document.removeEventListener('selectionchange', updateSelection);
  }, [updateSelection]);

  const loadEntry = useCallback(
    async (entry: HistoryEntry, pushToHistory: boolean) => {
      setError(null);
      setSelectedText('');

      if (entry.kind === 'home') {
        setPage(null);
        setSearchResults(null);
        setSearchBarInput('');
        if (pushToHistory) {
          setHistory((prev) => [...prev.slice(0, historyIndex + 1), entry]);
          setHistoryIndex((prev) => prev + 1);
        }
        return;
      }

      setIsLoading(true);
      try {
        if (entry.kind === 'article') {
          const data = await fetchBrowserPage(entry.url);
          setPage(data);
          setSearchResults(null);
          setSearchBarInput(data.title.replace(/\s*[–-]\s*Wikipédia.*$/i, '').trim() || data.title);
          if (pushToHistory) {
            setHistory((prev) => [
              ...prev.slice(0, historyIndex + 1),
              { kind: 'article', url: data.url },
            ]);
            setHistoryIndex((prev) => prev + 1);
          }
        } else {
          setSearchBarInput(entry.query);
          setHomeSearchInput(entry.query);
          const results = await searchWikipediaPt(entry.query);
          setPage(null);
          setSearchResults(results);
          setSearchQueryLabel(entry.query);
          if (pushToHistory) {
            setHistory((prev) => [...prev.slice(0, historyIndex + 1), entry]);
            setHistoryIndex((prev) => prev + 1);
          }
        }
        if (readerRef.current) {
          readerRef.current.scrollTop = 0;
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao consultar a Wikipédia.');
      } finally {
        setIsLoading(false);
      }
    },
    [historyIndex]
  );

  const handleTopSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = searchBarInput.trim();
    if (!raw) return;

    const wikiUrl = isWikipediaUrl(raw);
    if (wikiUrl) {
      loadEntry({ kind: 'article', url: wikiUrl }, true);
    } else {
      loadEntry({ kind: 'search', query: raw }, true);
    }
  };

  const handleHomeSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = homeSearchInput.trim();
    if (!raw) return;

    const wikiUrl = isWikipediaUrl(raw);
    if (wikiUrl) {
      loadEntry({ kind: 'article', url: wikiUrl }, true);
    } else {
      loadEntry({ kind: 'search', query: raw }, true);
    }
  };

  const handleBack = () => {
    if (historyIndex <= 0) return;
    const nextIdx = historyIndex - 1;
    setHistoryIndex(nextIdx);
    loadEntry(history[nextIdx], false);
  };

  const handleForward = () => {
    if (historyIndex >= history.length - 1) return;
    const nextIdx = historyIndex + 1;
    setHistoryIndex(nextIdx);
    loadEntry(history[nextIdx], false);
  };

  const handleReload = () => {
    if (historyIndex >= 0 && history[historyIndex] && history[historyIndex].kind !== 'home') {
      loadEntry(history[historyIndex], false);
    }
  };

  const handleGoHome = () => {
    loadEntry({ kind: 'home' }, true);
  };

  const triggerInsert = (text: string, asQuote = false) => {
    const clean = text.trim();
    if (!clean || !hasActiveDocument) return;

    let payload = clean;
    if (asQuote) {
      const quotedLines = clean
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
      payload = page
        ? `\n${quotedLines}\n\n— [${page.title}](${page.url})\n`
        : `\n${quotedLines}\n`;
    }

    onInsertText(payload);
    window.getSelection()?.removeAllRanges();
    setSelectedText('');
    showToast('Texto inserido no documento!');
  };

  const triggerInsertImage = (src: string, alt: string) => {
    if (!hasActiveDocument || !isSafeHttpUrl(src)) return;
    const cleanAlt = (alt || 'Imagem da Wikipédia').replace(/[\[\]]/g, '').trim() || 'Imagem';
    onInsertText(`\n![${cleanAlt}](${src})\n`);
    showToast('Imagem inserida no documento!');
  };

  const wikiLinks = page
    ? page.links.filter((link) => {
        try {
          const parsed = new URL(link.href);
          return (
            /(^|\.)wikipedia\.org$/i.test(parsed.hostname) &&
            parsed.pathname.startsWith('/wiki/') &&
            !parsed.pathname.includes(':')
          );
        } catch {
          return false;
        }
      })
    : [];

  const isHome = !isLoading && !error && !page && !searchResults;

  return (
    <div className="flex flex-col h-full bg-white">
      {/* Barra superior da Wikipédia */}
      <div className="p-2 border-b border-gray-200 bg-gray-50 flex flex-col gap-1.5 shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleBack}
            disabled={historyIndex <= 0 || isLoading}
            className="p-1.5 rounded hover:bg-gray-200 text-gray-600 disabled:opacity-30 transition-colors"
            title="Voltar"
          >
            <ArrowLeft size={13} />
          </button>
          <button
            type="button"
            onClick={handleForward}
            disabled={historyIndex >= history.length - 1 || isLoading}
            className="p-1.5 rounded hover:bg-gray-200 text-gray-600 disabled:opacity-30 transition-colors"
            title="Avançar"
          >
            <ArrowRight size={13} />
          </button>
          <button
            type="button"
            onClick={handleReload}
            disabled={historyIndex < 0 || history[historyIndex]?.kind === 'home' || isLoading}
            className="p-1.5 rounded hover:bg-gray-200 text-gray-600 disabled:opacity-30 transition-colors"
            title="Recarregar"
          >
            <RotateCw size={13} className={isLoading ? 'animate-spin' : ''} />
          </button>
          <button
            type="button"
            onClick={handleGoHome}
            className="p-1.5 rounded hover:bg-gray-200 text-gray-600 transition-colors"
            title="Início da Wikipédia"
          >
            <Home size={13} />
          </button>

          <form
            onSubmit={handleTopSearchSubmit}
            className="flex-1 flex items-center bg-white border border-gray-200 rounded-md px-2 py-1 focus-within:border-[var(--theme-accent)] transition-colors min-w-0"
          >
            <input
              type="text"
              value={searchBarInput}
              onChange={(e) => setSearchBarInput(e.target.value)}
              placeholder="Pesquisar na Wikipédia (PT-BR)..."
              className="flex-1 text-[11px] bg-transparent outline-none text-gray-800 min-w-0"
            />
            <button
              type="submit"
              disabled={isLoading || !searchBarInput.trim()}
              className="text-gray-400 hover:text-[var(--theme-accent)] pl-1 disabled:opacity-40"
              title="Pesquisar na Wikipédia"
            >
              <Search size={13} />
            </button>
          </form>
        </div>

        {/* Barra de ação para texto selecionado */}
        {selectedText ? (
          <div className="flex items-center justify-between gap-2 bg-blue-50 border border-blue-200 rounded-md px-2.5 py-1.5 animate-in fade-in duration-150">
            <span className="text-[10px] text-blue-800 truncate flex-1" title={selectedText}>
              “{selectedText}”
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => triggerInsert(selectedText, false)}
                disabled={!hasActiveDocument}
                className="flex items-center gap-1 px-2 py-1 rounded bg-[var(--theme-accent)] text-white text-[10px] font-semibold hover:opacity-90 disabled:opacity-40 shadow-sm"
                title="Inserir texto selecionado no documento"
              >
                <PlusCircle size={12} />
                Inserir
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => triggerInsert(selectedText, true)}
                disabled={!hasActiveDocument}
                className="flex items-center gap-1 px-2 py-1 rounded bg-white border border-blue-200 text-blue-700 text-[10px] font-semibold hover:bg-blue-100 disabled:opacity-40"
                title="Inserir como citação com link da Wikipédia"
              >
                <Quote size={11} />
                Citar
              </button>
            </div>
          </div>
        ) : insertedToast ? (
          <div className="flex items-center gap-1.5 bg-green-50 border border-green-200 text-green-700 rounded-md px-2.5 py-1 text-[10px] font-semibold">
            <Check size={12} />
            {insertedToast}
          </div>
        ) : page ? (
          <div className="text-[10px] text-gray-500 px-1">
            Selecione qualquer trecho ou clique no + em parágrafos e imagens para inserir no texto.
          </div>
        ) : null}
      </div>

      {/* Área de conteúdo da Wikipédia */}
      <div
        ref={readerRef}
        onMouseUp={updateSelection}
        onKeyUp={updateSelection}
        className="flex-1 overflow-auto p-3 text-gray-800 select-text"
      >
        {isLoading && (
          <div className="flex flex-col items-center justify-center h-40 gap-2 text-gray-400">
            <Loader2 size={24} className="animate-spin text-[var(--theme-accent)]" />
            <span className="text-xs">Consultando a Wikipédia (PT-BR)...</span>
          </div>
        )}

        {!isLoading && error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-xs flex items-start gap-2">
            <AlertCircle size={16} className="shrink-0 mt-0.5" />
            <div className="flex flex-col gap-1">
              <span className="font-semibold">Não foi possível carregar</span>
              <span className="text-[11px]">{error}</span>
            </div>
          </div>
        )}

        {/* Página Inicial: Pesquisa direta na Wikipédia PT-BR */}
        {isHome && (
          <div className="flex flex-col gap-5 py-6 px-1">
            <div className="flex flex-col items-center text-center gap-2">
              <div className="w-12 h-12 rounded-2xl bg-gray-100 border border-gray-200 text-gray-800 flex items-center justify-center shadow-xs">
                <WikipediaEmblem className="w-7 h-7" />
              </div>
              <div>
                <h4 className="text-sm font-bold text-gray-900">Wikipédia</h4>
                <span className="text-[10px] font-medium text-gray-400 uppercase tracking-wider">
                  Português • Brasil
                </span>
              </div>
              <p className="text-[11px] text-gray-500 max-w-xs leading-relaxed">
                Pesquise artigos na Wikipédia em português e insira trechos, citações ou imagens
                diretamente no seu documento.
              </p>
            </div>

            <form
              onSubmit={handleHomeSearchSubmit}
              className="w-full max-w-md mx-auto flex items-center gap-1.5 bg-white border border-gray-300 rounded-lg px-2.5 py-2 shadow-sm focus-within:border-[var(--theme-accent)]"
            >
              <Search size={14} className="text-gray-400 shrink-0" />
              <input
                type="text"
                autoFocus
                value={homeSearchInput}
                onChange={(e) => setHomeSearchInput(e.target.value)}
                placeholder="Pesquisar artigo na Wikipédia..."
                className="flex-1 text-xs bg-transparent outline-none text-gray-800 min-w-0"
              />
              <button
                type="submit"
                disabled={!homeSearchInput.trim()}
                className="px-2.5 py-1 rounded-md bg-[var(--theme-accent)] text-white text-[11px] font-semibold hover:opacity-90 disabled:opacity-40 shrink-0"
              >
                Buscar
              </button>
            </form>

            <div className="flex flex-col gap-1.5 pt-2 border-t border-gray-100">
              <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 px-1">
                Artigos Sugeridos
              </span>
              {SUGGESTED_ARTICLES.map((article) => (
                <button
                  key={article.url}
                  type="button"
                  onClick={() => loadEntry({ kind: 'article', url: article.url }, true)}
                  className="flex items-center justify-between px-3 py-2 rounded-lg border border-gray-200 bg-gray-50/70 hover:bg-blue-50/60 hover:border-blue-200 text-left transition-all"
                >
                  <div className="flex flex-col min-w-0">
                    <span className="text-xs font-semibold text-gray-700 truncate">
                      {article.label}
                    </span>
                    <span className="text-[10px] text-gray-400 truncate">pt.wikipedia.org</span>
                  </div>
                  <ArrowRight size={13} className="text-gray-400 shrink-0 ml-2" />
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Resultados da Pesquisa na Wikipédia */}
        {!isLoading && !error && searchResults && (
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between pb-1.5 border-b border-gray-100">
              <span className="text-[11px] text-gray-500">
                Wikipédia (PT-BR): <strong className="text-gray-800">“{searchQueryLabel}”</strong>
              </span>
              <span className="text-[10px] text-gray-400">{searchResults.length} artigos</span>
            </div>

            {searchResults.length === 0 ? (
              <p className="text-xs text-gray-400 py-8 text-center">
                Nenhum artigo encontrado na Wikipédia para “{searchQueryLabel}”.
              </p>
            ) : (
              searchResults.map((item) => (
                <button
                  key={item.url}
                  type="button"
                  onClick={() => loadEntry({ kind: 'article', url: item.url }, true)}
                  className="p-2.5 rounded-lg border border-gray-200 hover:border-[var(--theme-accent)] hover:bg-blue-50/30 text-left transition-all flex flex-col gap-1"
                >
                  <span className="text-xs font-bold text-[var(--theme-accent)] leading-snug">
                    {item.title}
                  </span>
                  {item.snippet && (
                    <span className="text-[11px] text-gray-600 leading-snug line-clamp-3">
                      {item.snippet}
                    </span>
                  )}
                </button>
              ))
            )}
          </div>
        )}

        {/* Artigo da Wikipédia (Texto + Imagens) */}
        {!isLoading && !error && page && (
          <article className="flex flex-col gap-2.5 pb-6">
            <div className="pb-2 border-b border-gray-100">
              <h2 className="text-sm font-bold text-gray-900 leading-snug">{page.title}</h2>
              <span className="text-[10px] text-gray-400 break-all">{page.url}</span>
            </div>

            {page.blocks.map((block, idx) => {
              if (block.type === 'img') {
                if (!isSafeHttpUrl(block.src)) return null;
                return (
                  <figure
                    key={idx}
                    data-img-block="true"
                    className="group relative my-1 flex flex-col items-start gap-1"
                  >
                    <div className="relative max-w-full">
                      <img
                        src={block.src}
                        alt={block.text || 'Imagem da Wikipédia'}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="max-w-full max-h-72 object-contain rounded-lg border border-gray-200 bg-gray-50"
                        onError={(e) => {
                          const container = e.currentTarget.closest(
                            '[data-img-block]'
                          ) as HTMLElement | null;
                          if (container) container.style.display = 'none';
                        }}
                      />
                      {hasActiveDocument && (
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => triggerInsertImage(block.src!, block.text)}
                          className="opacity-0 group-hover:opacity-100 absolute top-2 right-2 flex items-center gap-1 px-2 py-1 rounded-md bg-white/95 border border-gray-200 shadow-sm text-[10px] font-semibold text-gray-700 hover:text-[var(--theme-accent)] hover:border-[var(--theme-accent)] transition-all"
                          title="Inserir imagem no documento Markdown"
                        >
                          <ImagePlus size={12} />
                          Inserir
                        </button>
                      )}
                    </div>
                    {block.text && block.text !== 'Imagem' && (
                      <figcaption className="text-[10px] text-gray-500 leading-snug">
                        {block.text}
                      </figcaption>
                    )}
                  </figure>
                );
              }

              const blockClass =
                block.type === 'h1'
                  ? 'text-sm font-bold text-gray-900 mt-2'
                  : block.type === 'h2'
                  ? 'text-[13px] font-bold text-gray-800 mt-2'
                  : block.type === 'h3'
                  ? 'text-xs font-semibold text-gray-800 mt-1.5'
                  : block.type === 'blockquote'
                  ? 'text-xs italic text-gray-600 border-l-2 border-[var(--theme-accent)] pl-2.5 py-0.5 bg-gray-50 rounded-r'
                  : block.type === 'pre'
                  ? 'text-[11px] font-mono bg-gray-900 text-gray-100 p-2 rounded overflow-x-auto whitespace-pre-wrap'
                  : block.type === 'li'
                  ? 'text-xs text-gray-700 leading-relaxed pl-3 relative before:content-["•"] before:absolute before:left-0 before:text-gray-400'
                  : 'text-xs text-gray-700 leading-relaxed';

              return (
                <div key={idx} className="group relative pr-6">
                  <div className={blockClass}>{block.text}</div>
                  {hasActiveDocument && (
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => triggerInsert(block.text, false)}
                      className="opacity-0 group-hover:opacity-100 absolute top-0 right-0 p-1 rounded hover:bg-blue-50 text-gray-400 hover:text-[var(--theme-accent)] transition-all"
                      title="Inserir este parágrafo no documento"
                    >
                      <PlusCircle size={13} />
                    </button>
                  )}
                </div>
              );
            })}

            {wikiLinks.length > 0 && (
              <div className="mt-4 pt-3 border-t border-gray-200 flex flex-col gap-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 flex items-center gap-1">
                  <Link2 size={11} />
                  Artigos relacionados na Wikipédia
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {wikiLinks.map((link) => (
                    <button
                      key={link.href}
                      type="button"
                      onClick={() => loadEntry({ kind: 'article', url: link.href }, true)}
                      className="text-[10px] px-2 py-1 rounded bg-gray-100 hover:bg-blue-50 hover:text-[var(--theme-accent)] text-gray-600 truncate max-w-full transition-colors text-left"
                      title={link.href}
                    >
                      {link.text}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </article>
        )}
      </div>
    </div>
  );
};

export default BrowserPanel;
