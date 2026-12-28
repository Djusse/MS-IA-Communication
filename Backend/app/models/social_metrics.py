"""Derniers résultats connus d'une publication (vues, mentions J'aime…)."""

from sqlalchemy import BigInteger, Column, DateTime, ForeignKey, String, Text

from app.models.base import Base


class SocialPostMetrics(Base):
    """Une ligne par publication en ligne, remplacée à chaque relevé.

    Un chiffre à ``NULL`` n'est pas fourni par le réseau : ce n'est pas un zéro.
    """

    __tablename__ = "social_post_metrics"

    post_id = Column(
        String(36), ForeignKey("social_posts.id", ondelete="CASCADE"), primary_key=True
    )
    views = Column(BigInteger, nullable=True)
    # LinkedIn compte des affichages pour un message, qui n'a pas de « vues ».
    impressions = Column(BigInteger, nullable=True)
    likes = Column(BigInteger, nullable=True)
    comments = Column(BigInteger, nullable=True)
    shares = Column(BigInteger, nullable=True)
    # Pourquoi le dernier relevé n'a rien donné.
    note = Column(Text, nullable=True)
    synced_at = Column(DateTime, nullable=True)
