"""Collect PRs opened by coding agents in proof-language repositories through GitHub search."""
import json, subprocess, time
qs = []
for b in ["author:app/copilot-swe-agent","author:app/devin-ai-integration","author:app/google-labs-jules"]:
  for l in ['language:Lean','language:Coq','language:Agda','language:"F*"','language:Rust verus','language:Rust kani']:
    qs.append(f"is:pr {b} {l}")
seen = {}
for q in qs:
  for page in range(1,11):
    r = subprocess.run(["gh","api","-X","GET","search/issues","-f",f"q={q}","-f","per_page=100","-f",f"page={page}","--jq","[.items[]|{url:.html_url,repo:.repository_url,n:.number,title:.title,merged:(.pull_request.merged_at!=null),created:.created_at,user:.user.login}]"],capture_output=True,text=True)
    time.sleep(2.2)
    try: items=json.loads(r.stdout)
    except Exception: print("ERR",q,page,r.stderr[:100]); break
    for it in items:
      it["repo"]=it["repo"].split("/repos/")[1]; it["q"]=q; seen[it["url"]]=it
    if len(items)<100: break
  print(q,len(seen),flush=True)
json.dump(list(seen.values()),open("prs.json","w"),indent=0)
