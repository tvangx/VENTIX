import json
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


def get_token() -> str:
    res = subprocess.run(
        ["gh", "auth", "token"],
        capture_output=True,
        text=True,
        check=True,
    )
    token = res.stdout.strip()
    if not token:
        raise RuntimeError("Empty token returned by gh auth token")
    return token


def gh_api(method: str, url: str, token: str, payload: dict | None = None) -> dict | list:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(
        url,
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "Content-Type": "application/json",
            "User-Agent": "ventix-ai-push-pr",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"GitHub API HTTP {e.code}: {err_body}") from e


def main() -> None:
    if len(sys.argv) != 6:
        print(
            "Usage: open_pr.py <owner/repo> <base> <head> <title> <body-file>",
            file=sys.stderr,
        )
        sys.exit(2)

    repo, base, head, title, body_file = sys.argv[1:]
    owner = repo.split("/")[0]
    body = Path(body_file).read_text(encoding="utf-8")
    token = get_token()

    q = urllib.parse.urlencode({"state": "open", "head": f"{owner}:{head}"})
    existing = gh_api("GET", f"https://api.github.com/repos/{repo}/pulls?{q}", token)
    if existing:
        pr = existing[0]
        print(
            json.dumps(
                {
                    "status": "existing",
                    "number": pr["number"],
                    "url": pr["html_url"],
                    "title": pr["title"],
                },
                ensure_ascii=False,
            )
        )
        return

    created = gh_api(
        "POST",
        f"https://api.github.com/repos/{repo}/pulls",
        token,
        {"title": title, "head": head, "base": base, "body": body},
    )
    print(
        json.dumps(
            {
                "status": "created",
                "number": created["number"],
                "url": created["html_url"],
                "title": created["title"],
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
