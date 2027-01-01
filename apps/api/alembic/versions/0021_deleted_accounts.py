"""Remember for a few days that an account was deleted

Revision ID: 0021
Revises: 0020
Create Date: 2027-01-01

Adds deleted_accounts: an id without a name, so that a token that outlives its account can't make the
account again. No row-level security: like users, it is read before any organization is known.
"""
import sqlalchemy as sa
from alembic import op

revision = '0021'
down_revision = '0020'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('deleted_accounts',
    sa.Column('user_id', sa.Uuid(), nullable=False),
    sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=False),
    sa.PrimaryKeyConstraint('user_id', name=op.f('pk_deleted_accounts'))
    )


def downgrade() -> None:
    op.drop_table('deleted_accounts')
