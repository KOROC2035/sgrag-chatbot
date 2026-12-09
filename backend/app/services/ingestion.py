import os
import time
import httpx
from pathlib import Path
from huggingface_hub import InferenceClient
from langchain_core.embeddings import Embeddings
from langchain_community.document_loaders import PyMuPDFLoader
from langchain_text_splitters import RecursiveCharacterTextSplitter
from langchain_huggingface import HuggingFaceEmbeddings, HuggingFaceEndpointEmbeddings
from langchain_postgres import PGVector
from app.core.config import settings
from app.db.database import engine

COLLECTION_NAME = "sgdoc"


class JinaEmbeddings(Embeddings):
    """Embeddings via l'API REST Jina AI (gratuit jusqu'à 10M tokens, 0 RAM)."""

    def __init__(self, api_key: str, model: str = "jina-embeddings-v3", batch_size: int = 50):
        self.api_key = api_key
        self.model = model
        self.batch_size = batch_size
        self.url = "https://api.jina.ai/v1/embeddings"

    def _call_api(self, texts: list[str], task: str) -> list[list[float]]:
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        payload = {
            "model": self.model,
            "task": task,
            "dimensions": 1024,
            "normalized": True,
            "truncate": True,
            "input": texts,
        }

        for attempt in range(4):
            resp = httpx.post(self.url, headers=headers, json=payload, timeout=60.0)
            if resp.status_code == 429 and attempt < 3:
                time.sleep(5 * (attempt + 1))
                continue
            resp.raise_for_status()
            data = sorted(resp.json()["data"], key=lambda x: x["index"])
            return [item["embedding"] for item in data]

        raise RuntimeError("Limite de débit Jina AI atteinte.")

    def embed_query(self, text: str) -> list[float]:
        return self._call_api([text], task="retrieval.query")[0]

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        all_vectors = []
        for i in range(0, len(texts), self.batch_size):
            batch = texts[i : i + self.batch_size]
            all_vectors.extend(self._call_api(batch, task="retrieval.passage"))
        return all_vectors


def get_embeddings():
    """Utilise Jina AI si JINA_API_KEY est définie, sinon embeddings locaux."""
    jina_key = os.getenv("JINA_API_KEY")
    if jina_key:
        return JinaEmbeddings(api_key=jina_key)

    return HuggingFaceEmbeddings(
        model_name=settings.EMBEDDING_MODEL,
        model_kwargs={"local_files_only": True},
    )


def get_vectorstore() -> PGVector:
    """Connecte LangChain à la table vectorielle pgvector."""
    return PGVector(
        embeddings=get_embeddings(),
        collection_name=COLLECTION_NAME,
        connection=settings.sqlalchemy_database_url,
        use_jsonb=True,
    )


def ingest_pdf(pdf_path: str, reset_collection: bool = False, batch_size: int = 100) -> int:
    """Charge un PDF, le découpe en chunks et l'indexe par lots dans pgvector."""
    path = Path(pdf_path)
    if not path.exists():
        raise FileNotFoundError(f"Fichier introuvable : {pdf_path}")

    loader = PyMuPDFLoader(str(path))
    documents = loader.load()

    splitter = RecursiveCharacterTextSplitter(
        chunk_size=1500,
        chunk_overlap=300,
        separators=["\n\n", "\n", ".", " ", ""],
    )
    chunks = splitter.split_documents(documents)

    vectorstore = get_vectorstore()
    if reset_collection:
        vectorstore.delete_collection()
        vectorstore.create_collection()

    total = len(chunks)
    for i in range(0, total, batch_size):
        batch = chunks[i : i + batch_size]
        try:
            vectorstore.add_documents(batch)
        except Exception:
            # Si Render ferme la connexion entre deux lots, on la recrée et on réessaie
            vectorstore = get_vectorstore()
            vectorstore.add_documents(batch)
        print(f"Indexation : {min(i + batch_size, total)}/{total} chunks...", flush=True)

    return total