"""Indexing one repository: map its imports, then chunk and embed it for AI search.

Design points worth knowing:

- Incremental. Each file's content hash is remembered, so an unchanged file is never chunked or
  embedded again. Only changed files cost embedding tokens.
- Resumable. Progress is committed in batches. If a run is interrupted (rate limit, crash,
  timeout), the next run skips everything already stored.
- One owner at a time. A run is claimed with an atomic UPDATE on (repo, run id), so a duplicate
  or stale job delivery does nothing, and a dead worker's run can be taken over.
- Nothing from the repository is executed. The snapshot is streamed and read in memory only;
  links, devices and odd paths are ignored; sizes are capped before anything is decompressed.
- The dependency map comes first and needs no AI. Every file's imports are read
  (`relationships.py`) and saved in one transaction before the provider is contacted, so a missing
  key, a spent quota or a rate limit leaves a complete map. AI search then reads the same commit
  in a second pass, at the price of one more download.
- Credentials never go to the AI provider: files that usually hold them are skipped, and any
  chunk that looks like a credential is dropped before embedding.
"""

import hashlib
import logging
import tarfile
import time
import uuid
import zlib
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, cast

from sqlalchemy import CursorResult, delete, func, insert, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.db.models import (
    EMBEDDING_COLUMN_DIMENSIONS,
    CodeChunk,
    CodeImport,
    GithubInstallation,
    IndexedFile,
    MappedFile,
    Repository,
    RepositoryIndex,
)
from app.services.github.client import GitHubClient, GitHubError, GitHubRateLimited
from app.services.indexing.chunker import Chunk, chunk_file, embedding_text
from app.services.indexing.filters import FileRules, clean_path
from app.services.indexing.languages import language_of
from app.services.indexing.relationships import extract_imports, names_column
from app.services.indexing.secretscan import SECRETSCAN_VERSION, contains_secret, secret_lines
from app.services.job_control import JobCancelled, ensure_owned
from app.services.job_scope import act_for, org_of_repository
from app.services.llm import CallContext, LLMError, LLMNotConfigured
from app.services.llm.errors import (
    LLMAuthError,
    LLMBadRequest,
    LLMBlocked,
    LLMInvalidOutput,
    LLMNotSupported,
    LLMQuotaExhausted,
    LLMRateLimited,
    LLMTimeout,
    LLMUnavailable,
)
from app.services.llm.workspace import LLMGetter

logger = logging.getLogger(__name__)

STALE_RUNNING = timedelta(minutes=10)  # no heartbeat for this long: the worker died
STALE_QUEUED = timedelta(minutes=30)  # queued this long: the job message was probably lost
FLUSH_CHUNKS = 64  # embed and save once this many chunks are waiting...
FLUSH_FILES = 25  # ...or this many files
CHUNKER_VERSION = 1  # bump to force every file to be re-chunked
DELETE_BATCH = 500


class IndexFailed(Exception):
    """Won't succeed by retrying. The message is safe to show to users."""


class TransientIndexError(Exception):
    """Worth trying again later (rate limit, outage). Progress so far is kept."""


@dataclass(frozen=True)
class IndexLimits:
    max_file_bytes: int
    max_files: int
    max_chunks: int
    max_archive_bytes: int
    max_unpacked_bytes: int
    max_runtime_seconds: int
    extra_excludes: tuple[str, ...]

    @classmethod
    def from_settings(cls, s: Settings) -> "IndexLimits":
        archive = s.index_max_archive_mb * 1024 * 1024
        return cls(
            max_file_bytes=s.index_max_file_bytes,
            max_files=s.index_max_files,
            max_chunks=s.index_max_chunks,
            max_archive_bytes=archive,
            max_unpacked_bytes=archive * 6,  # source compresses about 4-6x; this stops bombs
            max_runtime_seconds=s.index_max_runtime_seconds,
            extra_excludes=tuple(s.index_exclude),
        )


# ---------- claiming and status (shared by the API and the worker) ----------


