from pathlib import Path
from langchain_community.document_loaders import PyMuPDFLoader
from langchain_text_splitters import RecursiveCharacterTextSplitter
from langchain_huggingface import HuggingFaceEmbeddings, HuggingFaceEndpointEmbeddings
from langchain_postgres import PGVector
from app.core.config import settings

COLLECTION_NAME = "sgdoc"


def get_embeddings():
    """Retourne les embeddings locaux ou via l'API HF selon USE_HF_API."""
    if settings.USE_HF_API:
        if not settings.HUGGINGFACEHUB_API_TOKEN:
            raise ValueError("HUGGINGFACEHUB_API_TOKEN requis quand USE_HF_API=true")
        return HuggingFaceEndpointEmbeddings(
            model=settings.EMBEDDING_MODEL,
            huggingfacehub_api_token=settings.HUGGINGFACEHUB_API_TOKEN,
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