"""Tenant isolation enforced by the database (row-level security)

Revision ID: 0011
Revises: 0010
Create Date: 2026-12-03

Turns on row-level security with one policy per organization-owned table, using the per-transaction
settings app.org_id, app.user_id and app.system (see app/db/tenancy.py). The policies only apply to
a database role that is neither a superuser nor BYPASSRLS; see docs/SECURITY.md.
"""
from alembic import op

from app.db.tenancy import rls_off_statements, rls_statements

revision = '0011'
down_revision = '0010'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.get_bind().exec_driver_sql("; ".join(rls_statements()))


def downgrade() -> None:
    op.get_bind().exec_driver_sql("; ".join(rls_off_statements()))
