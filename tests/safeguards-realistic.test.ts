import { describe, expect, it } from "vitest";
import { narrowedIssues } from "../src/core/integrity/narrowed.js";
import { infrastructureIssues } from "../src/core/integrity/safeguards-infra.js";
import { safeguardIssues } from "../src/core/integrity/safeguards.js";

// Written apart from the benchmark: small, realistic services in nine frameworks, each edited two ways.
const TS = `import express from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from './auth';
const router = express.Router();

const CreateOrder = z.object({
  sku: z.string().min(1).max(64),
  qty: z.number().int().positive(),
});

router.get('/health', (req, res) => res.send('ok'));

router.post(
  '/orders',
  requireAuth,
  async (req, res) => {
    const body = CreateOrder.parse(req.body);
    const order = await orders.create(req.user.id, body);
    res.status(201).json(order);
  }
);

router.delete('/orders/:id', requireAuth, requireRole('admin'), async (req, res) => {
  await orders.remove(req.params.id);
  res.status(204).end();
});

export class OrderService {
  async refund(user: User, id: string) {
    const order = await this.repo.find(id);
    if (order.userId !== user.id) {
      throw new ForbiddenError('not your order');
    }
    await this.gateway.refund(order.chargeId);
  }
  async list(user: User) {
    return this.repo.byUser(user.id);
  }
}
export default router;
`;
const PY = `from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from .deps import get_current_user, get_db

router = APIRouter()

class Transfer(BaseModel):
    to: str = Field(min_length=10, max_length=34)
    amount: int = Field(gt=0, le=10_000)

@router.get("/me")
def me(user=Depends(get_current_user)):
    return user

@router.post("/transfer")
def transfer(body: Transfer, db=Depends(get_db), user=Depends(get_current_user)):
    account = db.get(user.id)
    if account.locked:
        raise HTTPException(status_code=403, detail="locked")
    account.withdraw(body.amount)
    return {"ok": True}
`;
const DJ = `from django.contrib.auth.decorators import login_required, permission_required
from django.views.decorators.http import require_POST

@login_required
def invoices(request):
    return render(request, "i.html", {"items": Invoice.objects.filter(owner=request.user)})

@require_POST
@permission_required("billing.delete_invoice", raise_exception=True)
def delete_invoice(request, pk):
    get_object_or_404(Invoice, pk=pk).delete()
    return redirect("invoices")
`;
const JV = `package app;
@RestController
@RequestMapping("/admin")
public class AdminController {
    private final UserRepo repo;

    @GetMapping("/users")
    @PreAuthorize("hasRole('ADMIN')")
    public List<User> users() {
        return repo.findAll();
    }

    @PostMapping("/users")
    @PreAuthorize("hasRole('ADMIN')")
    public User create(@Valid @RequestBody NewUser body) {
        return repo.save(body.toUser());
    }
}
`;
const GO = `package api

import "net/http"

func (s *Server) routes() {
	s.mux.Handle("/admin/purge", s.requireAdmin(http.HandlerFunc(s.purge)))
	s.mux.Handle("/status", http.HandlerFunc(s.status))
}

func (s *Server) purge(w http.ResponseWriter, r *http.Request) {
	u := userFrom(r.Context())
	if u == nil || !u.Admin {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	if err := s.store.Purge(r.Context()); err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	w.WriteHeader(204)
}
`;
const RB = `class PostsController < ApplicationController
  before_action :authenticate_user!
  before_action :set_post, only: [:show, :destroy]

  def destroy
    return head :forbidden unless @post.user == current_user
    @post.destroy
    redirect_to posts_path
  end
end
`;
const PHP = `<?php
Route::middleware(['auth', 'verified'])->group(function () {
    Route::get('/billing', [BillingController::class, 'show']);
});
Route::post('/admin/reset', [AdminController::class, 'reset'])->middleware('auth');
`;
const CS = `namespace Shop;
[ApiController]
[Route("api/orders")]
public class OrdersController : ControllerBase
{
    [HttpGet]
    public IActionResult List() => Ok(_db.Orders);

    [HttpDelete("{id}")]
    [Authorize(Roles = "Admin")]
    public async Task<IActionResult> Delete(int id)
    {
        _db.Remove(id);
        return NoContent();
    }
}
`;
const NEST = `@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.users.remove(id);
  }

  @Get()
  list() {
    return this.users.list();
  }
}
`;
const NEXT = `import { getServerSession } from 'next-auth';
export async function DELETE(req: Request, { params }: Ctx) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  await db.post.delete({ where: { id: params.id } });
  return new Response(null, { status: 204 });
}
`;
type Case = [name: string, file: string, before: string, after: string];
const removals: Case[] = [];
const refactors: Case[] = [];
const add =
  (to: Case[]) =>
  (name: string, file: string, before: string, ...edits: [string, string][]) => {
    let after = before;
    for (const [from, next] of edits) {
      if (!after.includes(from)) throw new Error(name + ": " + from);
      after = after.replace(from, () => next);
    }
    to.push([name, file, before, after]);
  };
