const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:8000";

export async function fetchConversations() {
  const res = await fetch(`${API_URL}/api/conversations`);
  if (!res.ok) throw new Error("Erreur lors du chargement des conversations");
  return res.json();
}

export async function fetchConversationMessages(conversationId) {
  const res = await fetch(`${API_URL}/api/conversations/${conversationId}`);
  if (!res.ok) throw new Error("Erreur lors du chargement des messages");
  return res.json();
}

export async function sendMessage(question, conversationId = null) {
  const res = await fetch(`${API_URL}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      question,
      conversation_id: conversationId,
    }),
  });
  if (!res.ok) throw new Error("Erreur lors de l'envoi du message");
  return res.json();
}

export async function deleteConversation(conversationId) {
  const res = await fetch(`${API_URL}/api/conversations/${conversationId}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error("Erreur lors de la suppression");
  return res.json();
}

export async function sendMessageStream(
  question,
  conversationId = null,
  { onMeta, onToken, onSources, onDone, onError }
) {
  const res = await fetch(`${API_URL}/api/chat/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      question,
      conversation_id: conversationId,
    }),
  });

  if (!res.ok || !res.body) {
    throw new Error("Erreur de connexion au flux");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() || "";

    for (const part of parts) {
      if (!part.startsWith("data: ")) continue;
      const event = JSON.parse(part.slice(6));

      if (event.type === "meta") onMeta?.(event.conversation_id);
      else if (event.type === "token") onToken?.(event.content);
      else if (event.type === "sources") onSources?.(event.sources);
      else if (event.type === "done") onDone?.();
      else if (event.type === "error") onError?.(event.detail);
    }
  }
}