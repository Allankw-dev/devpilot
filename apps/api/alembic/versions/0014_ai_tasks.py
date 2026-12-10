"""Task history: one row per issue plan, test draft or documentation draft that was run

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-10

Adds ai_tasks (what ran, on which repository and file or issue, by whom, when, and how it went;
never the plan or draft itself). Turns row-level security on for the new table.
"""
import sqlalchemy as sa
from alembic import op

from app.db.tenancy import rls_statements

revision = '0014'
down_revision = '0013'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('ai_tasks',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('org_id', sa.Uuid(), nullable=False),
    sa.Column('user_id', sa.Uuid(), nullable=True),
    sa.Column('kind', sa.String(length=20), nullable=False),
    sa.Column('repository_id', sa.Uuid(), nullable=True),
    sa.Column('repository', sa.String(length=200), nullable=False),
    sa.Column('path', sa.String(length=1000), nullable=True),
    sa.Column('issue_id', sa.Uuid(), nullable=True),
    sa.Column('issue_number', sa.Integer(), nullable=True),
    sa.Column('status', sa.String(length=10), nullable=False),
    sa.Column('error', sa.String(length=300), nullable=True),
    sa.Column('confidence', sa.String(length=10), nullable=True),
    sa.Column('items', sa.Integer(), nullable=True),
    sa.Column('model', sa.String(length=100), nullable=True),
    sa.Column('input_tokens', sa.Integer(), nullable=False),
    sa.Column('output_tokens', sa.Integer(), nullable=False),
    sa.Column('duration_ms', sa.Integer(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("kind IN ('issue_plan', 'test_draft', 'doc_draft')", name=op.f('ck_ai_tasks_kind_valid')),
    sa.CheckConstraint("status IN ('done', 'failed')", name=op.f('ck_ai_tasks_status_valid')),
    sa.ForeignKeyConstraint(['issue_id'], ['issues.id'], name=op.f('fk_ai_tasks_issue_id_issues'), ondelete='SET NULL'),
    sa.ForeignKeyConstraint(['org_id'], ['organizations.id'], name=op.f('fk_ai_tasks_org_id_organizations'), ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['repository_id'], ['repositories.id'], name=op.f('fk_ai_tasks_repository_id_repositories'), ondelete='SET NULL'),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_ai_tasks_user_id_users'), ondelete='SET NULL'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_ai_tasks'))
    )
    op.create_index('ix_ai_tasks_org_id_created_at', 'ai_tasks', ['org_id', 'created_at'], unique=False)
    op.get_bind().exec_driver_sql("; ".join(rls_statements(only=['ai_tasks'])))


def downgrade() -> None:
    # Policies go with the table; the other tables keep theirs.
    op.drop_index('ix_ai_tasks_org_id_created_at', table_name='ai_tasks')
    op.drop_table('ai_tasks')
