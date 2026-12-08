"""Import statements of indexed files (the dependency graph)

Revision ID: 0012
Revises: 0011
Create Date: 2026-12-08

Adds code_imports (what each indexed file imports) and indexed_files.relations_version (which
version of the extractor last read a file). Turns row-level security on for the new table.
"""
import sqlalchemy as sa
from alembic import op

from app.db.tenancy import rls_statements

revision = '0012'
down_revision = '0011'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        'indexed_files',
        sa.Column('relations_version', sa.Integer(), server_default='0', nullable=False),
    )
    op.create_table('code_imports',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('repo_id', sa.Uuid(), nullable=False),
    sa.Column('path', sa.String(length=500), nullable=False),
    sa.Column('spec', sa.String(length=300), nullable=False),
    sa.Column('names', sa.String(length=500), nullable=True),
    sa.Column('line', sa.Integer(), nullable=False),
    sa.Column('language', sa.String(length=30), nullable=False),
    sa.ForeignKeyConstraint(['repo_id'], ['repositories.id'], name=op.f('fk_code_imports_repo_id_repositories'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_code_imports'))
    )
    op.create_index('ix_code_imports_repo_id_path', 'code_imports', ['repo_id', 'path'], unique=False)
    op.get_bind().exec_driver_sql("; ".join(rls_statements(only=['code_imports'])))


def downgrade() -> None:
    # Policies go with the table; the other tables keep theirs.
    op.drop_index('ix_code_imports_repo_id_path', table_name='code_imports')
    op.drop_table('code_imports')
    op.drop_column('indexed_files', 'relations_version')
