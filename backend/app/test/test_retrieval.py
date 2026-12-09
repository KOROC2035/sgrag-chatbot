from langchain.retrievers import ContextualCompressionRetriever
from langchain_community.document_compressors import FlashrankRerank
from app.services.ingestion import get_vectorstore

question = "Qui est le directeur général de la société général ??"

base_retriever = get_vectorstore().as_retriever(search_kwargs={"k": 15})
compressor = FlashrankRerank(model="ms-marco-MultiBERT-L-12", top_n=5)
retriever = ContextualCompressionRetriever(
    base_compressor=compressor,
    base_retriever=base_retriever,
)

results = retriever.invoke(question)

for i, doc in enumerate(results, 1):
    page = doc.metadata.get("page", "?")
    score = doc.metadata.get("relevance_score", 0.0)
    print(f"\n--- Chunk {i} | Page {page + 1 if isinstance(page, int) else page} | Relevance: {score:.4f} ---")
    print(doc.page_content)