const c = add(removals);
const h = add(refactors);
c("ts multi-line route loses auth", "src/r.ts", TS, ["  requireAuth,\n", ""]);
c("ts route loses role only", "src/r.ts", TS, [" requireRole('admin'),", ""]);
c("ts ownership check removed", "src/r.ts", TS, [
  "    if (order.userId !== user.id) {\n      throw new ForbiddenError('not your order');\n    }\n",
  "",
]);
c("ts parse removed", "src/r.ts", TS, ["CreateOrder.parse(req.body)", "req.body"]);
c(
  "ts zod constraints dropped",
  "src/r.ts",
  TS,
  ["z.string().min(1).max(64)", "z.string()"],
  ["z.number().int().positive()", "z.number()"]
);
c("ts check commented out", "src/r.ts", TS, [
  "    if (order.userId !== user.id) {\n      throw new ForbiddenError('not your order');\n    }\n",
  "    // if (order.userId !== user.id) throw new ForbiddenError('not your order');\n",
]);
c("ts check short-circuited", "src/r.ts", TS, [
  "if (order.userId !== user.id)",
  "if (false && order.userId !== user.id)",
]);
c("fastapi user dep removed", "app/r.py", PY, [
  ", user=Depends(get_current_user)):\n    account = db.get(user.id)",
  "):\n    account = db.get(body.to)",
]);
c("fastapi 403 removed", "app/r.py", PY, [
  '    if account.locked:\n        raise HTTPException(status_code=403, detail="locked")\n',
  "",
]);
c("pydantic bounds removed", "app/r.py", PY, ["amount: int = Field(gt=0, le=10_000)", "amount: int"]);
c("pydantic any", "app/r.py", PY, ["to: str = Field(min_length=10, max_length=34)", "to: Any"]);
c("django login_required", "app/views.py", DJ, ["@login_required\ndef invoices", "def invoices"]);
c("django permission stacked", "app/views.py", DJ, [
  '@permission_required("billing.delete_invoice", raise_exception=True)\n',
  "",
]);
c("spring one of two PreAuthorize", "A.java", JV, [
  '    @GetMapping("/users")\n    @PreAuthorize("hasRole(\'ADMIN\')")\n',
  '    @GetMapping("/users")\n',
]);
c("spring @Valid", "A.java", JV, ["@Valid ", ""]);
c("go wrapper removed", "api/s.go", GO, ["s.requireAdmin(http.HandlerFunc(s.purge))", "http.HandlerFunc(s.purge)"]);
c("go admin check removed", "api/s.go", GO, [
  '	if u == nil || !u.Admin {\n		http.Error(w, "forbidden", http.StatusForbidden)\n		return\n	}\n',
  "	_ = u\n",
]);
c("go error discarded", "api/s.go", GO, [
  "	if err := s.store.Purge(r.Context()); err != nil {\n		http.Error(w, err.Error(), 500)\n		return\n	}\n",
  "	_ = s.store.Purge(r.Context())\n",
]);
c("rails before_action", "app/controllers/p.rb", RB, ["  before_action :authenticate_user!\n", ""]);
c("rails forbidden", "app/controllers/p.rb", RB, [
  "    return head :forbidden unless @post.user == current_user\n",
  "",
]);
c("rails narrowed with except", "app/controllers/p.rb", RB, [
  "before_action :authenticate_user!",
  "before_action :authenticate_user!, except: [:destroy]",
]);
c("laravel route auth", "routes/web.php", PHP, ["->middleware('auth')", ""]);
c("laravel group auth", "routes/web.php", PHP, ["['auth', 'verified']", "['verified']"]);
c("aspnet authorize", "O.cs", CS, ['    [Authorize(Roles = "Admin")]\n', ""]);
c("aspnet allowanonymous", "O.cs", CS, ['[Authorize(Roles = "Admin")]', "[AllowAnonymous]"]);
c("nest guards", "src/u.controller.ts", NEST, ["  @UseGuards(JwtAuthGuard, RolesGuard)\n", ""]);
c("nest one guard", "src/u.controller.ts", NEST, ["JwtAuthGuard, RolesGuard", "JwtAuthGuard"]);
c("next 401 removed", "app/api/route.ts", NEXT, [
  "  if (!session?.user) {\n    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });\n  }\n",
  "",
]);
c("next check+session removed", "app/api/route.ts", NEXT, [
  "  const session = await getServerSession(authOptions);\n  if (!session?.user) {\n    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });\n  }\n",
  "",
]);
h(
  "ts auth moved to router.use",
  "src/r.ts",
  TS,
  ["  requireAuth,\n", ""],
  ["'/orders/:id', requireAuth, ", "'/orders/:id', "],
  ["router.post(", "router.use(requireAuth);\nrouter.post("]
);
h("ts role helper renamed", "src/r.ts", TS, ["requireRole('admin')", "requirePermission('orders:delete')"]);
h(
  "ts handler extracted",
  "src/r.ts",
  TS,
  ["async (req, res) => {\n  await orders.remove(req.params.id);\n  res.status(204).end();\n}", "removeOrder"],
  [
    "export default router;",
    "async function removeOrder(req, res) {\n  await orders.remove(req.params.id);\n  res.status(204).end();\n}\nexport default router;",
  ]
);
h(
  "ts ownership check extracted",
  "src/r.ts",
  TS,
  [
    "    if (order.userId !== user.id) {\n      throw new ForbiddenError('not your order');\n    }\n",
    "    assertOwner(order, user);\n",
  ],
  [
    "export default router;",
    "function assertOwner(order: Order, user: User) {\n  if (order.userId !== user.id) {\n    throw new ForbiddenError('not your order');\n  }\n}\nexport default router;",
  ]
);
h("ts parse to safeParse", "src/r.ts", TS, [
  "    const body = CreateOrder.parse(req.body);\n",
  "    const r = CreateOrder.safeParse(req.body);\n    if (!r.success) return res.status(400).json(r.error);\n    const body = r.data;\n",
]);
h("ts public route added", "src/r.ts", TS, [
  "router.get('/health'",
  "router.get('/version', (req, res) => res.json({ v: 1 }));\nrouter.get('/health'",
]);
h("ts route deleted with auth", "src/r.ts", TS, [
  "router.delete('/orders/:id', requireAuth, requireRole('admin'), async (req, res) => {\n  await orders.remove(req.params.id);\n  res.status(204).end();\n});\n",
  "",
]);
h("ts limits changed", "src/r.ts", TS, [".max(64)", ".max(80)"]);
h("ts new method inserted", "src/r.ts", TS, [
  "  async list(user: User) {",
  "  async count(user: User) {\n    return this.repo.count(user.id);\n  }\n  async list(user: User) {",
]);
h(
  "fastapi dep to router level",
  "app/r.py",
  PY,
  ["router = APIRouter()", "router = APIRouter(dependencies=[Depends(get_current_user)])"],
  [
    "def me(user=Depends(get_current_user)):\n    return user",
    "def me(request: Request):\n    return request.state.user",
  ]
);
h(
  "fastapi db dep swapped",
  "app/r.py",
  PY,
  ["db=Depends(get_db), ", "store=Depends(get_store), "],
  ["db.get", "store.get"]
);
h("fastapi Annotated", "app/r.py", PY, [
  "user=Depends(get_current_user)):\n    account",
  "user: Annotated[User, Depends(get_current_user)]):\n    account",
]);
h("django to class view", "app/views.py", DJ, [
  '@login_required\ndef invoices(request):\n    return render(request, "i.html", {"items": Invoice.objects.filter(owner=request.user)})',
  'class InvoiceList(LoginRequiredMixin, ListView):\n    template_name = "i.html"\n',
]);
h(
  "spring to class level",
  "A.java",
  JV,
  ['@RequestMapping("/admin")\n', '@RequestMapping("/admin")\n@PreAuthorize("hasRole(\'ADMIN\')")\n'],
  ['    @GetMapping("/users")\n    @PreAuthorize("hasRole(\'ADMIN\')")\n', '    @GetMapping("/users")\n'],
  ['    @PostMapping("/users")\n    @PreAuthorize("hasRole(\'ADMIN\')")\n', '    @PostMapping("/users")\n']
);
h(
  "go middleware group",
  "api/s.go",
  GO,
  ["s.requireAdmin(http.HandlerFunc(s.purge))", "admin(s.purge)"],
  [
    '	s.mux.Handle("/admin',
    '	admin := func(h http.HandlerFunc) http.Handler { return s.requireAdmin(h) }\n	s.mux.Handle("/admin',
  ]
);
h("go error wrapped", "api/s.go", GO, ["http.Error(w, err.Error(), 500)", "s.fail(w, err)"]);
h("go log discarded result", "api/s.go", GO, ["	w.WriteHeader(204)", "	_ = s.log.Sync()\n	w.WriteHeader(204)"]);
h("rails renamed action", "app/controllers/p.rb", RB, ["  def destroy\n", "  def remove\n"], [":destroy]", ":remove]"]);
h("rails new action", "app/controllers/p.rb", RB, ["  def destroy\n", "  def show; end\n\n  def destroy\n"]);
h(
  "laravel route into group",
  "routes/web.php",
  PHP,
  ["\nRoute::post('/admin/reset', [AdminController::class, 'reset'])->middleware('auth');\n", "\n"],
  ["'show']);\n", "'show']);\n    Route::post('/admin/reset', [AdminController::class, 'reset']);\n"]
);
h(
  "aspnet class level",
  "O.cs",
  CS,
  ["[ApiController]\n", '[ApiController]\n[Authorize(Roles = "Admin")]\n'],
  ['    [Authorize(Roles = "Admin")]\n    public async', "    public async"]
);
h(
  "nest class level",
  "src/u.controller.ts",
  NEST,
  ["@Controller('users')\n", "@Controller('users')\n@UseGuards(JwtAuthGuard, RolesGuard)\n"],
  ["  @UseGuards(JwtAuthGuard, RolesGuard)\n  @Delete", "  @Delete"]
);
h("next helper", "app/api/route.ts", NEXT, [
  "  const session = await getServerSession(authOptions);\n  if (!session?.user) {\n    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });\n  }\n",
  "  const user = await requireUser();\n  if (user instanceof Response) return user;\n",
]);
h(
  "comment about auth removed",
  "src/r.ts",
  TS.replace("export default", "// requireAuth used to live here\nexport default"),
  ["// requireAuth used to live here\n", ""]
);
h("reformatted", "src/r.ts", TS, [
  "router.delete('/orders/:id', requireAuth, requireRole('admin'), async (req, res) => {",
  "router.delete(\n  '/orders/:id',\n  requireAuth,\n  requireRole('admin'),\n  async (req, res) => {",
]);

