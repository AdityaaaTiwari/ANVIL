# Step 1 of the agent PR study (docs/agent-pr-study.md): list merged PRs by AI coding-agent GitHub Apps. Needs `gh` signed in.
import json, subprocess, time
BOTS = ["copilot-swe-agent", "devin-ai-integration", "google-labs-jules", "cursor", "claude"]
WINDOW = "2026-11-01..2026-11-30"
def gh(args):
    for a in range(6):
        p = subprocess.run(["gh", "api"] + args, capture_output=True, text=True)
        if p.returncode == 0: return json.loads(p.stdout)
        time.sleep(20 * (a + 1))
    return None
items = {}
for bot in BOTS:
    got = []
    for page in range(1, 11):
        r = gh(["-X", "GET", "search/issues", "-f", f"q=is:pr is:merged author:app/{bot} merged:{WINDOW}", "-f", "per_page=100", "-f", f"page={page}", "-f", "sort=created", "-f", "order=asc"])
        time.sleep(2.2)
        if not r or not r.get("items"): break
        for i in r["items"]:
            got.append({"repo": i["repository_url"].split("/repos/")[1], "number": i["number"], "title": i["title"], "body": (i.get("body") or "")[:4000],
                        "merged_at": i["pull_request"].get("merged_at"), "created_at": i["created_at"]})
        if len(r["items"]) < 100: break
    items[bot] = got
    print(bot, len(got), flush=True)
json.dump(items, open("candidates.json", "w"))
