import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Plus,
  Send,
  Trash2,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Loader2,
  FileText,
  Sparkles,
  Menu,
  X,
} from "lucide-react";
import {
  fetchConversations,
  fetchConversationMessages,
  sendMessageStream,
  deleteConversation,
} from "./services/api";

const SUGGESTIONS = [
  "Quels sont les chiffres clés du Groupe ?",
  "Quel est le rôle du Président du Conseil d'administration ?",
  "Comment est organisée la gouvernance RSE ?",
];

export default function App() {
  const [conversations, setConversations] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true
  );
  const bottomRef = useRef(null);

  useEffect(() => {
    loadConversations();
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  function closeSidebarOnMobile() {
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      setSidebarOpen(false);
    }
  }

  async function loadConversations() {
    try {
      const data = await fetchConversations();
      setConversations(data);
    } catch {
      setError("Impossible de joindre le serveur.");
    }
  }

  async function selectConversation(id) {
    setActiveId(id);
    setError(null);
    closeSidebarOnMobile();
    try {
      const data = await fetchConversationMessages(id);
      setMessages(data.messages || []);
    } catch {
      setError("Erreur lors du chargement de la conversation.");
    }
  }

  function startNewChat() {
    setActiveId(null);
    setMessages([]);
    setError(null);
    closeSidebarOnMobile();
  }

  async function handleDelete(e, id) {
    e.stopPropagation();
    try {
      await deleteConversation(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeId === id) {
        setActiveId(null);
        setMessages([]);
      }
    } catch {
      setError("Impossible de supprimer la conversation.");
    }
  }

  async function submitQuestion(text) {
    const question = text.trim();
    if (!question || loading) return;

    setInput("");
    setError(null);
    setLoading(true);

    setMessages((prev) => [
      ...prev,
      { role: "user", content: question },
      { role: "assistant", content: "", sources: [], streaming: true },
    ]);

    let newConvId = activeId;

    try {
      await sendMessageStream(question, activeId, {
        onMeta: (id) => {
          if (!activeId) newConvId = id;
        },
        onToken: (token) => {
          setMessages((prev) => {
            const updated = [...prev];
            const last = updated[updated.length - 1];
            updated[updated.length - 1] = {
              ...last,
              content: last.content + token,
            };
            return updated;
          });
        },
        onSources: (sources) => {
          setMessages((prev) => {
            const updated = [...prev];
            const last = updated[updated.length - 1];
            updated[updated.length - 1] = { ...last, sources };
            return updated;
          });
        },
        onDone: async () => {
          setMessages((prev) => {
            const updated = [...prev];
            const last = updated[updated.length - 1];
            updated[updated.length - 1] = { ...last, streaming: false };
            return updated;
          });
          if (!activeId && newConvId) {
            setActiveId(newConvId);
            await loadConversations();
          }
        },
        onError: (detail) => {
          setError(detail || "Une erreur est survenue lors de la réponse.");
        },
      });
    } catch {
      setError("Une erreur est survenue lors de la réponse.");
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    submitQuestion(input);
  }

  return (
    <div className="relative flex h-[100dvh] w-full overflow-hidden bg-[#121212] text-white">
      {/* Fond assombri sur mobile/tablette quand le tiroir est ouvert */}
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-40 bg-black/65 backdrop-blur-[2px] lg:hidden"
        />
      )}

      {/* Barre latérale : tiroir superposé sur mobile/tablette, rétractable sur desktop */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-72 max-w-[82vw] shrink-0 flex-col border-r border-white/10 bg-[#181818] transition-transform duration-300 ease-in-out lg:static lg:z-auto lg:max-w-none lg:transition-all ${
          sidebarOpen
            ? "translate-x-0 lg:w-72 lg:opacity-100"
            : "-translate-x-full lg:w-0 lg:translate-x-0 lg:overflow-hidden lg:border-r-0 lg:opacity-0"
        }`}
      >
        <div className="flex h-14 sm:h-16 shrink-0 items-center justify-between border-b border-white/10 px-4">
          <div className="flex items-center gap-2.5 whitespace-nowrap">
            <span className="h-3.5 w-3.5 shrink-0 bg-[#E60028]" />
            <span className="text-sm font-bold tracking-wider uppercase text-white">
              SG · Assistant
            </span>
          </div>

          {/* Bouton fermer : croix sur mobile, icône panneau sur desktop */}
          <button
            onClick={() => setSidebarOpen(false)}
            className="rounded-lg p-1.5 text-neutral-400 transition hover:bg-white/10 hover:text-white cursor-pointer"
            title="Fermer la barre latérale"
            aria-label="Fermer la barre latérale"
          >
            <X className="h-4 w-4 lg:hidden" />
            <PanelLeftClose className="hidden h-4 w-4 lg:block" />
          </button>
        </div>

        <div className="shrink-0 p-3">
          <button
            onClick={startNewChat}
            className="flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-[#E60028] px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#c90023] active:scale-[0.99] cursor-pointer"
          >
            <Plus className="h-4 w-4 shrink-0" />
            Nouvelle discussion
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 pb-4">
          <p className="px-2 pt-2 pb-2 text-[11px] font-semibold uppercase tracking-widest text-neutral-500">
            Historique
          </p>

          {conversations.length === 0 ? (
            <p className="px-2 text-xs text-neutral-500">Aucune conversation</p>
          ) : (
            <div className="space-y-1">
              {conversations.map((conv) => (
                <div
                  key={conv.id}
                  onClick={() => selectConversation(conv.id)}
                  className={`group flex items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-sm transition cursor-pointer ${
                    activeId === conv.id
                      ? "border-l-2 border-[#E60028] bg-white/10 font-medium text-white"
                      : "text-neutral-400 hover:bg-white/5 hover:text-neutral-200"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <MessageSquare
                      className={`h-3.5 w-3.5 shrink-0 ${
                        activeId === conv.id ? "text-[#E60028]" : "text-neutral-500"
                      }`}
                    />
                    <span className="truncate">{conv.title}</span>
                  </div>
                  <button
                    onClick={(e) => handleDelete(e, conv.id)}
                    className="shrink-0 p-1 text-neutral-500 transition hover:text-[#E60028] lg:opacity-0 lg:group-hover:opacity-100 cursor-pointer"
                    title="Supprimer"
                    aria-label="Supprimer la conversation"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="shrink-0 border-t border-white/10 p-4 whitespace-nowrap">
          <div className="mb-2 h-0.5 w-8 bg-[#E60028]" />
          <p className="text-[11px] text-neutral-500">
            Base de connaissances · DEU 2025
          </p>
        </div>
      </aside>

      {/* Zone principale */}
      <main className="flex min-w-0 flex-1 flex-col bg-[#121212]">
        {/* Header responsive */}
        <header className="relative flex h-14 sm:h-16 shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#161616]/95 px-3 sm:px-5 backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            {/* Bouton menu sur mobile/tablette */}
            <button
              onClick={() => setSidebarOpen(true)}
              className="rounded-lg p-2 text-neutral-300 transition hover:bg-white/10 hover:text-white lg:hidden cursor-pointer"
              title="Afficher l'historique"
              aria-label="Afficher l'historique"
            >
              <Menu className="h-5 w-5" />
            </button>

            {/* Bouton réouverture sur desktop uniquement quand fermée */}
            {!sidebarOpen && (
              <button
                onClick={() => setSidebarOpen(true)}
                className="hidden rounded-lg p-2 text-neutral-400 transition hover:bg-white/10 hover:text-white lg:block cursor-pointer"
                title="Afficher l'historique"
                aria-label="Afficher l'historique"
              >
                <PanelLeftOpen className="h-4 w-4" />
              </button>
            )}

            <div className="min-w-0">
              <h1 className="flex items-center gap-1.5 truncate text-xs sm:text-sm font-bold tracking-wide uppercase text-white">
                <span className="text-[#E60028]">RAG</span>
                <span className="truncate">Assistant Documentaire</span>
              </h1>
              <p className="hidden truncate text-xs text-neutral-400 sm:block">
                Analyse et réponses sourcées sur votre document PDF
              </p>
            </div>
          </div>

          {/* Bouton Nouveau : toujours visible sur mobile, et sur desktop si barre fermée */}
          <button
            onClick={startNewChat}
            className={`shrink-0 items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 sm:px-3 text-xs font-medium text-white transition hover:border-[#E60028] hover:bg-[#E60028] cursor-pointer ${
              sidebarOpen ? "flex lg:hidden" : "flex"
            }`}
            title="Nouvelle discussion"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden xs:inline sm:inline">Nouveau</span>
          </button>

          {/* Ligne rouge signature */}
          <div className="absolute bottom-0 left-0 h-[1px] w-full bg-gradient-to-r from-[#E60028] via-[#E60028]/30 to-transparent" />
        </header>

        {/* Zone des messages */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-5 sm:px-6 sm:py-8">
          <div className="mx-auto max-w-3xl space-y-4 sm:space-y-6">
            {messages.length === 0 && !loading && (
              <div className="mt-4 sm:mt-12 flex flex-col items-center text-center px-1">
                <div className="mb-4 sm:mb-5 flex h-12 w-12 sm:h-14 sm:w-14 items-center justify-center rounded-2xl border border-[#E60028]/30 bg-[#E60028]/10 text-[#E60028]">
                  <Sparkles className="h-5 w-5 sm:h-6 sm:w-6" />
                </div>
                <div className="mb-3 sm:mb-4 h-1 w-10 bg-[#E60028]" />
                <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                  Comment puis-je vous aider ?
                </h2>
                <p className="mt-2 max-w-md text-xs sm:text-sm leading-relaxed text-neutral-400">
                  Posez une question précise sur le document. Chaque réponse est construite à partir des extraits les plus pertinents.
                </p>

                {/* Suggestions cliquables */}
                <div className="mt-6 sm:mt-8 grid w-full max-w-2xl grid-cols-1 gap-2.5 sm:grid-cols-3 sm:gap-3">
                  {SUGGESTIONS.map((item, idx) => (
                    <button
                      key={idx}
                      onClick={() => submitQuestion(item)}
                      className="group rounded-xl border border-white/10 bg-[#1A1A1A] p-3.5 sm:p-4 text-left text-xs leading-relaxed text-neutral-300 transition hover:border-[#E60028]/60 hover:bg-[#202020] hover:text-white active:scale-[0.99] cursor-pointer"
                    >
                      <span className="mb-2 block h-0.5 w-5 bg-[#E60028] transition-all group-hover:w-8" />
                      {item}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg, index) => (
              <div
                key={index}
                className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`min-w-0 max-w-[92%] sm:max-w-[85%] rounded-2xl px-3.5 py-2.5 sm:px-5 sm:py-3.5 text-sm leading-relaxed break-words ${
                    msg.role === "user"
                      ? "bg-[#E60028] text-white shadow-md shadow-[#E60028]/10"
                      : "border border-white/10 bg-[#1B1B1B] text-neutral-200"
                  }`}
                >
                  {msg.role === "assistant" ? (
                    msg.streaming && !msg.content ? (
                      <span className="flex items-center gap-2 text-xs sm:text-sm text-neutral-400">
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#E60028]" />
                        Recherche dans le document...
                      </span>
                    ) : (
                      <div className="min-w-0 space-y-2.5 overflow-x-auto [&>ul]:list-disc [&>ul]:pl-5 [&>ol]:list-decimal [&>ol]:pl-5 [&>h1]:text-base [&>h1]:font-bold [&>h2]:font-semibold [&>h3]:font-semibold [&_strong]:font-semibold [&_strong]:text-white [&_table]:my-3 [&_table]:w-full [&_table]:min-w-[420px] [&_table]:border-collapse [&_th]:border [&_th]:border-white/15 [&_th]:bg-white/5 [&_th]:px-2.5 [&_th]:py-1.5 sm:[&_th]:px-3 sm:[&_th]:py-2 [&_th]:text-left [&_th]:text-xs [&_th]:font-semibold [&_th]:text-white [&_td]:border [&_td]:border-white/10 [&_td]:px-2.5 [&_td]:py-1.5 sm:[&_td]:px-3 sm:[&_td]:py-2 [&_td]:text-xs">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>
                          {msg.content.replace(/<br\s*\/?>/gi, "\n")}
                        </ReactMarkdown>
                      </div>
                    )
                  ) : (
                    <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                  )}

                  {/* Badges des pages sources */}
                  {msg.sources && msg.sources.length > 0 && (
                    <div className="mt-3 sm:mt-4 flex flex-wrap items-center gap-1.5 sm:gap-2 border-t border-white/10 pt-2.5 sm:pt-3">
                      <span className="flex items-center gap-1 text-[10px] sm:text-[11px] font-medium uppercase tracking-wider text-neutral-500">
                        <FileText className="h-3 w-3 shrink-0 text-[#E60028]" />
                        Sources :
                      </span>
                      {[...new Set(msg.sources.map((s) => s.page).filter(Boolean))].map(
                        (page) => (
                          <span
                            key={page}
                            className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] sm:text-[11px] font-medium text-neutral-300"
                          >
                            Page {page}
                          </span>
                        )
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {error && (
              <div className="rounded-xl border border-[#E60028]/40 bg-[#E60028]/10 px-4 py-3 text-center text-xs text-red-300">
                {error}
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        </div>

        {/* Barre de saisie responsive */}
        <div className="shrink-0 border-t border-white/10 bg-[#161616] px-3 py-3 sm:px-4 sm:py-4 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <form
            onSubmit={handleSubmit}
            className="mx-auto flex max-w-3xl items-center gap-2 sm:gap-2.5"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Posez votre question sur le document..."
              disabled={loading}
              className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#1F1F1F] px-3.5 py-3 sm:px-4 sm:py-3.5 text-base sm:text-sm text-white placeholder:text-neutral-500 focus:border-[#E60028] focus:bg-[#242424] focus:outline-none transition"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="flex h-11 w-11 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-xl bg-[#E60028] text-white transition hover:bg-[#c90023] active:scale-95 disabled:bg-white/10 disabled:text-neutral-500 cursor-pointer"
              title="Envoyer"
              aria-label="Envoyer"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}