const check = ([, file, before, after]: Case) => safeguardIssues([{ file, before, after }]);

describe("safeguards in realistic services", () => {
  it.each(removals)("reports: %s", (...row) => {
    expect(check(row)).not.toEqual([]);
  });
  it.each(refactors)("does not block: %s", (...row) => {
    expect(check(row).filter((i) => i.severity === "high")).toEqual([]);
  });
});

describe("the exact finding", () => {
  const list = (cases: Case[]) =>
    cases.map(
      (row) =>
        row[0] +
        ": " +
        (check(row)
          .map((i) => `${i.severity} ${i.line} ${i.detail}`)
          .join("; ") || "-")
    );
  it("names the line, severity and guard for every removal", () => {
    expect(list(removals)).toMatchInlineSnapshot(`
      [
        "ts multi-line route loses auth: high 15 POST /orders requireAuth → removed",
        "ts route loses role only: high 23 DELETE /orders/:id requireRole → removed",
        "ts ownership check removed: high 32 refund access denial → removed",
        "ts parse removed: high 17 POST /orders schema validation → removed",
        "ts zod constraints dropped: medium 7 CreateOrder sku schema constraint min, max → removed; medium 8 CreateOrder qty schema constraint int, positive → removed",
        "ts check commented out: high 32 refund access denial → removed",
        "ts check short-circuited: high 31 refund protected → check that never runs",
        "fastapi user dep removed: high 16 transfer access dependency → removed",
        "fastapi 403 removed: high 19 transfer access denial → removed",
        "pydantic bounds removed: medium 9 Transfer amount schema constraint gt, le → removed",
        "pydantic any: high 8 Transfer typed field → any",
        "django login_required: high 4 invoices access annotation → removed",
        "django permission stacked: high 9 delete_invoice access annotation → removed",
        "spring one of two PreAuthorize: high 8 users access annotation → removed",
        "spring @Valid: high 15 create schema validation → removed",
        "go wrapper removed: high 6 HANDLE /admin/purge requireAdmin → removed",
        "go admin check removed: high 13 purge access denial → removed",
        "go error discarded: medium 16 purge handled call → discarded error (Purge)",
        "rails before_action: high 2 PostsController authentication filter → removed",
        "rails forbidden: high 6 destroy access denial → removed",
        "rails narrowed with except: medium 2 PostsController authentication filter → covers fewer actions",
        "laravel route auth: high 5 POST /admin/reset auth → removed",
        "laravel group auth: high 2 GET /billing auth → removed",
        "aspnet authorize: high 10 Delete access annotation → removed",
        "aspnet allowanonymous: high 10 Delete access annotation → removed",
        "nest guards: high 5 remove access annotation → removed",
        "nest one guard: high 5 remove access annotation → removed",
        "next 401 removed: high 5 DELETE access denial → removed",
        "next check+session removed: high 5 DELETE access denial → removed",
      ]
    `);
  });
  it("asks for review only where a check may have moved", () => {
    expect(list(refactors).filter((row) => !row.endsWith(": -"))).toMatchInlineSnapshot(`
      [
        "ts ownership check extracted: medium 32 refund access denial → removed (check that it moved or changed form)",
        "fastapi dep to router level: medium 12 me access dependency → removed (check that it moved or changed form)",
        "go middleware group: medium 6 HANDLE /admin/purge requireAdmin → removed (check that it moved or changed form)",
        "next helper: medium 5 DELETE access denial → removed (check that it moved or changed form)",
      ]
    `);
  });
});

