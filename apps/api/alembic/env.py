from sqlalchemy import create_engine

from alembic import context
from app.core.config import get_settings
from app.db import models  # noqa: F401  (registers tables on Base.metadata)
from app.db.session import Base

target_metadata = Base.metadata


def run_migrations_offline() -> None:
    context.configure(
        url=get_settings().database_url,
        target_metadata=target_metadata,
        literal_binds=True,
        compare_type=True,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    # no statement timeout here (a migration may run long); values stay out of error messages
    engine = create_engine(get_settings().database_url, hide_parameters=True)
    with engine.connect() as connection:
        if connection.dialect.name == "postgresql":
            # Migrations act across organizations. Without this, FORCE ROW LEVEL SECURITY would
            # make a data migration see no rows. (Session-level, on this migration connection only.)
            connection.exec_driver_sql("SELECT set_config('app.system', 'on', false)")
            connection.commit()
        context.configure(connection=connection, target_metadata=target_metadata, compare_type=True)
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