def request_index(
    db: Session,
    repo_id: uuid.UUID,
    user_id: uuid.UUID | None,
    *,
    audit: Callable[[], None] | None = None,
) -> uuid.UUID | None:
    """Reserve an index run for a repository. Returns its run id, or None if one is already
    active (queued recently or running with a live heartbeat). `audit` runs only when the run is
    reserved, inside the same transaction, so the audit row and the reservation commit together."""
    now = datetime.now(UTC)
    run_id = uuid.uuid4()
    if db.get(RepositoryIndex, repo_id) is None:
        db.add(
            RepositoryIndex(
                repo_id=repo_id,
                status="queued",
                run_id=run_id,
                requested_by=user_id,
                queued_at=now,
            )
        )
        if audit is not None:
            audit()
        try:
            db.commit()
            return run_id
        except IntegrityError:  # someone else just created it
            db.rollback()
            return None
    result = cast(
        CursorResult[Any],
        db.execute(
            update(RepositoryIndex)
            .where(
                RepositoryIndex.repo_id == repo_id,
                or_(
                    RepositoryIndex.status.in_(("ready", "mapped", "failed", "cancelled")),
                    (RepositoryIndex.status == "queued")
                    & (RepositoryIndex.queued_at < now - STALE_QUEUED),
                    (RepositoryIndex.status == "running")
                    & (RepositoryIndex.heartbeat_at < now - STALE_RUNNING),
                ),
            )
            .values(
                status="queued",
                run_id=run_id,
                requested_by=user_id,
                queued_at=now,
                error=None,
                finished_at=None,
            )
            .execution_options(synchronize_session=False)
        ),
    )
    reserved = result.rowcount == 1
    if reserved and audit is not None:
        audit()
    db.commit()
    return run_id if reserved else None


def claim_index(db: Session, repo_id: uuid.UUID, run_id: uuid.UUID) -> bool:
    """Become the owner of this run. False for duplicate deliveries and superseded runs."""
    now = datetime.now(UTC)
    result = cast(
        CursorResult[Any],
        db.execute(
            update(RepositoryIndex)
            .where(
                RepositoryIndex.repo_id == repo_id,
                RepositoryIndex.run_id == run_id,
                or_(
                    RepositoryIndex.status == "queued",
                    (RepositoryIndex.status == "running")
                    & (RepositoryIndex.heartbeat_at < now - STALE_RUNNING),
                ),
            )
            .values(status="running", started_at=now, heartbeat_at=now, error=None)
            .execution_options(synchronize_session=False)
        ),
    )
    db.commit()
    return result.rowcount == 1


def _finish(
    db: Session, repo_id: uuid.UUID, run_id: uuid.UUID, status: str, error: str | None
) -> None:
    db.execute(
        update(RepositoryIndex)
        .where(
            RepositoryIndex.repo_id == repo_id,
            RepositoryIndex.run_id == run_id,
            RepositoryIndex.status.in_(("queued", "running")),  # never undo a cancel or a result
        )
        .values(
            status=status,
            error=error[:500] if error else None,
            finished_at=datetime.now(UTC) if status == "failed" else None,
            heartbeat_at=datetime.now(UTC),
        )
        .execution_options(synchronize_session=False)
    )
    db.commit()


def abort_request(db: Session, repo_id: uuid.UUID, run_id: uuid.UUID, message: str) -> None:
    """For callers that reserved a run but couldn't queue it (e.g. Redis was unreachable)."""
    _finish(db, repo_id, run_id, "failed", message)


# ---------- turning exceptions into retry / give-up decisions ----------

NO_EMBEDDINGS = (
    "Embeddings are not configured. AI search needs a Gemini key, and GEMINI_EMBEDDING_MODEL "
    "on the server."
)


