"""Invitations: join a workspace by email

Revision ID: 0016
Revises: 0015
Create Date: 2026-12-11

Adds invitations (email, role, the SHA-256 of the link's secret, who invited, when it expires and
whether it was accepted or revoked). At most one pending invitation per workspace and email.
Turns row-level security on for the new table.
"""
import sqlalchemy as sa
from alembic import op

from app.db.tenancy import rls_statements

revision = '0016'
down_revision = '0015'
branch_labels = None
depends_on = None

PENDING = "accepted_at IS NULL AND revoked_at IS NULL"


def upgrade() -> None:
    op.create_table('invitations',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('org_id', sa.Uuid(), nullable=False),
    sa.Column('email', sa.String(length=320), nullable=False),
    sa.Column('role', sa.String(length=16), nullable=False),
    sa.Column('token_hash', sa.String(length=64), nullable=False),
    sa.Column('invited_by', sa.Uuid(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('accepted_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('accepted_by', sa.Uuid(), nullable=True),
    sa.Column('revoked_at', sa.DateTime(timezone=True), nullable=True),
    sa.CheckConstraint("role IN ('viewer', 'member', 'admin', 'owner')", name=op.f('ck_invitations_role_valid')),
    sa.ForeignKeyConstraint(['accepted_by'], ['users.id'], name=op.f('fk_invitations_accepted_by_users'), ondelete='SET NULL'),
    sa.ForeignKeyConstraint(['invited_by'], ['users.id'], name=op.f('fk_invitations_invited_by_users'), ondelete='SET NULL'),
    sa.ForeignKeyConstraint(['org_id'], ['organizations.id'], name=op.f('fk_invitations_org_id_organizations'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_invitations')),
    sa.UniqueConstraint('token_hash', name=op.f('uq_invitations_token_hash'))
    )
    op.create_index(op.f('ix_invitations_org_id'), 'invitations', ['org_id'], unique=False)
    op.create_index('uq_invitations_pending_email', 'invitations', ['org_id', 'email'], unique=True,
                    postgresql_where=sa.text(PENDING), sqlite_where=sa.text(PENDING))
    op.get_bind().exec_driver_sql("; ".join(rls_statements(only=['invitations'])))


def downgrade() -> None:
    # Policies and indexes go with the table; the other tables keep theirs.
    op.drop_table('invitations')
