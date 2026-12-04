"""Let background jobs be cancelled

Revision ID: 0010
Revises: 0009
Create Date: 2026-12-03
"""
from alembic import op


revision = '0010'
down_revision = '0009'
branch_labels = None
depends_on = None

TABLES = ('repository_indexes', 'pull_request_reviews', 'ci_analyses')
OLD = "status IN ('queued', 'running', 'ready', 'failed')"
NEW = "status IN ('queued', 'running', 'ready', 'failed', 'cancelled')"


def upgrade() -> None:
    for table in TABLES:
        name = op.f(f'ck_{table}_status_valid')
        op.drop_constraint(name, table, type_='check')
        op.create_check_constraint(name, table, NEW)


def downgrade() -> None:
    # The old constraint has no "cancelled", so cancelled jobs become failed first.
    for table in TABLES:
        op.execute(f"UPDATE {table} SET status = 'failed' WHERE status = 'cancelled'")
        name = op.f(f'ck_{table}_status_valid')
        op.drop_constraint(name, table, type_='check')
        op.create_check_constraint(name, table, OLD)