def classify(exc: Exception) -> TransientIndexError | IndexFailed | None:
    if isinstance(exc, LLMQuotaExhausted):  # waiting minutes won't help: say so, don't retry
        return IndexFailed(exc.user_message())
    if isinstance(exc, LLMRateLimited):
        return TransientIndexError("The AI provider is rate limiting requests.")
    if isinstance(exc, LLMTimeout | LLMUnavailable):
        return TransientIndexError("The AI provider is slow or unavailable.")
    if isinstance(exc, LLMNotConfigured):
        return IndexFailed(str(exc))
    if isinstance(exc, LLMNotSupported):
        return IndexFailed(NO_EMBEDDINGS)
    if isinstance(exc, LLMAuthError):
        return IndexFailed("The AI provider rejected the API key, or the key can't use the model.")
    if isinstance(exc, LLMInvalidOutput):  # our own message, safe to show
        return IndexFailed(f"The embedding model returned unusable data: {exc}")
    if isinstance(exc, LLMBadRequest | LLMBlocked):
        return IndexFailed(
            f"The embedding request was rejected ({exc.code}). Check GEMINI_EMBEDDING_MODEL."
        )
    if isinstance(exc, LLMError):
        return IndexFailed(f"AI error ({exc.code})")
    if isinstance(exc, GitHubRateLimited):
        return TransientIndexError("GitHub rate limit reached.")
    if isinstance(exc, GitHubError):
        if exc.status is None or exc.status >= 500:
            return TransientIndexError("GitHub is unreachable or failing.")
        if exc.status in (401, 403, 404, 410, 451):
            return IndexFailed(
                "GitHub denied access to this repository. Check the app's permissions "
                "(Contents: read) and that the repository is still shared with it."
            )
        if exc.status == 413:
            return IndexFailed(
                "The repository is larger than the allowed size. Exclude large folders with "
                "INDEX_EXCLUDE or raise INDEX_MAX_ARCHIVE_MB."
            )
        return IndexFailed(f"GitHub error ({exc.status}).")
    if isinstance(exc, tarfile.TarError | EOFError | zlib.error):
        return TransientIndexError("The repository download was interrupted or corrupted.")
    return None


# ---------- the run ----------


@dataclass
class _Pending:
    path: str
    content_hash: str
    language: str | None
    chunks: list[Chunk]
    skipped: int  # chunks dropped because they looked like credentials


class _Snapshot:
    """The indexable text files of one commit, streamed from GitHub and read in memory only:
    (path, bytes, text) for each. `skipped` counts the files left out so far."""

    def __init__(
        self,
        github: GitHubClient,
        installation_id: int,
        full_name: str,
        sha: str,
        limits: IndexLimits,
    ) -> None:
        self._github = github
        self._where = (installation_id, full_name, sha)
        self._limits = limits
        self.skipped = 0

    def __iter__(self) -> Iterator[tuple[str, bytes, str]]:
        limits = self._limits
        rules = FileRules(limits.max_file_bytes, limits.extra_excludes)
        seen: set[str] = set()
        unpacked = 0
        with (
            self._github.installation_archive(
                *self._where, max_bytes=limits.max_archive_bytes
            ) as stream,
            tarfile.open(fileobj=stream, mode="r|gz") as tar,
        ):
            for member in tar:
                if not member.isreg():  # directories, links, devices: never followed
                    continue
                unpacked += member.size
                if unpacked > limits.max_unpacked_bytes:
                    raise IndexFailed(
                        "The repository is larger than the allowed size once unpacked. "
                        "Exclude large folders with INDEX_EXCLUDE."
                    )
                _, _, inner = member.name.partition("/")  # drop "<owner>-<repo>-<sha>/"
                path = clean_path(inner)
                if path is None or rules.skip_reason(path, member.size) is not None:
                    self.skipped += 1
                    continue
                handle = tar.extractfile(member)
                data = handle.read(limits.max_file_bytes + 1) if handle else b""
                text = _decode(data)
                if text is None:
                    self.skipped += 1
                    continue
                if len(seen) >= limits.max_files:
                    raise IndexFailed(
                        f"The repository has more than {limits.max_files} indexable files. "
                        "Exclude folders with INDEX_EXCLUDE or raise INDEX_MAX_FILES."
                    )
                seen.add(path)
                yield path, data, text


def _utc(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)  # SQLite returns naive times


def _map_is_current(index: RepositoryIndex, sha: str | None) -> bool:
    """True when this same request already built the map of this commit and is being retried.
    A new request always builds it again, so a better import reader reaches every repository."""
    if index.mapped_at is None or index.queued_at is None or index.map_commit_sha != sha:
        return False
    return _utc(index.mapped_at) >= _utc(index.queued_at)


