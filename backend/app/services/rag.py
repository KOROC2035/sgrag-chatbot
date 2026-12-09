import os
import httpx
from functools import lru_cache
from typing import List
from pydantic import ConfigDict
from sqlalchemy import text
from groq import BadRequestError
from typing import Optional, Sequence

from langchain_groq import ChatGroq
from langchain_core.documents import Document
from langchain_core.retrievers import BaseRetriever
from langchain_core.callbacks import CallbackManagerForRetrieverRun
from langchain_core.prompts import ChatPromptTemplate, MessagesPlaceholder
from langchain_core.messages import HumanMessage, AIMessage
from langchain_core.callbacks import Callbacks
from langchain_core.documents import Document
from langchain_core.documents.compressor import BaseDocumentCompressor
from langchain.chains import create_history_aware_retriever, create_retrieval_chain
from langchain.chains.combine_documents import create_stuff_documents_chain
from langchain.retrievers import ContextualCompressionRetriever
from langchain_community.document_compressors import FlashrankRerank

from app.core.config import settings
from app.db.database import engine
from app.services.ingestion import get_vectorstore, COLLECTION_NAME


class HybridPGVectorRetriever(BaseRetriever):
    """Combine recherche vectorielle (pgvector) et plein texte PostgreSQL (tsvector)."""

    model_config = ConfigDict(arbitrary_types_allowed=True)

    vectorstore: object
    k_vector: int = 15
    k_keyword: int = 15

    def _keyword_search(self, query: str) -> List[Document]:
        sql_and = text("""
            WITH q AS (SELECT plainto_tsquery('french', :query) AS tsq)
            SELECT e.document, e.cmetadata,
                   ts_rank_cd(to_tsvector('french', e.document), q.tsq) AS rank
            FROM langchain_pg_embedding e
            JOIN langchain_pg_collection c ON e.collection_id = c.uuid
            CROSS JOIN q
            WHERE c.name = :collection_name
              AND q.tsq IS NOT NULL
              AND to_tsvector('french', e.document) @@ q.tsq
            ORDER BY rank DESC
            LIMIT :limit
        """)

        sql_or = text("""
            WITH q AS (
                SELECT NULLIF(
                    replace(plainto_tsquery('french', :query)::text, ' & ', ' | '),
                    ''
                )::tsquery AS tsq
            )
            SELECT e.document, e.cmetadata,
                   ts_rank_cd(to_tsvector('french', e.document), q.tsq) AS rank
            FROM langchain_pg_embedding e
            JOIN langchain_pg_collection c ON e.collection_id = c.uuid
            CROSS JOIN q
            WHERE c.name = :collection_name
              AND q.tsq IS NOT NULL
              AND to_tsvector('french', e.document) @@ q.tsq
            ORDER BY rank DESC
            LIMIT :limit
        """)

        params = {
            "query": query,
            "collection_name": COLLECTION_NAME,
            "limit": self.k_keyword,
        }

        with engine.connect() as conn:
            rows = conn.execute(sql_and, params).fetchall()
            if len(rows) < 5:
                rows = conn.execute(sql_or, params).fetchall()

        return [
            Document(page_content=row[0], metadata=row[1] or {})
            for row in rows
        ]
        
        
    def _get_relevant_documents(
        self, query: str, *, run_manager: CallbackManagerForRetrieverRun
    ) -> List[Document]:
        vector_docs = self.vectorstore.similarity_search(query, k=self.k_vector)
        keyword_docs = self._keyword_search(query)

        # Fusion et dédoublonnage en préservant l'ordre
        seen = set()
        merged: List[Document] = []
        for doc in vector_docs + keyword_docs:
            key = doc.page_content.strip()
            if key not in seen:
                seen.add(key)
                merged.append(doc)
        return merged


def get_llm() -> ChatGroq:
    return ChatGroq(
        api_key=settings.GROQ_API_KEY,
        model=settings.GROQ_MODEL,
        temperature=0.1,
        max_tokens=2048,
        max_retries=2,
        model_kwargs={"reasoning_effort": "low"},
    )


class JinaRerankCompressor(BaseDocumentCompressor):
    """Re-ranking via l'API Jina AI (0 Mo de RAM sur Render)."""

    api_key: str
    model: str = "jina-reranker-v2-base-multilingual"
    top_n: int = 8

    def compress_documents(
        self,
        documents: Sequence[Document],
        query: str,
        callbacks: Optional[Callbacks] = None,
    ) -> Sequence[Document]:
        if not documents:
            return []

        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        payload = {
            "model": self.model,
            "query": query,
            "top_n": min(self.top_n, len(documents)),
            "documents": [doc.page_content for doc in documents],
        }

        try:
            resp = httpx.post(
                "https://api.jina.ai/v1/rerank",
                headers=headers,
                json=payload,
                timeout=30.0,
            )
            resp.raise_for_status()
            results = resp.json().get("results", [])
            return [documents[r["index"]] for r in results]
        except Exception as e:
            print("ERREUR JINA RERANK (fallback sans rerank) :", repr(e), flush=True)
            return list(documents[: self.top_n])


