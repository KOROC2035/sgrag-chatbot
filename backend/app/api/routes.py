import shutil
import json
import traceback
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.db.models import Conversation, Message
from app.services.rag import ask_rag, stream_rag
from app.services.ingestion import ingest_pdf


router = APIRouter(prefix="/api", tags=["RAG Chatbot"])


class ChatRequest(BaseModel):
    question: str
    conversation_id: str | None = None


class SourceItem(BaseModel):
    page: int | None
    snippet: str


class ChatResponse(BaseModel):
    conversation_id: str
    answer: str
    sources: list[SourceItem]


@router.post("/chat", response_model=ChatResponse)
def chat(payload: ChatRequest, db: Session = Depends(get_db)):
    # 1. Récupérer ou créer la conversation
    if payload.conversation_id:
        conversation = db.query(Conversation).filter(Conversation.id == payload.conversation_id).first()
        if not conversation:
            raise HTTPException(status_code=404, detail="Conversation introuvable")
    else:
        title = payload.question.strip()[:60] or "Nouvelle conversation"
        conversation = Conversation(title=title)
        db.add(conversation)
        db.commit()
        db.refresh(conversation)

    # 2. Charger les 10 derniers messages pour le contexte
    recent_messages = (
        db.query(Message)
        .filter(Message.conversation_id == conversation.id)
        .order_by(Message.created_at.desc())
        .limit(4)
        .all()
    )
    history = [{"role": m.role, "content": m.content} for m in reversed(recent_messages)]

    # 3. Exécuter le pipeline RAG
    try:
        rag_result = ask_rag(question=payload.question, history=history)
    except Exception as e:
        print("ERREUR GROQ :", repr(e))
        raise HTTPException(
            status_code=502,
            detail=f"Erreur du service LLM : {str(e)}",
        )

    # 4. Sauvegarder la question et la réponse
    db.add(Message(conversation_id=conversation.id, role="user", content=payload.question))
    db.add(Message(conversation_id=conversation.id, role="assistant", content=rag_result["answer"]))
    db.commit()

    return ChatResponse(
        conversation_id=conversation.id,
        answer=rag_result["answer"],
        sources=rag_result["sources"],
    )

@router.post("/chat/stream")
def chat_stream(payload: ChatRequest, db: Session = Depends(get_db)):
    # 1. Récupérer ou créer la conversation
    if payload.conversation_id:
        conversation = db.query(Conversation).filter(Conversation.id == payload.conversation_id).first()
        if not conversation:
            raise HTTPException(status_code=404, detail="Conversation introuvable")
    else:
        title = payload.question.strip()[:60] or "Nouvelle conversation"
        conversation = Conversation(title=title)
        db.add(conversation)
        db.commit()
        db.refresh(conversation)

    # 2. Charger les 4 derniers messages
    recent_messages = (
        db.query(Message)
        .filter(Message.conversation_id == conversation.id)
        .order_by(Message.created_at.desc())
        .limit(4)
        .all()
    )
    history = [{"role": m.role, "content": m.content} for m in reversed(recent_messages)]
    conv_id = conversation.id

    def event_generator():
        full_answer = []
        # Envoyer l'ID de conversation dès le début
        yield f"data: {json.dumps({'type': 'meta', 'conversation_id': conv_id})}\n\n"

        try:
            for event in stream_rag(question=payload.question, history=history):
                if event["type"] == "token":
                    full_answer.append(event["content"])
                yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"

            # Sauvegarder l'échange en base une fois le stream terminé
            db.add(Message(conversation_id=conv_id, role="user", content=payload.question))
            db.add(Message(conversation_id=conv_id, role="assistant", content="".join(full_answer)))
            db.commit()
            yield f"data: {json.dumps({'type': 'done'})}\n\n"
        except Exception as e:
            traceback.print_exc()
            print("ERREUR STREAM GROQ :", repr(e), flush=True)
            yield f"data: {json.dumps({'type': 'error', 'detail': str(e)})}\n\n"
            
    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",  # Important pour éviter le buffering sur Render
        },
    )

@router.get("/conversations")
def list_conversations(db: Session = Depends(get_db)):
    conversations = db.query(Conversation).order_by(Conversation.created_at.desc()).all()
    return [
        {"id": c.id, "title": c.title, "created_at": c.created_at}
        for c in conversations
    ]


@router.get("/conversations/{conversation_id}")
def get_conversation_messages(conversation_id: str, db: Session = Depends(get_db)):
    conversation = db.query(Conversation).filter(Conversation.id == conversation_id).first()
    if not conversation:
        raise HTTPException(status_code=404, detail="Conversation introuvable")
    return {
        "id": conversation.id,
        "title": conversation.title,
        "messages": [
            {"id": m.id, "role": m.role, "content": m.content, "created_at": m.created_at}
            for m in conversation.messages
        ],
    }


@router.delete("/conversations/{conversation_id}")
def delete_conversation(conversation_id: str, db: Session = Depends(get_db)):
    conversation = db.query(Conversation).filter(Conversation.id == conversation_id).first()
    if not conversation:
        raise HTTPException(status_code=404, detail="Conversation introuvable")
    db.delete(conversation)
    db.commit()
    return {"status": "deleted", "id": conversation_id}


@router.post("/ingest")
def upload_and_ingest(
    file: UploadFile = File(...),
    reset_collection: bool = False,
):
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Seuls les fichiers PDF sont acceptés")

    data_dir = Path("data")
    data_dir.mkdir(exist_ok=True)
    file_path = data_dir / file.filename

    with file_path.open("wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    chunks_count = ingest_pdf(str(file_path), reset_collection=reset_collection)
    return {"status": "indexed", "filename": file.filename, "chunks": chunks_count}