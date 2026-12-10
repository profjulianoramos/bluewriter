import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Rss,
  Plus,
  RefreshCw,
  Trash2,
  Loader2,
  AlertCircle,
  ArrowLeft,
  PlusCircle,
  Quote,
  ImagePlus,
  Check,
  Clock,
  Newspaper,
  Sparkles,
} from 'lucide-react';
import {
  fetchRssFeed,
  RssFeedSubscription,
  RssFeedItemData,
} from '../services/rssService';
import { fetchBrowserPage, BrowserPageData } from '../services/browserService';

interface RssPanelProps {
  onInsertText: (text: string) => void;
  hasActiveDocument: boolean;
}

interface TimelineItem extends RssFeedItemData {
  feedId: string;
  feedTitle: string;
}

const STORAGE_KEY = 'BLUE_EYES_RSS_FEEDS';

const SUGGESTED_FEEDS = [
  { label: 'G1 Tecnologia', url: 'https://g1.globo.com/rss/g1/tecnologia/' },
  { label: 'Diolinux', url: 'https://diolinux.com.br/feed' },
  { label: 'Tecnoblog', url: 'https://tecnoblog.net/feed/' },
  { label: 'Agência Brasil', url: 'https://agenciabrasil.ebc.com.br/rss/ultimasnoticias/feed.xml' },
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

function formatDatePtBr(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins >= 0 && diffMins < 60) {
    return diffMins <= 1 ? 'agora' : `há ${diffMins} min`;
  }
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours >= 0 && diffHours < 24) {
    return `há ${diffHours}h`;
  }
  return date.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const RssPanel: React.FC<RssPanelProps> = ({ onInsertText, hasActiveDocument }) => {
  const [subscriptions, setSubscriptions] = useState<RssFeedSubscription[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const [feedUrlInput, setFeedUrlInput] = useState('');
  const [selectedFeedId, setSelectedFeedId] = useState<string>('all');
  const [itemsByFeed, setItemsByFeed] = useState<Record<string, RssFeedItemData[]>>({});
  const [feedErrors, setFeedErrors] = useState<Record<string, string>>({});
  const [isAdding, setIsAdding] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(false);

  // Built-in article reader state
  const [readingItem, setReadingItem] = useState<TimelineItem | null>(null);
  const [articlePage, setArticlePage] = useState<BrowserPageData | null>(null);
  const [isLoadingArticle, setIsLoadingArticle] = useState(false);
  const [articleError, setArticleError] = useState<string | null>(null);

  // Selection & insertion state
  const [selectedText, setSelectedText] = useState('');
  const [insertedToast, setInsertedToast] = useState<string | null>(null);
  const readerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(subscriptions));
  }, [subscriptions]);

  const showToast = useCallback((msg: string) => {
    setInsertedToast(msg);
    setTimeout(() => setInsertedToast(null), 1700);
  }, []);

  const updateSelection = useCallback(() => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !readerRef.current) {
      setSelectedText('');
      return;
    }
    const anchorIn = sel.anchorNode && readerRef.current.contains(sel.anchorNode);
    const focusIn = sel.focusNode && readerRef.current.contains(sel.focusNode);
    if (anchorIn || focusIn) {
      setSelectedText(sel.toString().trim());
    } else {
      setSelectedText('');
    }
  }, []);

  useEffect(() => {
    document.addEventListener('selectionchange', updateSelection);
    return () => document.removeEventListener('selectionchange', updateSelection);
  }, [updateSelection]);

  const refreshFeeds = useCallback(async (feedsToLoad: RssFeedSubscription[]) => {
    if (feedsToLoad.length === 0) return;
    setIsRefreshing(true);

    const nextItems: Record<string, RssFeedItemData[]> = {};
    const nextErrors: Record<string, string> = {};

    await Promise.all(
      feedsToLoad.map(async (sub) => {
        try {
          const data = await fetchRssFeed(sub.url);
          nextItems[sub.id] = data.items;
        } catch (err) {
          nextErrors[sub.id] =
            err instanceof Error ? err.message : 'Erro ao atualizar este feed.';
        }
      })
    );

    setItemsByFeed((prev) => ({ ...prev, ...nextItems }));
    setFeedErrors(nextErrors);
    setIsRefreshing(false);
  }, []);

  // Load feeds automatically on mount if user already has subscriptions
  const initialLoadedRef = useRef(false);
  useEffect(() => {
    if (initialLoadedRef.current) return;
    initialLoadedRef.current = true;
    if (subscriptions.length > 0) {
      refreshFeeds(subscriptions);
    }
  }, [subscriptions, refreshFeeds]);

  const handleAddFeed = async (rawUrl: string) => {
    const trimmed = rawUrl.trim();
    if (!trimmed) return;
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

    setIsAdding(true);
    setAddError(null);
    try {
      const data = await fetchRssFeed(normalized);
      const alreadyExists = subscriptions.some(
        (s) => s.url.toLowerCase() === data.url.toLowerCase()
      );
      if (alreadyExists) {
        setAddError('Este feed RSS já está na sua lista.');
        return;
      }

      const newSub: RssFeedSubscription = {
        id: crypto.randomUUID(),
        url: data.url,
        title: data.title || new URL(data.url).hostname,
        siteUrl: data.siteUrl,
        addedAt: Date.now(),
      };

      setSubscriptions((prev) => [newSub, ...prev]);
      setItemsByFeed((prev) => ({ ...prev, [newSub.id]: data.items }));
      setFeedUrlInput('');
      setShowSuggestions(false);
      setSelectedFeedId('all');
    } catch (err) {
      setAddError(
        err instanceof Error ? err.message : 'Não foi possível adicionar este feed RSS.'
      );
    } finally {
      setIsAdding(false);
    }
  };

  const handleRemoveFeed = (id: string) => {
    setSubscriptions((prev) => prev.filter((s) => s.id !== id));
    setItemsByFeed((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setFeedErrors((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    if (selectedFeedId === id) {
      setSelectedFeedId('all');
    }
  };

  const handleOpenArticle = async (item: TimelineItem) => {
    setReadingItem(item);
    setArticlePage(null);
    setArticleError(null);
    setSelectedText('');
    setIsLoadingArticle(true);

    try {
      const pageData = await fetchBrowserPage(item.link);
      setArticlePage(pageData);
    } catch (err) {
      setArticleError(
        err instanceof Error
          ? err.message
          : 'Exibindo o resumo do feed (o site restringiu a leitura completa).'
      );
    } finally {
      setIsLoadingArticle(false);
      if (readerRef.current) readerRef.current.scrollTop = 0;
    }
  };

  const handleCloseArticle = () => {
    setReadingItem(null);
    setArticlePage(null);
    setArticleError(null);
    setSelectedText('');
  };

  const triggerInsert = (text: string, asQuote = false, customSource?: { title: string; url: string }) => {
    const clean = text.trim();
    if (!clean || !hasActiveDocument) return;

    let payload = clean;
    if (asQuote) {
      const quotedLines = clean
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
      const srcTitle = customSource?.title || articlePage?.title || readingItem?.title;
      const srcUrl = customSource?.url || articlePage?.url || readingItem?.link;
      payload =
        srcTitle && srcUrl
          ? `\n${quotedLines}\n\n— [${srcTitle}](${srcUrl})\n`
          : `\n${quotedLines}\n`;
    }

    onInsertText(payload);
    window.getSelection()?.removeAllRanges();
    setSelectedText('');
    showToast('Texto inserido no documento!');
  };

  const triggerInsertImage = (src: string, alt: string) => {
    if (!hasActiveDocument || !isSafeHttpUrl(src)) return;
    const cleanAlt = (alt || 'Imagem da notícia').replace(/[\[\]]/g, '').trim() || 'Imagem';
    onInsertText(`\n![${cleanAlt}](${src})\n`);
    showToast('Imagem inserida no documento!');
  };

  // Build chronological timeline across selected or all feeds
  const timelineItems: TimelineItem[] = subscriptions
    .filter((sub) => selectedFeedId === 'all' || sub.id === selectedFeedId)
    .flatMap((sub) =>
      (itemsByFeed[sub.id] || []).map((item) => ({
        ...item,
        feedId: sub.id,
        feedTitle: sub.title,
      }))
    )
    .sort((a, b) => {
      const tA = a.pubDate ? Date.parse(a.pubDate) : 0;
      const tB = b.pubDate ? Date.parse(b.pubDate) : 0;
      return tB - tA;
    });

  return (
    <div className="flex flex-col h-full bg-white">
      {/* Barra superior: adicionar RSS + atualizar */}
      <div className="p-2 border-b border-gray-200 bg-gray-50 flex flex-col gap-1.5 shrink-0">
        {readingItem ? (
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleCloseArticle}
              className="flex items-center gap-1 px-2 py-1 rounded-md hover:bg-gray-200 text-xs font-medium text-gray-700 transition-colors"
            >
              <ArrowLeft size={13} />
              Voltar às notícias
            </button>
            <span className="text-[10px] font-semibold text-gray-500 truncate">
              {readingItem.feedTitle}
            </span>
          </div>
        ) : (
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleAddFeed(feedUrlInput);
              }}
              className="flex items-center gap-1"
            >
              <div className="flex-1 flex items-center bg-white border border-gray-200 rounded-md px-2 py-1 focus-within:border-[var(--theme-accent)] transition-colors min-w-0">
                <Rss size={12} className="text-orange-500 mr-1.5 shrink-0" />
                <input
                  type="text"
                  value={feedUrlInput}
                  onChange={(e) => {
                    setFeedUrlInput(e.target.value);
                    if (addError) setAddError(null);
                  }}
                  placeholder="Cole a URL do RSS ou do site..."
                  className="flex-1 text-[11px] bg-transparent outline-none text-gray-800 min-w-0"
                />
              </div>
              <button
                type="submit"
                disabled={isAdding || !feedUrlInput.trim()}
                className="flex items-center gap-1 px-2 py-1 rounded-md bg-[var(--theme-accent)] text-white text-[11px] font-semibold hover:opacity-90 disabled:opacity-40 shrink-0"
                title="Adicionar feed RSS"
              >
                {isAdding ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
                Add
              </button>
              <button
                type="button"
                onClick={() => refreshFeeds(subscriptions)}
                disabled={isRefreshing || subscriptions.length === 0}
                className="p-1.5 rounded-md border border-gray-200 bg-white hover:bg-gray-100 text-gray-600 disabled:opacity-35 shrink-0"
                title="Atualizar todos os feeds"
              >
                <RefreshCw size={12} className={isRefreshing ? 'animate-spin' : ''} />
              </button>
            </form>

            {addError && (
              <div className="flex items-center gap-1.5 text-[10px] text-red-600 bg-red-50 border border-red-200 rounded px-2 py-1">
                <AlertCircle size={12} className="shrink-0" />
                <span className="truncate">{addError}</span>
              </div>
            )}

            {/* Filtro de feeds inscritos */}
            {subscriptions.length > 0 && (
              <div className="flex items-center gap-1 overflow-x-auto pb-0.5 scrollbar-none">
                <button
                  type="button"
                  onClick={() => setSelectedFeedId('all')}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold whitespace-nowrap transition-colors ${
                    selectedFeedId === 'all'
                      ? 'bg-[var(--theme-accent)] text-white'
                      : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  Todas ({Object.values(itemsByFeed).reduce((acc, arr) => acc + arr.length, 0)})
                </button>
                {subscriptions.map((sub) => (
                  <div
                    key={sub.id}
                    className={`flex items-center rounded-md border text-[10px] transition-colors shrink-0 ${
                      selectedFeedId === sub.id
                        ? 'bg-blue-50 border-blue-300 text-[var(--theme-accent)] font-semibold'
                        : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-100'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedFeedId(sub.id)}
                      className="px-2 py-0.5 max-w-[130px] truncate"
                      title={sub.url}
                    >
                      {sub.title}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveFeed(sub.id)}
                      className="pr-1.5 pl-0.5 text-gray-400 hover:text-red-500"
                      title={`Remover ${sub.title}`}
                    >
                      <Trash2 size={10} />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => setShowSuggestions((v) => !v)}
                  className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-white border border-dashed border-gray-300 text-gray-500 hover:text-[var(--theme-accent)] hover:border-[var(--theme-accent)] whitespace-nowrap shrink-0 flex items-center gap-1"
                  title="Ver sugestões de feeds"
                >
                  <Sparkles size={10} />
                  Sugestões
                </button>
              </div>
            )}
          </>
        )}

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
                title="Inserir como citação com link da notícia"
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
        ) : null}
      </div>

      {/* Área principal */}
      <div
        ref={readerRef}
        onMouseUp={updateSelection}
        onKeyUp={updateSelection}
        className="flex-1 overflow-auto p-3 text-gray-800 select-text"
      >
        {/* Modo Leitura de Notícia */}
        {readingItem ? (
          <div className="flex flex-col gap-3 pb-6">
            <div className="pb-2 border-b border-gray-100">
              <div className="flex items-center gap-2 text-[10px] text-gray-400 mb-1">
                <span className="font-semibold text-orange-600">{readingItem.feedTitle}</span>
                {readingItem.pubDate && (
                  <>
                    <span>•</span>
                    <span>{formatDatePtBr(readingItem.pubDate)}</span>
                  </>
                )}
              </div>
              <h2 className="text-sm font-bold text-gray-900 leading-snug">{readingItem.title}</h2>
              <span className="text-[10px] text-gray-400 break-all">{readingItem.link}</span>
            </div>

            {isLoadingArticle ? (
              <div className="flex flex-col items-center justify-center h-36 gap-2 text-gray-400">
                <Loader2 size={22} className="animate-spin text-[var(--theme-accent)]" />
                <span className="text-xs">Carregando matéria completa...</span>
              </div>
            ) : articlePage && articlePage.blocks.length > 0 ? (
              <article className="flex flex-col gap-2.5">
                {articlePage.blocks.map((block, idx) => {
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
                            alt={block.text || 'Imagem da notícia'}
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
              </article>
            ) : (
              /* Fallback: mostra o resumo do RSS caso o site bloqueie scraping */
              <div className="flex flex-col gap-3">
                {readingItem.image && isSafeHttpUrl(readingItem.image) && (
                  <img
                    src={readingItem.image}
                    alt={readingItem.title}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="max-w-full max-h-64 object-contain rounded-lg border border-gray-200 bg-gray-50"
                  />
                )}
                {readingItem.summary && (
                  <p className="text-xs text-gray-700 leading-relaxed">{readingItem.summary}</p>
                )}
                {articleError && (
                  <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[11px]">
                    {articleError}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          /* Lista de Notícias & Gestão de Feeds */
          <div className="flex flex-col gap-3">
            {/* Sugestões de feeds (sempre visível quando vazio, ou ao clicar em Sugestões) */}
            {(subscriptions.length === 0 || showSuggestions) && (
              <div className="flex flex-col gap-2.5 p-3 rounded-xl bg-gray-50 border border-gray-200">
                {subscriptions.length === 0 && (
                  <div className="flex flex-col items-center text-center gap-1.5 pb-1">
                    <div className="w-10 h-10 rounded-xl bg-orange-50 text-orange-500 flex items-center justify-center">
                      <Rss size={20} />
                    </div>
                    <h4 className="text-xs font-bold text-gray-800">Leitor de Feeds RSS</h4>
                    <p className="text-[11px] text-gray-500 leading-relaxed">
                      Cole acima a URL de qualquer <strong>feed RSS/Atom</strong> (ou o endereço do
                      site) para acompanhar as notícias direto aqui.
                    </p>
                  </div>
                )}
                <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                  Feeds Sugeridos (clique para assinar)
                </span>
                <div className="flex flex-col gap-1.5">
                  {SUGGESTED_FEEDS.map((sf) => {
                    const subscribed = subscriptions.some(
                      (s) => s.url.toLowerCase() === sf.url.toLowerCase()
                    );
                    return (
                      <button
                        key={sf.url}
                        type="button"
                        disabled={isAdding || subscribed}
                        onClick={() => handleAddFeed(sf.url)}
                        className="flex items-center justify-between px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white hover:border-[var(--theme-accent)] hover:bg-blue-50/40 text-left transition-all disabled:opacity-50"
                      >
                        <div className="flex flex-col min-w-0">
                          <span className="text-xs font-semibold text-gray-700 truncate">
                            {sf.label}
                          </span>
                          <span className="text-[10px] text-gray-400 truncate">{sf.url}</span>
                        </div>
                        <span className="text-[10px] font-semibold text-[var(--theme-accent)] ml-2 shrink-0">
                          {subscribed ? 'Inscrito' : '+ Seguir'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Avisos de erro por feed */}
            {Object.entries(feedErrors).map(([feedId, errMsg]) => {
              if (selectedFeedId !== 'all' && selectedFeedId !== feedId) return null;
              const sub = subscriptions.find((s) => s.id === feedId);
              if (!sub) return null;
              return (
                <div
                  key={feedId}
                  className="p-2 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[11px] flex items-center gap-2"
                >
                  <AlertCircle size={13} className="shrink-0" />
                  <span className="truncate">
                    <strong>{sub.title}:</strong> {errMsg}
                  </span>
                </div>
              );
            })}

            {/* Loading inicial */}
            {isRefreshing && timelineItems.length === 0 && subscriptions.length > 0 && (
              <div className="flex flex-col items-center justify-center h-36 gap-2 text-gray-400">
                <Loader2 size={22} className="animate-spin text-orange-500" />
                <span className="text-xs">Buscando notícias dos seus feeds...</span>
              </div>
            )}

            {/* Lista cronológica de notícias */}
            {timelineItems.length > 0 ? (
              <div className="flex flex-col gap-2 pb-4">
                {timelineItems.map((item) => (
                  <div
                    key={`${item.feedId}-${item.id}`}
                    className="group rounded-lg border border-gray-200 hover:border-[var(--theme-accent)] hover:bg-blue-50/20 transition-all overflow-hidden bg-white"
                  >
                    <button
                      type="button"
                      onClick={() => handleOpenArticle(item)}
                      className="w-full p-2.5 text-left flex gap-2.5 items-start"
                    >
                      <div className="flex-1 min-w-0 flex flex-col gap-1">
                        <div className="flex items-center gap-1.5 text-[10px] text-gray-400">
                          <span className="font-semibold text-orange-600 truncate max-w-[140px]">
                            {item.feedTitle}
                          </span>
                          {item.pubDate && (
                            <>
                              <span>•</span>
                              <span className="flex items-center gap-0.5 shrink-0">
                                <Clock size={9} />
                                {formatDatePtBr(item.pubDate)}
                              </span>
                            </>
                          )}
                        </div>
                        <span className="text-xs font-bold text-gray-800 group-hover:text-[var(--theme-accent)] leading-snug line-clamp-2">
                          {item.title}
                        </span>
                        {item.summary && (
                          <span className="text-[11px] text-gray-500 leading-snug line-clamp-2">
                            {item.summary}
                          </span>
                        )}
                      </div>
                      {item.image && isSafeHttpUrl(item.image) && (
                        <img
                          src={item.image}
                          alt=""
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="w-16 h-16 rounded-md object-cover border border-gray-200 bg-gray-50 shrink-0"
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                          }}
                        />
                      )}
                    </button>
                    {hasActiveDocument && (
                      <div className="px-2.5 pb-2 flex items-center justify-end gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={() =>
                            triggerInsert(
                              item.summary ? `${item.title}\n\n${item.summary}` : item.title,
                              true,
                              { title: item.title, url: item.link }
                            )
                          }
                          className="flex items-center gap-1 px-2 py-0.5 rounded bg-gray-100 hover:bg-blue-100 text-[10px] font-medium text-gray-600 hover:text-[var(--theme-accent)]"
                          title="Citar esta notícia no documento"
                        >
                          <Quote size={10} />
                          Citar notícia
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              !isRefreshing &&
              subscriptions.length > 0 && (
                <div className="flex flex-col items-center justify-center py-8 text-gray-400 gap-1.5">
                  <Newspaper size={22} />
                  <span className="text-xs">Nenhuma notícia encontrada neste feed.</span>
                </div>
              )
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default RssPanel;