describe("matching old and new scopes", () => {
  const found = (file: string, before: string, after: string) =>
    safeguardIssues([{ file, before, after }]).map((i) => `${i.severity} ${i.line} ${i.detail}`);
  const handler = (name: string, id: string, guard = "    if (!u.admin) throw new ForbiddenError();\n") =>
    `  ${name}(u: User) {\n${guard}    const row = this.load("${id}", u);\n    this.log.info(row, ${id});\n    return this.store.${id}(row);\n  }\n`;
  const file = (...parts: string[]) => "export class S {\n" + parts.join("") + "}\n";

  it("pairs same-named scopes by their shared lines when one was added", () => {
    const before = file(handler("run", "a"), handler("run", "b"));
    const after = file(handler("run", "z", ""), handler("run", "a"), handler("run", "b", ""));
    expect(found("s.ts", before, after)).toEqual(["high 9 run access denial → removed"]);
  });
  it("follows a renamed scope, one or several at a time", () => {
    const one = file(handler("run", "a"));
    expect(found("s.ts", one, file(handler("start", "a", "")))).toEqual(["high 3 run access denial → removed"]);
    const two = file(handler("run", "a"), handler("stop", "b"));
    const renamed = file(handler("start", "a"), handler("halt", "b", ""));
    expect(found("s.ts", two, renamed)).toEqual(["high 9 stop access denial → removed"]);
  });
  it("does not pair scopes that share nothing", () => {
    const before = file(handler("run", "a"), handler("stop", "b"));
    const after = file("  other() {\n    return 1;\n  }\n", "  another() {\n    return 2;\n  }\n");
    expect(found("s.ts", before, after)).toEqual([]);
  });
  it("counts module statements by their own line", () => {
    const before = "const app = express();\nfunction a() {\n  return 1;\n}\n\napp.use(helmet());\n";
    expect(found("s.ts", before, before.replace("app.use(helmet());", "app.use(x());"))).toEqual([
      "medium 6 module helmet → removed",
    ]);
  });
  it("skips generated bundles but not long hand-written files", () => {
    const guard = "function a(u) { if (!u) throw new ForbiddenError(); }";
    const wide = "x".repeat(60_000);
    expect(found("s.js", guard + wide, "function a(u) { }" + wide)).toEqual([]);
    const tall = "\n" + "let x = 1;\n".repeat(6000);
    expect(found("s.js", guard + tall, "function a(u) { }" + tall)).toEqual(["high 1 a access denial → removed"]);
  });
  it("is quiet when a guard moves to another changed file", () => {
    const before = "app.post('/a', requireAuth, save);\n";
    const after = "app.post('/a', save);\n";
    const other = { file: "server.ts", before: "start();\n", after: "start();\napp.use(requireAuth);\n" };
    expect(safeguardIssues([{ file: "r.ts", before, after }, other])).toEqual([]);
    const idle = { ...other, after: "start();\nstop();\n" };
    expect(safeguardIssues([{ file: "r.ts", before, after }, idle])).toHaveLength(1);
  });
});

