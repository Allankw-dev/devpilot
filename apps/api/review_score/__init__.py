"""Measures the AI review on example changes whose bugs are known (docs/REVIEW_SCORE.md).

`python -m review_score` runs it. Kept outside `app/`, so neither the runner nor the examples,
which are faulty on purpose, are part of the Docker image."""
