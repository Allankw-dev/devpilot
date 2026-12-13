"""A dependency map that does not need AI search

Revision ID: 0019
Revises: 0018
Create Date: 2026-12-13

Adds mapped_files (the files of a repository's dependency map) and, on repository_indexes, the
commit and time of the map, its file count, and the status "mapped" (only the map was built).
Existing indexes keep their graph: their indexed files become the map. Only a finished index gets a
map time; after a failed or cancelled run nobody knows whether every file is there, so those get
one when the next run builds the map. Turns row-level security on for the new table.
"""
import sqlalchemy as sa
from alembic import op

from app.db.tenancy import rls_statements

revision = '0019'
down_revision = '0018'
branch_labels = None
depends_on = None

OLD = "status IN ('queued', 'running', 'ready', 'failed', 'cancelled')"
NEW = "status IN ('queued', 'running', 'ready', 'mapped', 'failed', 'cancelled')"


def _allow(statuses: str) -> None:
    name = op.f('ck_repository_indexes_status_valid')
    op.drop_constraint(name, 'repository_indexes', type_='check')
    op.create_check_constraint(name, 'repository_indexes', statuses)


def upgrade() -> None:
    op.create_table('mapped_files',
    sa.Column('repo_id', sa.Uuid(), nullable=False),
    sa.Column('path', sa.String(length=500), nullable=False),
    sa.ForeignKeyConstraint(['repo_id'], ['repositories.id'], name=op.f('fk_mapped_files_repo_id_repositories'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('repo_id', 'path', name=op.f('pk_mapped_files'))
    )
    op.add_column('repository_indexes', sa.Column('map_commit_sha', sa.String(length=40), nullable=True))
    op.add_column('repository_indexes', sa.Column('mapped_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('repository_indexes', sa.Column('files_mapped', sa.Integer(), server_default='0', nullable=False))
    _allow(NEW)

    # Migrations run with app.system on (alembic/env.py), so this reaches every organization's rows.
    op.execute("INSERT INTO mapped_files (repo_id, path) SELECT repo_id, path FROM indexed_files")
    op.execute(
        "UPDATE repository_indexes AS i SET map_commit_sha = i.commit_sha, "
        "files_mapped = (SELECT count(*) FROM mapped_files AS m WHERE m.repo_id = i.repo_id), "
        "mapped_at = CASE WHEN i.status = 'ready' THEN COALESCE(i.finished_at, now()) END"
    )
    op.get_bind().exec_driver_sql("; ".join(rls_statements(only=['mapped_files'])))


def downgrade() -> None:
    # The old constraint has no "mapped"; "failed" makes the app offer to index those again.
    op.execute("UPDATE repository_indexes SET status = 'failed' WHERE status = 'mapped'")
    _allow(OLD)
    op.drop_column('repository_indexes', 'files_mapped')
    op.drop_column('repository_indexes', 'mapped_at')
    op.drop_column('repository_indexes', 'map_commit_sha')
    op.drop_table('mapped_files')