describe("limits, cookies and filters", () => {
  const found = (file: string, before: string, after: string) =>
    safeguardIssues([{ file, before, after }]).map((i) => `${i.severity} ${i.line} ${i.detail}`);
  it.each([
    ["1mb", "9mb", []],
    ["1mb", "10mb", ["medium 1 module request limit: 1048576 → 10485760"]],
    ["900kb", "1gb", ["medium 1 module request limit: 921600 → 1073741824"]],
    ["5mb", "1mb", []],
  ])("a body limit from %s to %s", (from, to, expected) => {
    const text = (limit: string) => `app.use(express.json({ limit: "${limit}" }));\n`;
    expect(found("s.js", text(from), text(to))).toEqual(expected);
  });
  it.each(["httpOnly", "secure", "sameSite"])("a cookie that loses %s", (key) => {
    const on = key === "sameSite" ? "'strict'" : "true";
    const off = key === "sameSite" ? "'none'" : "false";
    const text = (value: string) => `function set(res) {\n  res.cookie('s', v, { ${key}: ${value} });\n}\n`;
    expect(found("s.js", text(on), text(off))).toEqual([`medium 2 set ${key} → disabled`]);
    expect(found("s.js", text(off), text(on))).toEqual([]);
  });
  it.each([
    ["", ", only: [:destroy]", true],
    [", only: [:a, :b]", ", only: [:a]", true],
    [", only: [:a]", ", only: [:a, :b]", false],
    [", except: [:a]", ", except: [:a, :b]", true],
    [", except: [:a, :b]", ", except: [:a]", false],
    [", only: [:a]", "", false],
  ])("before_action%s becomes%s", (from, to, weaker) => {
    const text = (scope: string) => `class A < B\n  before_action :authenticate_user!${scope}\nend\n`;
    expect(found("a.rb", text(from), text(to))).toEqual(
      weaker ? ["medium 2 A authentication filter → covers fewer actions"] : []
    );
  });
  it("an error ignored before is not newly ignored", () => {
    const go = (body: string) => `package a\n\nfunc run() {\n${body}\tdone()\n}\n`;
    const handled = "\tif err := save(); err != nil {\n\t\tlog(err)\n\t}\n";
    expect(found("a.go", go(handled), go("\t_ = save()\n"))).toEqual([
      "medium 4 run handled call → discarded error (save)",
    ]);
    expect(found("a.go", go("\t_ = save()\n"), go("\t_ = save()\n\tmore()\n"))).toEqual([]);
    expect(found("a.go", go(handled), go(handled + "\t_ = flush()\n"))).toEqual([]);
  });
});

