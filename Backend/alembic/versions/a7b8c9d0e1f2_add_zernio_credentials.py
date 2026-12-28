"""add zernio credentials

Revision ID: a7b8c9d0e1f2
Revises: f6a7b8c9d0e1
Create Date: 2026-12-28
"""

from alembic import op
import sqlalchemy as sa

revision = "a7b8c9d0e1f2"
down_revision = "f6a7b8c9d0e1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if sa.inspect(op.get_bind()).has_table("zernio_credentials"):
        return
    op.create_table(
        "zernio_credentials",
        sa.Column("user_id", sa.String(36), nullable=False),
        sa.Column("api_key_cipher", sa.Text(), nullable=True),
        sa.Column("key_hint", sa.String(8), nullable=True),
        sa.Column("profile_id", sa.String(255), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id"),
    )


def downgrade() -> None:
    if sa.inspect(op.get_bind()).has_table("zernio_credentials"):
        op.drop_table("zernio_credentials")