def _build_map(
    db: Session,
    index: RepositoryIndex,
    sha: str | None,
    files: _Snapshot | None,
    still_ours: Callable[..., None],
) -> None:
    """Read every file's imports and swap the whole map for the new one in one transaction: a
    reader sees the old map or the new one, and a failure keeps the old one. `files` is None for
    an empty repository."""
    repo_id = index.repo_id
    imports: dict[str, list[dict[str, Any]]] = {}  # by path, so a path named twice counts once
    for path, _, text in files or ():
        language = language_of(path)
        imports[path] = [
            {
                "repo_id": repo_id,
                "path": path,
                "spec": i.spec,
                "names": names_column(i.names),
                "line": i.line,
                "language": language,
            }
            for i in extract_imports(text, language)
        ]
    rows = [row for found in imports.values() for row in found]
    still_ours(lock=True)  # held until the commit below: a cancel can't land in between
    db.execute(delete(CodeImport).where(CodeImport.repo_id == repo_id))
    db.execute(delete(MappedFile).where(MappedFile.repo_id == repo_id))
    if imports:
        db.execute(insert(MappedFile), [{"repo_id": repo_id, "path": p} for p in imports])
    if rows:
        db.execute(insert(CodeImport), rows)
    index.map_commit_sha = sha
    index.mapped_at = index.heartbeat_at = datetime.now(UTC)
    index.files_mapped = len(imports)
    index.files_skipped = files.skipped if files else 0
    db.commit()


def run_index(
    factory: sessionmaker[Session],
    github: GitHubClient,
    get_llm: LLMGetter,
    settings: Settings,
    repo_id: uuid.UUID,
    run_id: uuid.UUID,
    *,
    map_only: str | None = None,
    final_attempt: bool = True,
    clock: Callable[[], float] = time.monotonic,
) -> str:
    """Run one index job. Returns "ready", "mapped" (see `map_only`), "failed", "cancelled"
    (cancelled while running), "skipped" (not ours, cancelled before it started, or already done)
    or "busy" (this run is marked running by a worker that may be dead; try again after the
    heartbeat goes stale).

    `map_only` is the reason, shown to people, why only the dependency map is wanted: the AI
    provider is then never contacted and an earlier AI search index stays as it is.

    A transient problem leaves the run queued and raises TransientIndexError so the job queue
    can retry later, unless `final_attempt` is set, in which case it is recorded as failed.
    """
    with factory() as db:
        if not claim_index(db, repo_id, run_id):
            current = db.get(RepositoryIndex, repo_id)
            if current and current.run_id == run_id and current.status == "running":
                return "busy"
            return "skipped"
        try:
            act_for(db, org_of_repository(db, repo_id))  # see app.services.job_scope
            _index(db, github, get_llm, settings, repo_id, run_id, map_only, clock)
            return "ready" if map_only is None else "mapped"
        except JobCancelled:
            db.rollback()
            logger.info("Indexing of repository %s was cancelled", repo_id)
            return "cancelled"
        except Exception as exc:
            db.rollback()
            return _record_failure(db, repo_id, run_id, exc, final_attempt)


def _record_failure(
    db: Session, repo_id: uuid.UUID, run_id: uuid.UUID, exc: Exception, final_attempt: bool
) -> str:
    """Save why the run stopped, in words for people. Raises TransientIndexError when the job
    queue should try again."""
    problem = exc if isinstance(exc, IndexFailed | TransientIndexError) else classify(exc)
    if problem is None:
        logger.error("Indexing crashed for repository %s", repo_id, exc_info=exc)
        problem = IndexFailed("Unexpected error while indexing. See the server logs.")
    if not isinstance(problem, TransientIndexError):
        logger.warning("Indexing failed for repository %s: %s", repo_id, problem)
        _finish(db, repo_id, run_id, "failed", str(problem))
        return "failed"
    if final_attempt:
        _finish(db, repo_id, run_id, "failed", f"{problem} Click Re-index to continue.")
        return "failed"
    _finish(db, repo_id, run_id, "queued", f"{problem} Retrying automatically.")
    raise problem from exc


