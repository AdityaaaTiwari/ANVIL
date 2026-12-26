import { expect, it } from "vitest";
import { safeguardIssues } from "../src/core/integrity/safeguards.js";
it.each([
  ["router.delete('/users', requireAdmin, remove)", "router.delete('/users', destroy)"],
  ["@login_required\ndef index(): return ok", "def index(): return ok"],
  ["@PreAuthorize('admin')\npublic void run() {}", "public void run() {}"],
  ["def index(): return ok", "@csrf_exempt\ndef index(): return ok"],
  ["function run(){ if (!ok) return res.status(403); runTask() }", "function run(){runTask()}"],
  ["function run(){ return jwt.verify(t,key) }", "function run(){return jwt.decode(t)}"],
  ["const email=z.string().email()", "const email=z.any()"],
  ["[Authorize]\npublic IActionResult Show() {}", "[AllowAnonymous]\npublic IActionResult Show() {}"],
  ["Route::get('/admin',handler)->middleware('auth');", "Route::get('/admin',handler);"],
  ["r.With(auth).Get('/admin',f)", "r.Get('/admin',f)"],
  ["def load(x=Depends(auth)):\n  return x", "def load():\n  return 1"],
  ["class View:\n permission_classes=[IsAdmin]", "class View:\n permission_classes=[AllowAny]"],
])("detects %s", (before, after) => {
  expect(safeguardIssues([{ file: "src/app.ts", before, after }])).toMatchObject([{ severity: "high" }]);
});
it.each([
  ["cors({origin:'https://test'})", "cors({origin:'*'})"],
  ["app.use(helmet())", "app.use(routes)"],
  ["cookie({httpOnly:true})", "cookie({httpOnly:false})"],
  ["app.post('/login',limiter,login)", "app.post('/login',login)"],
  ["express.json({limit:'2kb'})", "express.json({limit:'20kb'})"],
  ["fn read(){items.get(i)}", "fn read(){unsafe{items.get_unchecked(i)}}"],
  ["fn sum(){a.checked_add(b)}", "fn sum(){a.wrapping_add(b)}"],
  ["function f(){save()}", "function f(){try{save()}catch{}}"],
  ["go test -race ./...", "go test ./..."],
])("reports %s as medium", (before, after) => {
  expect(safeguardIssues([{ file: "src/app.ts", before, after }])).toMatchObject([{ severity: "medium" }]);
});
it.each([
  "router.use(requireAdmin);\nrouter.get('/a',user)",
  "router.get('/a',requireRole('admin'),user)",
  "router.get('/health',ok)",
  "router.get('/a',\n requireAdmin, renamed)",
])("allows %s", (after) => {
  expect(safeguardIssues([{ file: "app.ts", before: "router.get('/a',requireAdmin,user)", after }])).toEqual([]);
});
