"""Workspaces' own AI provider keys

Revision ID: 0020
Revises: 0019
Create Date: 2026-12-13

Adds ai_keys: one encrypted key per workspace and provider. Turns row-level security on for it.
Going back down deletes the keys; workspaces then have to add them again.
"""
import sqlalchemy as sa
from alembic import op

from app.db.tenancy import rls_statements

revision = '0020'
down_revision = '0019'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('ai_keys',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('org_id', sa.Uuid(), nullable=False),
    sa.Column('provider', sa.String(length=20), nullable=False),
    sa.Column('model', sa.String(length=100), nullable=False),
    sa.Column('encrypted_key', sa.Text(), nullable=False),
    sa.Column('position', sa.Integer(), nullable=False),
    sa.Column('created_by', sa.Uuid(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("provider IN ('gemini', 'anthropic', 'groq', 'openrouter')", name=op.f('ck_ai_keys_provider_valid')),
    sa.ForeignKeyConstraint(['created_by'], ['users.id'], name=op.f('fk_ai_keys_created_by_users'), ondelete='SET NULL'),
    sa.ForeignKeyConstraint(['org_id'], ['organizations.id'], name=op.f('fk_ai_keys_org_id_organizations'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_ai_keys')),
    sa.UniqueConstraint('org_id', 'provider', name='uq_ai_keys_org_id_provider')
    )
    op.get_bind().exec_driver_sql("; ".join(rls_statements(only=['ai_keys'])))


def downgrade() -> None:
    op.drop_table('ai_keys')
