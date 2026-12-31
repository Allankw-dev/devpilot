import uuid

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import aliased

from app.api.deps import AdminCtx, AnyMember, DbSession, PageSize, PageStart
from app.db.models import Membership, Team, TeamMember
from app.schemas import TeamCreate, TeamMemberAdd, TeamMemberOut, TeamOut
from app.services.audit import record_audit

router = APIRouter(prefix="/orgs/{org_id}/teams", tags=["teams"])


def _get_team(db: DbSession, org_id: uuid.UUID, team_id: uuid.UUID) -> Team:
    team = db.scalar(select(Team).where(Team.id == team_id, Team.org_id == org_id))
    if team is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Team not found")
    return team


TEAM_FACES = 6  # how many people a team in the list names; its own page of members has them all


def _first_members(db: DbSession, team_ids: list[uuid.UUID]) -> dict[uuid.UUID, list[uuid.UUID]]:
    """The first people on each of these teams, in one query however many teams there are."""
    place = (
        func.row_number()
        .over(partition_by=TeamMember.team_id, order_by=(TeamMember.created_at, TeamMember.user_id))
        .label("place")
    )
    ranked = (
        select(TeamMember.team_id, TeamMember.user_id, place)
        .where(TeamMember.team_id.in_(team_ids))
        .subquery()
    )
    member = aliased(TeamMember, ranked)
    first: dict[uuid.UUID, list[uuid.UUID]] = {}
    for team_id, user_id in db.execute(
        select(member.team_id, member.user_id)
        .where(ranked.c.place <= TEAM_FACES)
        .order_by(member.team_id, ranked.c.place)
    ):
        first.setdefault(team_id, []).append(user_id)
    return first


def _team_out(team: Team, member_count: int, member_ids: list[uuid.UUID] | None = None) -> TeamOut:
    return TeamOut(
        id=team.id,
        org_id=team.org_id,
        name=team.name,
        member_count=member_count,
        member_ids=member_ids or [],
        created_at=team.created_at,
    )


@router.get("", response_model=list[TeamOut])
def list_teams(
    ctx: AnyMember, db: DbSession, limit: PageSize = 100, offset: PageStart = 0
) -> list[TeamOut]:
    rows = db.execute(
        select(Team, func.count(TeamMember.user_id))
        .outerjoin(TeamMember, TeamMember.team_id == Team.id)
        .where(Team.org_id == ctx.org.id)
        .group_by(Team.id)
        .order_by(Team.name, Team.id)
        .limit(limit)
        .offset(offset)
    ).all()
    first = _first_members(db, [team.id for team, _ in rows])
    return [_team_out(team, count, first.get(team.id)) for team, count in rows]


@router.post("", response_model=TeamOut, status_code=status.HTTP_201_CREATED)
def create_team(body: TeamCreate, ctx: AdminCtx, db: DbSession) -> TeamOut:
    team = Team(org_id=ctx.org.id, name=body.name)
    db.add(team)
    try:
        db.flush()
        record_audit(
            db,
            org_id=ctx.org.id,
            actor_id=ctx.user.id,
            action="team.created",
            target_type="team",
            target_id=team.id,
            details={"name": team.name},
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, "A team with that name already exists"
        ) from None
    return _team_out(team, 0)


@router.delete("/{team_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_team(team_id: uuid.UUID, ctx: AdminCtx, db: DbSession) -> None:
    team = _get_team(db, ctx.org.id, team_id)
    record_audit(
        db,
        org_id=ctx.org.id,
        actor_id=ctx.user.id,
        action="team.deleted",
        target_type="team",
        target_id=team.id,
        details={"name": team.name},
    )
    db.delete(team)
    db.commit()


@router.get("/{team_id}/members", response_model=list[TeamMemberOut])
def list_team_members(
    team_id: uuid.UUID,
    ctx: AnyMember,
    db: DbSession,
    limit: PageSize = 100,
    offset: PageStart = 0,
) -> list[TeamMemberOut]:
    team = _get_team(db, ctx.org.id, team_id)
    members = db.scalars(
        select(TeamMember)
        .where(TeamMember.team_id == team.id)
        .order_by(TeamMember.created_at, TeamMember.user_id)
        .limit(limit)
        .offset(offset)
    ).unique()
    return [
        TeamMemberOut(user_id=m.user_id, email=m.user.email, display_name=m.user.display_name)
        for m in members
    ]


@router.post(
    "/{team_id}/members", response_model=TeamMemberOut, status_code=status.HTTP_201_CREATED
)
def add_team_member(
    team_id: uuid.UUID, body: TeamMemberAdd, ctx: AdminCtx, db: DbSession
) -> TeamMemberOut:
    team = _get_team(db, ctx.org.id, team_id)

    if db.get(Membership, (ctx.org.id, body.user_id)) is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, "That user is not a member of this organization"
        )
    if db.get(TeamMember, (team.id, body.user_id)) is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "That user is already on this team")

    tm = TeamMember(team_id=team.id, user_id=body.user_id)
    db.add(tm)
    record_audit(
        db,
        org_id=ctx.org.id,
        actor_id=ctx.user.id,
        action="team.member_added",
        target_type="user",
        target_id=body.user_id,
        details={"team": team.name},
    )
    db.commit()
    return TeamMemberOut(user_id=tm.user_id, email=tm.user.email, display_name=tm.user.display_name)


@router.delete("/{team_id}/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_team_member(
    team_id: uuid.UUID, user_id: uuid.UUID, ctx: AdminCtx, db: DbSession
) -> None:
    team = _get_team(db, ctx.org.id, team_id)
    tm = db.get(TeamMember, (team.id, user_id))
    if tm is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Team member not found")
    record_audit(
        db,
        org_id=ctx.org.id,
        actor_id=ctx.user.id,
        action="team.member_removed",
        target_type="user",
        target_id=user_id,
        details={"team": team.name},
    )
    db.delete(tm)
    db.commit()
