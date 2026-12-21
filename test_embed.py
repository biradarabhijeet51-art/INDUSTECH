
from app import app
from database import db
from models import Worker
from indusconnect.embedding import get_model, embed_single

with app.app_context():
    w = Worker.query.first()
    if w:
        print('Worker found:', w.name)
        vec = embed_single('Test profile 123 CNC Operator')
        if vec is not None:
            w.set_embedding(vec)
            w.profile_text = 'Test profile 123 CNC Operator'
            db.session.commit()
            print('Saved embedding of size:', len(w.get_embedding()))
