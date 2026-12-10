# No GitHub App key

`docker-compose.yml` mounts this folder at the key's place in the API and worker containers when
`.env` names no key file (`GITHUB_APP_PRIVATE_KEY_PATH`). Nothing reads it: the containers are told
there is no key file, and use `GITHUB_APP_PRIVATE_KEY` if it is set. Keep this folder empty apart
from this note, and never put a key here.
