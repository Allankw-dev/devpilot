"""Adding someone to a workspace the way the product does it: an admin invites, they accept."""

from typing import Any

from fastapi.testclient import TestClient

from tests.conftest import Person

API = "/api/v1"


def invite(
    client: TestClient, org_id: Any, email: str, role: str, admin_headers: dict[str, str]
) -> Any:
    return client.post(
        f"{API}/orgs/{org_id}/invitations",
        json={"email": email, "role": role},
        headers=admin_headers,
    )


def token_of(invite_response: Any) -> str:
    link: str = invite_response.json()["link"]
    return link.split("#", 1)[1]


def accept(client: TestClient, token: str, who: Person) -> Any:
    return client.post(f"{API}/invitations/accept", json={"token": token}, headers=who.headers)


def join(
    client: TestClient, org_id: Any, who: Person, role: str, admin_headers: dict[str, str]
) -> Any:
    """Invite `who` and accept as them. Returns the refused invitation's response if inviting
    fails (403, 409, 402...), otherwise the acceptance's (200)."""
    sent = invite(client, org_id, who.email, role, admin_headers)
    if sent.status_code != 201:
        return sent
    return accept(client, token_of(sent), who)
