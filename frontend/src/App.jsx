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
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const bottomRef = useRef(null);

  useEffect(() => {
    loadConversations();
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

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
  }

  async function handleDelete(e, id) {
    e.stopPropagation();
    try {
      await deleteConversation(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeId === id) startNewChat();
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

    // Ajoute le message utilisateur + une bulle assistant vide prête à recevoir le stream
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
    <div className="flex h-screen overflow-hidden bg-[#121212] text-white">
      {/* Barre latérale rétractable */}
      <aside
        className={`flex flex-col border-r border-white/10 bg-[#181818] transition-all duration-300 ease-in-out ${
          sidebarOpen ? "w-72 opacity-100" : "w-0 opacity-0 overflow-hidden border-r-0"
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-white/10 px-4">
          <div className="flex items-center gap-2.5">
            <span className="h-3.5 w-3.5 bg-[#E60028]" />
            <span className="text-sm font-bold tracking-wider uppercase text-white">
              SG · Assistant
            </span>
          </div>
          <button
            onClick={() => setSidebarOpen(false)}
            className="rounded-lg p-1.5 text-neutral-400 transition hover:bg-white/10 hover:text-white cursor-pointer"
            title="Réduire la barre latérale"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        </div>

        <div className="p-3">
          <button
            onClick={startNewChat}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#E60028] px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#c90023] cursor-pointer"
          >
            <Plus className="h-4 w-4" />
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
                  className={`group flex items-center justify-between rounded-lg px-3 py-2.5 text-sm transition cursor-pointer ${
                    activeId === conv.id
                      ? "bg-white/10 text-white font-medium border-l-2 border-[#E60028]"
                      : "text-neutral-400 hover:bg-white/5 hover:text-neutral-200"
                  }`}
                >
                  <div className="flex items-center gap-2.5 truncate">
                    <MessageSquare
                      className={`h-3.5 w-3.5 shrink-0 ${
                        activeId === conv.id ? "text-[#E60028]" : "text-neutral-500"
                      }`}
                    />
                    <span className="truncate">{conv.title}</span>
                  </div>
                  <button
                    onClick={(e) => handleDelete(e, conv.id)}
                    className="opacity-0 group-hover:opacity-100 text-neutral-500 hover:text-[#E60028] transition p-1 cursor-pointer"
                    title="Supprimer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="border-t border-white/10 p-4">
          <div className="h-0.5 w-8 bg-[#E60028] mb-2" />
          <p className="text-[11px] text-neutral-500">
            Base de connaissances · DEU 2025
          </p>
        </div>
      </aside>

      {/* Zone principale */}
      <main className="flex flex-1 flex-col min-w-0 bg-[#121212]">
        {/* Header avec liseré rouge subtil */}
        <header className="relative flex h-16 items-center justify-between border-b border-white/10 bg-[#161616]/90 px-5 backdrop-blur-md">
          <div className="flex items-center gap-3">
            {!sidebarOpen && (
              <button
                onClick={() => setSidebarOpen(true)}
                className="rounded-lg p-2 text-neutral-400 transition hover:bg-white/10 hover:text-white cursor-pointer"
                title="Afficher l'historique"
              >
                <PanelLeftOpen className="h-4 w-4" />
              </button>
            )}
            <div>
              <h1 className="text-sm font-bold tracking-wide uppercase text-white flex items-center gap-2">
                <span className="text-[#E60028]">RAG</span> Assistant Documentaire
              </h1>
              <p className="text-xs text-neutral-400">
                Analyse et réponses sourcées sur votre document PDF
              </p>
            </div>
          </div>

          {!sidebarOpen && (
            <button
              onClick={startNewChat}
              className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-white transition hover:border-[#E60028] hover:bg-[#E60028] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Nouveau
            </button>
          )}

          {/* Ligne rouge signature */}
          <div className="absolute bottom-0 left-0 h-[1px] w-full bg-gradient-to-r from-[#E60028] via-[#E60028]/30 to-transparent" />
        </header>

        {/* Zone des messages */}
        <div className="flex-1 overflow-y-auto px-4 py-8 sm:px-8">
          <div className="mx-auto max-w-3xl space-y-6">
            {messages.length === 0 && !loading && (
              <div className="mt-14 flex flex-col items-center text-center">
                <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-[#E60028]/30 bg-[#E60028]/10 text-[#E60028]">
                  <Sparkles className="h-6 w-6" />
                </div>
                <div className="h-1 w-10 bg-[#E60028] mb-4" />
                <h2 className="text-2xl font-bold tracking-tight text-white">
                  Comment puis-je vous aider ?
                </h2>
                <p className="mt-2 max-w-md text-sm text-neutral-400">
                  Posez une question précise sur le document. Chaque réponse est construite à partir des extraits les plus pertinents.
                </p>

                {/* Suggestions cliquables */}
                <div className="mt-8 grid w-full max-w-2xl gap-3 sm:grid-cols-3">
                  {SUGGESTIONS.map((item, idx) => (
                    <button
                      key={idx}
                      onClick={() => submitQuestion(item)}
                      className="group rounded-xl border border-white/10 bg-[#1A1A1A] p-4 text-left text-xs leading-relaxed text-neutral-300 transition hover:border-[#E60028]/60 hover:bg-[#202020] hover:text-white cursor-pointer"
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
                  className={`max-w-[85%] rounded-2xl px-5 py-3.5 text-sm leading-relaxed ${
                    msg.role === "user"
                      ? "bg-[#E60028] text-white shadow-md shadow-[#E60028]/10"
                      : "border border-white/10 bg-[#1B1B1B] text-neutral-200"
                  }`}
                >
                  {msg.role === "assistant" ? (
                    msg.streaming && !msg.content ? (
                      <span className="flex items-center gap-2 text-neutral-400">
                        <Loader2 className="h-4 w-4 animate-spin text-[#E60028]" />
                        Recherche dans le document...
                      </span>
                    ) : (
                      <div className="space-y-2.5 overflow-x-auto [&>ul]:list-disc [&>ul]:pl-5 [&>ol]:list-decimal [&>ol]:pl-5 [&>h1]:text-base [&>h1]:font-bold [&>h2]:font-semibold [&>h3]:font-semibold [&_strong]:font-semibold [&_strong]:text-white [&_table]:w-full [&_table]:border-collapse [&_table]:my-3 [&_th]:border [&_th]:border-white/15 [&_th]:bg-white/5 [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:text-xs [&_th]:font-semibold [&_th]:text-white [&_td]:border [&_td]:border-white/10 [&_td]:px-3 [&_td]:py-2 [&_td]:text-xs">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>
                          {msg.content.replace(/<br\s*\/?>/gi, "\n")}
                        </ReactMarkdown>
                      </div>
                    )
                  ) : (
                    <p className="whitespace-pre-wrap">{msg.content}</p>
                  )}

                  {/* Badges des pages sources */}
                  {msg.sources && msg.sources.length > 0 && (
                    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
                      <span className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-neutral-500">
                        <FileText className="h-3 w-3 text-[#E60028]" />
                        Sources :
                      </span>
                      {[...new Set(msg.sources.map((s) => s.page).filter(Boolean))].map((page) => (
                        <span
                          key={page}
                          className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] font-medium text-neutral-300"
                        >
                          Page {page}
                        </span>
                      ))}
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

        {/* Barre de saisie */}
        <div className="border-t border-white/10 bg-[#161616] px-4 py-4">
          <form
            onSubmit={handleSubmit}
            className="mx-auto flex max-w-3xl items-center gap-2.5"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Posez votre question sur le document..."
              disabled={loading}
              className="flex-1 rounded-xl border border-white/10 bg-[#1F1F1F] px-4 py-3.5 text-sm text-white placeholder:text-neutral-500 focus:border-[#E60028] focus:bg-[#242424] focus:outline-none transition"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#E60028] text-white transition hover:bg-[#c90023] disabled:bg-white/10 disabled:text-neutral-500 cursor-pointer"
              title="Envoyer"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}