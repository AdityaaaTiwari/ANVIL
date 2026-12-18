# Step 2 of the agent PR study (docs/agent-pr-study.md): look up stars, fork flag and default branch for every repo, in sample order.
import json, subprocess, time, os
items = json.load(open("candidates.json"))
import hashlib
order = []
for bot, lst in items.items():
    lst = sorted(lst, key=lambda c: hashlib.sha256((c["repo"] + "#" + str(c["number"])).encode()).hexdigest())
    order.append([c["repo"] for c in lst])
repos, seen = [], set()
for i in range(1000):  # interleave bots so every bot's sample prefix is covered first
    for lst in order:
        if i < len(lst) and lst[i] not in seen:
            seen.add(lst[i]); repos.append(lst[i])
stars = json.load(open("repos.json")) if os.path.exists("repos.json") else {}
missing = json.load(open("missing.json")) if os.path.exists("missing.json") else []
todo = [r for r in repos if r not in stars and r not in missing]
for k in range(0, len(todo), 6):
    chunk = todo[k:k + 6]
    p = subprocess.run(["gh", "api", "-X", "GET", "search/repositories", "-f", "q=" + " ".join("repo:" + x for x in chunk) + " fork:true", "-f", "per_page=10"], capture_output=True, text=True)
    if p.returncode != 0:
        time.sleep(30); continue
    found = set()
    for it in json.loads(p.stdout).get("items", []):
        stars[it["full_name"]] = {"stars": it["stargazers_count"], "fork": it["fork"], "default": it["default_branch"], "lang": it.get("language")}
        found.add(it["full_name"].lower())
    missing += [x for x in chunk if x.lower() not in found]
    json.dump(stars, open("repos.json", "w")); json.dump(missing, open("missing.json", "w"))
    time.sleep(2.1)
print("done", len(stars), len(missing))