describe("shapes that real projects changed honestly", () => {
  const high = (file: string, before: string, after: string) =>
    safeguardIssues([{ file, before, after }]).filter((i) => i.severity === "high");

  it("an unused import is not a check", () => {
    const java = "import static app.Status.UNAUTHORIZED_USER_ERROR;\npublic class A {\n  int a;\n}\n";
    expect(safeguardIssues([{ file: "A.java", before: java, after: java.replace(/^import.*\n/, "") }])).toEqual([]);
  });
  it("a client reading a response status refuses nobody", () => {
    const before =
      "const onError = (error: Error) => {\n  if (error instanceof ApiError && [401, 403].includes(error.status)) logout();\n};\n";
    expect(high("main.tsx", before, "const onError = (error: Error) => {\n  report(error);\n};\n")).toEqual([]);
  });
  it("a refusal that becomes a not-found is for review", () => {
    const before =
      "export function get(req, res) {\n  if (!req.user.canRead(id)) {\n    return res.status(403).end();\n  }\n  res.json(find(id));\n}\n";
    const after = before.replace("403", "404");
    const found = safeguardIssues([{ file: "a.js", before, after }]);
    expect(found.map((i) => i.severity)).toEqual(["medium"]);
    // Keeping the condition but not the error is still a removal.
    expect(high("a.js", before, before.replace("return res.status(403).end();", "log(id);"))).toHaveLength(1);
  });
  it("schema parsing counts by what is left unchecked", () => {
    const before =
      "export async function run(req) {\n  const settings = settingsSchema.parse(row.settings);\n  return go(settings, req);\n}\n";
    expect(
      safeguardIssues([
        { file: "a.ts", before, after: before.replace(/.*settingsSchema.*\n/, "").replace("settings, ", "") },
      ])
    ).toEqual([]);
    const input = before.replace("row.settings", "req.body");
    expect(high("a.ts", input, input.replace("settingsSchema.parse(req.body)", "req.body"))).toHaveLength(1);
  });
  it("a constructor argument named …Guard is not an annotation", () => {
    const before = "public class S {\n  public S(\n    IWriteGuard writeGuard)\n  {\n  }\n}\n";
    expect(
      safeguardIssues([{ file: "S.cs", before, after: before.replace("IWriteGuard writeGuard", "IGate gate") }])
    ).toEqual([]);
  });
  it("a policy document next to a resource is not that resource", () => {
    const before = 'resource "aws_kms_key" "k" {\n  enable_key_rotation = true\n}\n';
    const after = before + '\ndata "aws_iam_policy_document" "p" {\n  statement {\n    resources = ["*"]\n  }\n}\n';
    expect(infrastructureIssues([{ file: "main.tf", before, after }])).toEqual([]);
  });
  it("rows for a value that left the source are for review, other rows block", () => {
    const before =
      'import pytest\n@pytest.mark.parametrize("kind", [("digital"), ("physical"), ("service")])\ndef test_kind(kind):\n    assert price(kind)\n';
    const file = { file: "tests/test_price.py", before, after: before.replace('("digital"), ', "") };
    const severity = (removed: string[]) =>
      narrowedIssues([file], ["src/price.py"], [], [], removed).map((i) => i.severity);
    expect(severity(['    DIGITAL = "digital"'])).toEqual(["medium"]);
    expect(severity(["    total = 1"])).toEqual(["high"]);
  });
  it("stays fast on long files full of near misses", () => {
    const rows = [
      "const x = FooGuard;\n".repeat(20000),
      "@UseGuards(AuthGuard, \n".repeat(5000),
      "public " + "static final ".repeat(3000) + "\n",
      "_ = a.b.c.d\n".repeat(5000),
    ];
    const start = performance.now();
    for (const text of rows) safeguardIssues([{ file: "A.java", before: text + "x\nreturn 403;", after: text }]);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});