@lru_cache(maxsize=1)
def build_rag_chain():
    llm = get_llm()
    hybrid_retriever = HybridPGVectorRetriever(
        vectorstore=get_vectorstore(),
        k_vector=15,
        k_keyword=15,
    )
    
    jina_key = os.getenv("JINA_API_KEY")
    if jina_key:
        compressor = JinaRerankCompressor(api_key=jina_key, top_n=8)
    else:
        from langchain_community.document_compressors import FlashrankRerank
        compressor = FlashrankRerank(model="ms-marco-MultiBERT-L-12", top_n=8)
        
    retriever = ContextualCompressionRetriever(
        base_compressor=compressor,
        base_retriever=hybrid_retriever,
    )

    contextualize_prompt = ChatPromptTemplate.from_messages([
        (
            "system",
            "Ta seule tâche est de décider si la dernière question utilisateur dépend de l'historique.\n"
            "- Si la question est déjà complète et autonome (elle ne contient pas de pronom ambigu comme 'il', 'elle', 'cela', 'et en 2023 ?'), "
            "recopie-la STRICTEMENT à l'identique sans rien changer.\n"
            "- Si elle fait référence à un message précédent, reformule-la en une question autonome.\n"
            "Ne réponds jamais à la question.",
        ),
        MessagesPlaceholder("chat_history"),
        ("human", "{input}"),
    ])
    history_aware_retriever = create_history_aware_retriever(
        llm, retriever, contextualize_prompt
    )

    qa_prompt = ChatPromptTemplate.from_messages([
        (
            "system",
            "Tu es un assistant strictement limité au contexte fourni ci-dessous.\n"
            "RÈGLES ABSOLUES :\n"
            "1. Ignore totalement tes connaissances générales sur Société Générale ou tout autre sujet.\n"
            "2. Réponds UNIQUEMENT avec les faits présents dans le contexte.\n"
            "3. Si le contexte ne contient pas la réponse exacte à la question, réponds UNIQUEMENT : "
            "\"Cette information ne figure pas dans les extraits consultés du document.\"\n"
            "4. Ne devine rien, n'extrapole aucun chiffre et n'utilise jamais de balises HTML (comme <br>).\n\n"
            "Contexte :\n{context}",
        ),
        MessagesPlaceholder("chat_history"),
        ("human", "{input}"),
    ])
    qa_chain = create_stuff_documents_chain(llm, qa_prompt)

    return create_retrieval_chain(history_aware_retriever, qa_chain)


def ask_rag(question: str, history: list[dict]) -> dict:
    chat_history = [
        HumanMessage(content=m["content"]) if m["role"] == "user" else AIMessage(content=m["content"])
        for m in history
    ]

    chain = build_rag_chain()
    try:
        result = chain.invoke({"input": question, "chat_history": chat_history})
    except BadRequestError as e:
        if "output_parse_failed" in str(e):
            # Retry propre sans l'historique si le parseur Groq a décroché
            result = chain.invoke({"input": question, "chat_history": []})
        else:
            raise

    sources = []
    for doc in result.get("context", []):
        page = doc.metadata.get("page")
        sources.append({
            "page": page + 1 if isinstance(page, int) else None,
            "snippet": doc.page_content[:200],
        })

    return {
        "answer": result["answer"],
        "sources": sources,
    }

def stream_rag(question: str, history: list[dict]):
    """Générateur qui renvoie les sources puis chaque token de réponse en temps réel."""
    chat_history = [
        HumanMessage(content=m["content"]) if m["role"] == "user" else AIMessage(content=m["content"])
        for m in history
    ]
    chain = build_rag_chain()

    def _run(hist):
        for chunk in chain.stream({"input": question, "chat_history": hist}):
            if "context" in chunk:
                sources = []
                for doc in chunk["context"]:
                    page = doc.metadata.get("page")
                    sources.append({
                        "page": page + 1 if isinstance(page, int) else None,
                        "snippet": doc.page_content[:200],
                    })
                yield {"type": "sources", "sources": sources}

            if "answer" in chunk and chunk["answer"]:
                yield {"type": "token", "content": chunk["answer"]}

    try:
        yield from _run(chat_history)
    except BadRequestError as e:
        if "output_parse_failed" in str(e):
            yield from _run([])
        else:
            raise