def _index(
    db: Session,
    github: GitHubClient,
    get_llm: LLMGetter,
    settings: Settings,
    repo_id: uuid.UUID,
    run_id: uuid.UUID,
    map_only: str | None,
    clock: Callable[[], float],
) -> None:
    started = clock()

    def still_ours(*, lock: bool = False) -> None:
        """Stop (JobCancelled) if this job was cancelled while we were working."""
        ensure_owned(db, RepositoryIndex, RepositoryIndex.repo_id, repo_id, run_id, lock=lock)

    limits = IndexLimits.from_settings(settings)

    repo = db.get(Repository, repo_id)
    index = db.get(RepositoryIndex, repo_id)
    if repo is None or index is None:
        raise IndexFailed("This repository is no longer connected.")
    installation = db.get(GithubInstallation, repo.installation_id)
    if installation is None or installation.suspended_at is not None:
        raise IndexFailed("The GitHub installation is missing or suspended.")
    if not repo.default_branch:
        raise IndexFailed("This repository has no default branch yet.")

    iid = installation.installation_id
    sha = github.installation_head_sha(iid, repo.full_name, repo.default_branch)

    def snapshot(commit: str) -> _Snapshot:
        return _Snapshot(github, iid, repo.full_name, commit, limits)

    # The dependency map first: it needs no AI, so a missing key, a spent quota or a rate limit
    # further down leaves it complete.
    if not _map_is_current(index, sha):
        _build_map(db, index, sha, snapshot(sha) if sha else None, still_ours)
    if map_only is not None:
        still_ours(lock=True)  # held until the commit: a cancel can't land in between
        index.status = "mapped"
        index.error = map_only[:500]
        index.finished_at = index.heartbeat_at = datetime.now(UTC)
        db.commit()
        return

    if settings.embedding_dimensions != EMBEDDING_COLUMN_DIMENSIONS:
        raise IndexFailed(
            f"EMBEDDING_DIMENSIONS must be {EMBEDDING_COLUMN_DIMENSIONS} to match the database."
        )
    llm = get_llm(db, installation.org_id)
    model = llm.embedding_model
    if model is None:
        raise IndexFailed(NO_EMBEDDINGS)
    ctx = CallContext(feature="indexing", org_id=installation.org_id, user_id=index.requested_by)

    stored = {
        f.path: f for f in db.scalars(select(IndexedFile).where(IndexedFile.repo_id == repo_id))
    }
    if sha is None:  # empty repository
        still_ours()
        _remove_paths(db, repo_id, set(stored))
        still_ours(lock=True)  # held until _complete commits: a cancel can't land in between
        _complete(db, index, None, model, files=0, skipped=0)
        return

    # Vectors from a different model can't be compared with new ones, so redo everything.
    reuse = {p: f for p, f in stored.items()} if index.embedding_model in (None, model) else {}

    seen: set[str] = set()
    pending: list[_Pending] = []
    pending_chunks = 0
    running_chunks = 0

    def flush() -> None:
        nonlocal pending, pending_chunks
        if not pending:
            return
        still_ours()  # before spending embedding tokens
        texts = [embedding_text(f.path, c) for f in pending for c in f.chunks]
        vectors = llm.embed(texts, "document", ctx).vectors if texts else []
        if any(len(v) != EMBEDDING_COLUMN_DIMENSIONS for v in vectors):
            raise IndexFailed(
                f"The embedding model returns the wrong vector size (need "
                f"{EMBEDDING_COLUMN_DIMENSIONS}). Check GEMINI_EMBEDDING_MODEL."
            )
        still_ours()  # cancelled while the model was working: drop this batch
        vec = iter(vectors)
        for f in pending:
            db.execute(
                delete(CodeChunk).where(CodeChunk.repo_id == repo_id, CodeChunk.path == f.path)
            )
            db.add_all(
                CodeChunk(
                    repo_id=repo_id,
                    path=f.path,
                    start_line=c.start_line,
                    end_line=c.end_line,
                    language=f.language,
                    symbol=c.symbol,
                    content=c.text,
                    embedding=next(vec),
                )
                for c in f.chunks
            )
            db.merge(
                IndexedFile(
                    repo_id=repo_id,
                    path=f.path,
                    content_hash=f.content_hash,
                    chunk_count=len(f.chunks),
                    chunks_skipped=f.skipped,
                    commit_sha=sha,
                )
            )
        index.files_indexed = len(seen)
        index.chunks_total = running_chunks
        index.heartbeat_at = datetime.now(UTC)
        db.commit()  # progress is durable from here on
        pending, pending_chunks = [], 0

    files = snapshot(sha)
    for path, data, text in files:
        seen.add(path)

        # Read as one text, so a private key is caught whole even when the chunker splits it. For a
        # file with such lines the check's version is part of the digest: when the check improves,
        # the file is read again, not reused as stored.
        hidden = secret_lines(text.splitlines())
        version = f"{CHUNKER_VERSION}\n"
        if hidden:
            version += f"secretscan {SECRETSCAN_VERSION}\n"
        digest = hashlib.sha256(version.encode() + data).hexdigest()
        known = reuse.get(path)
        if known is not None and known.content_hash == digest:
            running_chunks += known.chunk_count
            continue

        language = language_of(path)
        chunks = chunk_file(text, language)
        kept = [
            c
            for c in chunks
            if not contains_secret(c.text)
            and not any(i in hidden for i in range(c.start_line - 1, c.end_line))
        ]
        running_chunks += len(kept)
        if running_chunks > limits.max_chunks:
            raise IndexFailed(
                f"The repository would need more than {limits.max_chunks} chunks. "
                "Exclude folders with INDEX_EXCLUDE or raise INDEX_MAX_CHUNKS."
            )
        pending.append(_Pending(path, digest, language, kept, len(chunks) - len(kept)))
        pending_chunks += len(kept)
        if pending_chunks >= FLUSH_CHUNKS or len(pending) >= FLUSH_FILES:
            flush()
        if clock() - started > limits.max_runtime_seconds:
            flush()
            raise TransientIndexError("Indexing is taking long; it will continue.")
    flush()

    still_ours()
    _remove_paths(db, repo_id, set(stored) - seen)
    still_ours(lock=True)  # held until _complete commits: a cancel can't land in between
    _complete(db, index, sha, model, files=len(seen), skipped=files.skipped)


