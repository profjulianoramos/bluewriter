import React, { useState, useEffect } from 'react';
import {
  Send,
  Settings2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Eye,
  EyeOff,
  ExternalLink,
  Copy,
  Check,
  Trash2,
  RefreshCw,
  FileText,
} from 'lucide-react';
import {
  loadWordPressConfig,
  saveWordPressConfig,
  clearWordPressConfig,
  loadWordPressHistory,
  saveWordPressHistory,
  extractMarkdownTitle,
  testWordPress,
  publishToWordPress,
  WordPressCategory,
  WordPressPostStatus,
  WordPressPublishResult,
  WordPressPublishHistoryItem,
} from '../services/wordpressService';

interface WordPressPanelProps {
  activeDocument: { name: string; content: string } | null;
}

const STATUS_OPTIONS: Array<{ value: WordPressPostStatus; label: string }> = [
  { value: 'publish', label: 'Publicar agora' },
  { value: 'draft', label: 'Salvar como Rascunho' },
  { value: 'pending', label: 'Revisão pendente' },
  { value: 'private', label: 'Privado' },
];

function isSafeHttpLink(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const WordPressPanel: React.FC<WordPressPanelProps> = ({ activeDocument }) => {
  const initialConfig = loadWordPressConfig();

  // Connection settings
  const [siteUrl, setSiteUrl] = useState(initialConfig.siteUrl);
  const [username, setUsername] = useState(initialConfig.username);
  const [appPassword, setAppPassword] = useState(initialConfig.appPassword);
  const [connectedUser, setConnectedUser] = useState<string | undefined>(
    initialConfig.connectedUser
  );
  const [showPassword, setShowPassword] = useState(false);
  const [showConfigForm, setShowConfigForm] = useState(
    !initialConfig.siteUrl || !initialConfig.username || !initialConfig.appPassword
  );

  const [isTesting, setIsTesting] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [testSuccess, setTestSuccess] = useState<string | null>(null);
  const [categories, setCategories] = useState<WordPressCategory[]>([]);

  // Publishing form state
  const [postTitle, setPostTitle] = useState('');
  const [postStatus, setPostStatus] = useState<WordPressPostStatus>('publish');
  const [selectedCategories, setSelectedCategories] = useState<number[]>([]);
  const [excerpt, setExcerpt] = useState('');
  const [stripFirstH1, setStripFirstH1] = useState(true);

  const [isPublishing, setIsPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [lastPublished, setLastPublished] = useState<WordPressPublishResult | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const [history, setHistory] = useState<WordPressPublishHistoryItem[]>(() =>
    loadWordPressHistory()
  );

  // Sync suggested title whenever the active document changes
  useEffect(() => {
    if (!activeDocument) {
      setPostTitle('');
      return;
    }
    const { title, hasLeadingH1 } = extractMarkdownTitle(
      activeDocument.content,
      activeDocument.name
    );
    setPostTitle(title);
    setStripFirstH1(hasLeadingH1);
    setPublishError(null);
  }, [activeDocument?.name]);

  const isConfigured = Boolean(siteUrl.trim() && username.trim() && appPassword.trim());

  const handleTestAndSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setTestError(null);
    setTestSuccess(null);

    if (!siteUrl.trim() || !username.trim() || !appPassword.trim()) {
      setTestError('Preencha a URL do site, usuário e senha de aplicativo.');
      return;
    }

    setIsTesting(true);
    try {
      const res = await testWordPress(siteUrl, username, appPassword);
      setSiteUrl(res.siteUrl);
      setConnectedUser(res.userName);
      setCategories(res.categories);
      saveWordPressConfig({
        siteUrl: res.siteUrl,
        username: username.trim(),
        appPassword: appPassword.trim(),
        connectedUser: res.userName,
      });
      setTestSuccess(`Conectado como ${res.userName}!`);
      setShowConfigForm(false);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : 'Erro ao conectar ao WordPress.');
    } finally {
      setIsTesting(false);
    }
  };

  const handleClearConfig = () => {
    clearWordPressConfig();
    setSiteUrl('');
    setUsername('');
    setAppPassword('');
    setConnectedUser(undefined);
    setCategories([]);
    setSelectedCategories([]);
    setTestError(null);
    setTestSuccess(null);
    setShowConfigForm(true);
  };

  const toggleCategory = (id: number) => {
    setSelectedCategories((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    setPublishError(null);
    setLastPublished(null);

    if (!isConfigured) {
      setShowConfigForm(true);
      setPublishError('Configure primeiro o site, usuário e senha de aplicativo do WordPress.');
      return;
    }

    if (!activeDocument || !activeDocument.content.trim()) {
      setPublishError('O documento atual está vazio. Escreva seu texto no editor antes de publicar.');
      return;
    }

    const finalTitle =
      postTitle.trim() || extractMarkdownTitle(activeDocument.content, activeDocument.name).title;

    setIsPublishing(true);
    try {
      const result = await publishToWordPress({
        siteUrl,
        username,
        appPassword,
        title: finalTitle,
        markdown: activeDocument.content,
        stripFirstH1,
        status: postStatus,
        categories: selectedCategories,
        excerpt: excerpt.trim() || undefined,
      });

      setLastPublished(result);
      saveWordPressConfig({
        siteUrl: siteUrl.trim(),
        username: username.trim(),
        appPassword: appPassword.trim(),
        connectedUser: connectedUser || username.trim(),
      });
      setShowConfigForm(false);
      const nextHistory: WordPressPublishHistoryItem[] = [
        {
          ...result,
          publishedAt: Date.now(),
          siteUrl,
        },
        ...history.filter((item) => item.id !== result.id || item.siteUrl !== siteUrl),
      ].slice(0, 15);
      setHistory(nextHistory);
      saveWordPressHistory(nextHistory);
    } catch (err) {
      setPublishError(err instanceof Error ? err.message : 'Erro ao publicar no WordPress.');
    } finally {
      setIsPublishing(false);
    }
  };

  const handleCopyLink = (url: string) => {
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
  };

  const handleUseCurrentHeading = () => {
    if (!activeDocument) return;
    const { title, hasLeadingH1 } = extractMarkdownTitle(
      activeDocument.content,
      activeDocument.name
    );
    setPostTitle(title);
    setStripFirstH1(hasLeadingH1);
  };

  return (
    <div className="flex flex-col h-full bg-white overflow-auto p-3 gap-3 text-gray-800">
      {/* Cartão de Conexão WordPress */}
      <div className="rounded-xl border border-gray-200 bg-gray-50/80 p-3 flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`w-2 h-2 rounded-full shrink-0 ${
                isConfigured ? 'bg-green-500' : 'bg-gray-300'
              }`}
            />
            <div className="flex flex-col min-w-0">
              <span className="text-xs font-bold text-gray-800 truncate">
                {isConfigured
                  ? connectedUser
                    ? `${connectedUser}`
                    : username
                  : 'Conectar ao WordPress'}
              </span>
              {isConfigured && (
                <span className="text-[10px] text-gray-500 truncate">{siteUrl}</span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowConfigForm((v) => !v)}
            className="flex items-center gap-1 px-2 py-1 rounded-md border border-gray-200 bg-white hover:bg-gray-100 text-[10px] font-semibold text-gray-600 shrink-0"
          >
            <Settings2 size={11} />
            {showConfigForm ? 'Ocultar' : 'Configurar'}
          </button>
        </div>

        {showConfigForm && (
          <form onSubmit={handleTestAndSave} className="flex flex-col gap-2 pt-1 border-t border-gray-200">
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-semibold text-gray-600">
                URL do site WordPress
              </label>
              <input
                type="url"
                value={siteUrl}
                onChange={(e) => setSiteUrl(e.target.value)}
                placeholder="https://meusite.com.br"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-md outline-none focus:border-[var(--theme-accent)]"
                required
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-semibold text-gray-600">
                Usuário do WordPress
              </label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="seu_usuario"
                autoComplete="username"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-md outline-none focus:border-[var(--theme-accent)]"
                required
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-semibold text-gray-600">
                Senha de Aplicativo (Application Password)
              </label>
              <div className="flex items-center bg-white border border-gray-200 rounded-md px-2 focus-within:border-[var(--theme-accent)]">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={appPassword}
                  onChange={(e) => setAppPassword(e.target.value)}
                  placeholder="xxxx xxxx xxxx xxxx xxxx xxxx"
                  autoComplete="current-password"
                  className="flex-1 py-1.5 text-xs bg-transparent outline-none min-w-0"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="p-1 text-gray-400 hover:text-gray-600"
                  title={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                >
                  {showPassword ? <EyeOff size={13} /> : <Eye size={13} />}
                </button>
              </div>
              <span className="text-[10px] text-gray-400 leading-snug">
                Gere em: Painel WordPress → Usuários → Perfil → Senhas de aplicativo. Salva apenas
                neste dispositivo.
              </span>
            </div>

            {testError && (
              <div className="p-2 rounded-md bg-red-50 border border-red-200 text-red-700 text-[11px] flex flex-col gap-1.5">
                <div className="flex items-start gap-1.5">
                  <AlertCircle size={13} className="shrink-0 mt-0.5" />
                  <span>{testError}</span>
                </div>
                {testError.includes('.htaccess') && (
                  <div className="bg-white border border-red-200 rounded p-2 flex flex-col gap-1.5">
                    <pre className="text-[10px] font-mono text-gray-800 whitespace-pre-wrap select-all">
{`RewriteEngine On
RewriteCond %{HTTP:Authorization} ^(.*)
RewriteRule .* - [e=HTTP_AUTHORIZATION:%1]
SetEnvIf Authorization "(.*)" HTTP_AUTHORIZATION=$1`}
                    </pre>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyLink(
                          'RewriteEngine On\nRewriteCond %{HTTP:Authorization} ^(.*)\nRewriteRule .* - [e=HTTP_AUTHORIZATION:%1]\nSetEnvIf Authorization "(.*)" HTTP_AUTHORIZATION=$1'
                        )
                      }
                      className="self-start inline-flex items-center gap-1 px-2 py-0.5 rounded bg-gray-100 hover:bg-gray-200 text-[10px] font-semibold text-gray-700"
                    >
                      {copiedLink ? <Check size={10} /> : <Copy size={10} />}
                      {copiedLink ? 'Regra copiada!' : 'Copiar regra .htaccess'}
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center gap-1.5 pt-1">
              <button
                type="submit"
                disabled={isTesting}
                className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-md bg-[var(--theme-accent)] text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50"
              >
                {isTesting ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                {isTesting ? 'Testando...' : 'Testar e Salvar'}
              </button>
              {isConfigured && (
                <button
                  type="button"
                  onClick={handleClearConfig}
                  className="p-1.5 rounded-md border border-gray-200 bg-white text-gray-500 hover:text-red-600 hover:border-red-200"
                  title="Remover credenciais salvas"
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>
          </form>
        )}

        {testSuccess && !showConfigForm && (
          <div className="flex items-center gap-1.5 text-[11px] text-green-700 bg-green-50 border border-green-200 rounded-md px-2 py-1">
            <CheckCircle2 size={12} className="shrink-0" />
            <span>{testSuccess}</span>
          </div>
        )}
      </div>

      {/* Formulário de Publicação do Texto Atual */}
      <form
        onSubmit={handlePublish}
        className="rounded-xl border border-gray-200 bg-white p-3 flex flex-col gap-2.5"
      >
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold text-gray-700 uppercase tracking-wider flex items-center gap-1.5">
            <FileText size={12} className="text-[var(--theme-accent)]" />
            Publicar Documento Atual
          </span>
          {activeDocument && (
            <button
              type="button"
              onClick={handleUseCurrentHeading}
              className="text-[10px] text-[var(--theme-accent)] hover:underline flex items-center gap-1"
              title="Puxar título do documento atual"
            >
              <RefreshCw size={10} />
              Atualizar título
            </button>
          )}
        </div>

        {!activeDocument ? (
          <p className="text-xs text-gray-400 py-2">
            Abra ou crie um documento no editor para publicar no WordPress.
          </p>
        ) : (
          <>
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-semibold text-gray-600">Título do Post</label>
              <input
                type="text"
                value={postTitle}
                onChange={(e) => setPostTitle(e.target.value)}
                placeholder="Título da publicação no WordPress"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-md outline-none focus:border-[var(--theme-accent)]"
                required
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-semibold text-gray-600">Status</label>
              <select
                value={postStatus}
                onChange={(e) => setPostStatus(e.target.value as WordPressPostStatus)}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-md outline-none focus:border-[var(--theme-accent)]"
              >
                {STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {categories.length > 0 && (
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-semibold text-gray-600">
                  Categorias (opcional)
                </label>
                <div className="flex flex-wrap gap-1 max-h-24 overflow-auto">
                  {categories.map((cat) => {
                    const active = selectedCategories.includes(cat.id);
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => toggleCategory(cat.id)}
                        className={`px-2 py-0.5 rounded-md text-[10px] border transition-colors ${
                          active
                            ? 'bg-blue-50 border-[var(--theme-accent)] text-[var(--theme-accent)] font-semibold'
                            : 'bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100'
                        }`}
                      >
                        {cat.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-semibold text-gray-600">
                Resumo / Excerpt (opcional)
              </label>
              <textarea
                value={excerpt}
                onChange={(e) => setExcerpt(e.target.value)}
                rows={2}
                placeholder="Breve descrição do post..."
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-md outline-none focus:border-[var(--theme-accent)] resize-none"
              />
            </div>

            <label className="flex items-center gap-2 text-[11px] text-gray-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={stripFirstH1}
                onChange={(e) => setStripFirstH1(e.target.checked)}
                className="rounded border-gray-300 text-[var(--theme-accent)]"
              />
              <span>Evitar repetir o primeiro título (# H1) no corpo do post</span>
            </label>

            {publishError && (
              <div className="p-2 rounded-md bg-red-50 border border-red-200 text-red-700 text-[11px] flex items-start gap-1.5">
                <AlertCircle size={13} className="shrink-0 mt-0.5" />
                <span>{publishError}</span>
              </div>
            )}

            {lastPublished && (
              <div className="p-2.5 rounded-lg bg-green-50 border border-green-200 text-green-800 flex flex-col gap-1.5">
                <div className="flex items-center gap-1.5 text-xs font-bold">
                  <CheckCircle2 size={14} className="shrink-0 text-green-600" />
                  <span>
                    {lastPublished.status === 'publish'
                      ? 'Publicado no WordPress!'
                      : 'Enviado ao WordPress!'}
                  </span>
                </div>
                <span className="text-[11px] text-green-700 line-clamp-1">
                  {lastPublished.title}
                </span>
                {typeof lastPublished.uploadedImagesCount === 'number' &&
                  lastPublished.uploadedImagesCount > 0 && (
                    <span className="text-[10px] text-green-700/90">
                      {lastPublished.uploadedImagesCount === 1
                        ? '1 imagem enviada para a Biblioteca de Mídia'
                        : `${lastPublished.uploadedImagesCount} imagens enviadas para a Biblioteca de Mídia`}
                    </span>
                  )}
                {isSafeHttpLink(lastPublished.link) && (
                  <div className="flex items-center gap-2 pt-0.5">
                    <a
                      href={lastPublished.link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--theme-accent)] hover:underline"
                    >
                      <ExternalLink size={11} />
                      Abrir post
                    </a>
                    <button
                      type="button"
                      onClick={() => handleCopyLink(lastPublished.link)}
                      className="inline-flex items-center gap-1 text-[11px] text-gray-600 hover:text-gray-900"
                    >
                      {copiedLink ? <Check size={11} /> : <Copy size={11} />}
                      {copiedLink ? 'Copiado!' : 'Copiar link'}
                    </button>
                  </div>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={isPublishing || !isConfigured}
              className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[var(--theme-accent)] text-white text-xs font-semibold hover:opacity-90 disabled:opacity-45 shadow-sm transition-all"
            >
              {isPublishing ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Send size={13} />
              )}
              {isPublishing
                ? 'Enviando ao WordPress...'
                : postStatus === 'publish'
                ? 'Publicar no WordPress'
                : 'Enviar para o WordPress'}
            </button>
          </>
        )}
      </form>

      {/* Histórico recente de publicações */}
      {history.length > 0 && (
        <div className="flex flex-col gap-1.5 pb-4">
          <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 px-1">
            Publicações Recentes
          </span>
          {history.map((item) => (
            <div
              key={`${item.siteUrl}-${item.id}-${item.publishedAt}`}
              className="p-2 rounded-lg border border-gray-200 bg-gray-50/70 flex flex-col gap-0.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-gray-800 truncate">
                  {item.title}
                </span>
                <span className="text-[9px] uppercase font-bold px-1.5 py-0.5 rounded bg-white border border-gray-200 text-gray-500 shrink-0">
                  {item.status === 'publish'
                    ? 'Publicado'
                    : item.status === 'draft'
                    ? 'Rascunho'
                    : item.status}
                </span>
              </div>
              {isSafeHttpLink(item.link) && (
                <a
                  href={item.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[10px] text-[var(--theme-accent)] hover:underline truncate inline-flex items-center gap-1"
                >
                  <ExternalLink size={9} className="shrink-0" />
                  <span className="truncate">{item.link}</span>
                </a>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default WordPressPanel;
