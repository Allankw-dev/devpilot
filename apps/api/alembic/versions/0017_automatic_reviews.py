"""Automatic pull request reviews

Revision ID: 0017
Revises: 0016
Create Date: 2026-12-11

Adds repositories.auto_review (off by default: an admin turns it on per repository) and
pull_request_reviews.automatic (the review was started by a GitHub event, not a person). Both
tables already have row-level security; new columns need nothing more.
"""
import sqlalchemy as sa
from alembic import op

revision = '0017'
down_revision = '0016'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        'repositories',
        sa.Column('auto_review', sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.add_column(
        'pull_request_reviews',
        sa.Column('automatic', sa.Boolean(), server_default=sa.false(), nullable=False),
    )


def downgrade() -> None:
    op.drop_column('pull_request_reviews', 'automatic')
    op.drop_column('repositories', 'auto_review')
