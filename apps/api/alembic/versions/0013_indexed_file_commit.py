"""The commit each indexed file was read at

Revision ID: 0013
Revises: 0012
Create Date: 2026-12-09

Adds indexed_files.commit_sha, so Ask and search can link a citation to the exact commit its lines
came from instead of the default branch, whose lines move. Files of an index whose last run finished
get that run's commit; after a failed or cancelled run some files may already be newer than the
index's commit, so those are left empty and get one when the next run finishes. No new table, so no
row-level-security change.
"""
import sqlalchemy as sa
from alembic import op

revision = '0013'
down_revision = '0012'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('indexed_files', sa.Column('commit_sha', sa.String(length=40), nullable=True))
    # Migrations run with app.system on (alembic/env.py), so this reaches every organization's rows.
    op.execute(
        "UPDATE indexed_files AS f SET commit_sha = i.commit_sha "
        "FROM repository_indexes AS i "
        "WHERE i.repo_id = f.repo_id AND i.status = 'ready' AND i.commit_sha IS NOT NULL"
    )


def downgrade() -> None:
    op.drop_column('indexed_files', 'commit_sha')
