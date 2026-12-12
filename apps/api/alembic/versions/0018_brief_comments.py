"""Posting the merge brief to GitHub

Revision ID: 0018
Revises: 0017
Create Date: 2026-12-13

Adds repositories.brief_comments (off by default: an admin turns it on per repository) and, on
pull_requests, the newest commit, our one comment, and since when someone has been posting it. Both
tables already have row-level security; new columns need nothing more.
"""
import sqlalchemy as sa
from alembic import op

revision = '0018'
down_revision = '0017'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        'repositories',
        sa.Column('brief_comments', sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.add_column('pull_requests', sa.Column('head_sha', sa.String(length=40), nullable=True))
    op.add_column('pull_requests', sa.Column('brief_comment_id', sa.BigInteger(), nullable=True))
    op.add_column(
        'pull_requests', sa.Column('brief_commented_at', sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column(
        'pull_requests', sa.Column('brief_claimed_at', sa.DateTime(timezone=True), nullable=True)
    )


def downgrade() -> None:
    op.drop_column('pull_requests', 'brief_claimed_at')
    op.drop_column('pull_requests', 'brief_commented_at')
    op.drop_column('pull_requests', 'brief_comment_id')
    op.drop_column('pull_requests', 'head_sha')
    op.drop_column('repositories', 'brief_comments')