def _decode(data: bytes) -> str | None:
    if b"\x00" in data:  # binary
        return None
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return None


def _remove_paths(db: Session, repo_id: uuid.UUID, paths: set[str]) -> None:
    listed = sorted(paths)
    for i in range(0, len(listed), DELETE_BATCH):
        batch = listed[i : i + DELETE_BATCH]
        db.execute(delete(CodeChunk).where(CodeChunk.repo_id == repo_id, CodeChunk.path.in_(batch)))
        db.execute(
            delete(IndexedFile).where(IndexedFile.repo_id == repo_id, IndexedFile.path.in_(batch))
        )
    db.commit()


def _complete(
    db: Session,
    index: RepositoryIndex,
    sha: str | None,
    model: str,
    *,
    files: int,
    skipped: int,
) -> None:
    index.status = "ready"
    index.commit_sha = sha
    # Every file now has the text it has at `sha` (unchanged files were only skipped), so they all
    # point at it. Until now an unchanged file kept the older commit, which shows the same lines.
    db.execute(
        update(IndexedFile).where(IndexedFile.repo_id == index.repo_id).values(commit_sha=sha)
    )
    index.embedding_model = model
    index.files_indexed = files
    index.files_skipped = skipped
    index.chunks_total = (
        db.scalar(
            select(func.count()).select_from(CodeChunk).where(CodeChunk.repo_id == index.repo_id)
        )
        or 0
    )
    index.chunks_skipped = int(
        db.scalar(
            select(func.coalesce(func.sum(IndexedFile.chunks_skipped), 0)).where(
                IndexedFile.repo_id == index.repo_id
            )
        )
        or 0
    )
    index.finished_at = datetime.now(UTC)
    index.heartbeat_at = datetime.now(UTC)
    index.error = None
    db.commit()
