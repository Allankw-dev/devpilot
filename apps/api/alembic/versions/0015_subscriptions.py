"""Subscriptions: one row per workspace that has subscribed through Paddle

Revision ID: 0015
Revises: 0014
Create Date: 2026-12-10

Adds subscriptions (plan, status, billing period and Paddle ids; never card details). Turns
row-level security on for the new table.
"""
import sqlalchemy as sa
from alembic import op

from app.db.tenancy import rls_statements

revision = '0015'
down_revision = '0014'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('subscriptions',
    sa.Column('org_id', sa.Uuid(), nullable=False),
    sa.Column('provider', sa.String(length=20), nullable=False),
    sa.Column('customer_id', sa.String(length=64), nullable=False),
    sa.Column('subscription_id', sa.String(length=64), nullable=False),
    sa.Column('plan', sa.String(length=20), nullable=False),
    sa.Column('interval', sa.String(length=10), nullable=False),
    sa.Column('status', sa.String(length=20), nullable=False),
    sa.Column('current_period_ends_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('cancel_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('event_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("plan IN ('starter', 'team')", name=op.f('ck_subscriptions_plan_valid')),
    sa.CheckConstraint("interval IN ('month', 'year')", name=op.f('ck_subscriptions_interval_valid')),
    sa.ForeignKeyConstraint(['org_id'], ['organizations.id'], name=op.f('fk_subscriptions_org_id_organizations'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('org_id', name=op.f('pk_subscriptions')),
    sa.UniqueConstraint('subscription_id', name=op.f('uq_subscriptions_subscription_id'))
    )
    op.get_bind().exec_driver_sql("; ".join(rls_statements(only=['subscriptions'])))


def downgrade() -> None:
    # Policies go with the table; the other tables keep theirs.
    op.drop_table('subscriptions')
