from pathlib import Path
from huggingface_hub import InferenceClient
from langchain_core.embeddings import Embeddings
from langchain_community.document_loaders import PyMuPDFLoader
from langchain_text_splitters import RecursiveCharacterTextSplitter
from langchain_huggingface import HuggingFaceEmbeddings, HuggingFaceEndpointEmbeddings
from langchain_postgres import PGVector
from app.core.config import settings

COLLECTION_NAME = "sgdoc"


class HFInferenceEmbeddings(Embeddings):
    """Wrapper d'embeddings via InferenceClient.feature_extraction (compatible huggingface_hub récent)."""

    def __init__(self, model: str, api_key: str):
        self.model = model
        self.client = InferenceClient(provider="hf-inference", api_key=api_key)

    def _to_vector(self, raw) -> list[float]:
        vec = raw.tolist() if hasattr(raw, "tolist") else list(raw)
        if vec and isinstance(vec[0], list):
            if len(vec) == 1:
                return vec[0]
            return [sum(col) / len(vec) for col in zip(*vec)]
        return vec

    def embed_query(self, text: str) -> list[float]:
        raw = self.client.feature_extraction(text, model=self.model)
        return self._to_vector(raw)

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return [self.embed_query(t) for t in texts]


def get_embeddings():
    """Retourne les embeddings locaux ou via l'API HF selon USE_HF_API."""
    if settings.USE_HF_API:
        if not settings.HUGGINGFACEHUB_API_TOKEN:
            raise ValueError("HUGGINGFACEHUB_API_TOKEN requis quand USE_HF_API=true")
        return HFInferenceEmbeddings(
            model=settings.EMBEDDING_MODEL,
            api_key=settings.HUGGINGFACEHUB_API_TOKEN,
        )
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


def ingest_pdf(pdf_path: str, reset_collection: bool = False) -> int:
    """Charge un PDF, le découpe en chunks et l'indexe dans pgvector."""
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

    vectorstore.add_documents(chunks)
    return len(chunks)