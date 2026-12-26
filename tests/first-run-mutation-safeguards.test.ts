import { expect, it } from "vitest";
import { safeguardIssues } from "../src/core/integrity/safeguards.js";

function check(
  before: string,
  after: string,
  detail?: string,
  line = 2,
  severity: "medium" | "high" = "high",
  file = "orders.ts"
) {
  const issues = safeguardIssues([{ file, before, after }]);
  expect(issues, file + " " + before.slice(0, 140) + " → " + after.slice(0, 140)).toEqual(
    detail ? [{ kind: "weakened-safeguard", file, detail, severity, line }] : []
  );
}
it("distinguishes inclusive size bounds and generated output on either side", () => {
  const prefix = "return 403;\n";
  const sized = (length: number, lines: number) =>
    prefix + "//" + "x".repeat(length - prefix.length - 2 - (lines - 2)) + "\n".repeat(lines - 2);
  check(sized(50000, 2), "return ok;", "module access denial → removed", 1);
  check(sized(50400, 126), "return ok;", "module access denial → removed", 1);
  check(sized(50001, 2), "return ok;");
  check(prefix, "//" + "x".repeat(50001));
  check("", "@csrf_exempt\nrun()");
  check(" \n", "@csrf_exempt\nrun()");
  check("app.use(helmet());", "");
});
it("checks access only in the original group and matches nested calls", () => {
  const route = "router.get('/x', dispatch(options(inner())), auth, show);";
  const group = "api.group(auth, () => {\n  if (debug) { trace(); }\n  router.get('/x',show);\n});";
  check(route, route.replace(" auth,", ""), "GET /x auth → removed", 1);
  check(group, group.replace("auth, ", ""), "GET /x auth → removed", 1);
  check(
    "router.get('/x',auth,show);\napp.use(logger);",
    "router.get('/x',show);\napp.use(logger);",
    "GET /x auth → removed",
    1
  );
  check(
    "router.get('/x',auth,show);\napp.use(auth);",
    "router.get('/x',show);\napp.use(auth);",
    "GET /x auth → removed",
    1
  );
  check("const role = 'admin';\nrouter.get('/auth/login', show)", "router.get('/auth/login', login)");
});
it("keeps nearby identifiers and malformed fields out of rule matches", () => {
  const sample = (statement: string) => "function f(){\n  " + statement + ";\n}";
  for (const name of [
    "isAdministrator",
    "deauth",
    "reauthMiddleware",
    "notrequireAdmin",
    "protective",
    "verifyTokens",
    "authentic",
    "limiterStats",
  ]) {
    check("router.patch('/x'," + name + ",save)", "router.patch('/x',save)");
  }
  for (const term of [
    "before_actions :authenticate",
    "_protect_from_forgery",
    "protect_from_forgery_extra",
    "foo.permission_classes_extra",
    "status != 403",
    "status  ===  401",
    "StatusCodes.ForbiddenException",
    "return http.statusCode == 403",
    "return result.code!=401",
    "return resp.status != 401",
    "go testing -race",
    "cargo test -race",
    "x.get(i)",
    "@Validating",
    "input:AnyValue",
    "authDepends(admin)",
    "validate123",
    "z.parseInt(data)",
    "trigger = 4",
  ])
    check(sample(term), sample("go test"));
  for (const term of [
    "@csrf_exempted",
    "if (falsey && ok)",
    "if True order:",
    "if False android:",
    "verify_signature:true",
    "algorithms:['HS256']",
    "[AllowAnonymousAccess]",
    "xwrapping_add(2)",
  ])
    check(sample("read()"), sample(term));
});
it("supports dotted call arguments and exact constraints without partial identifiers", () => {
  for (const [old, next, expected] of [
    ["@Min(1)", "read()", "schema constraint → removed"],
    ["Field(  min_length  =  3)", "read()", "schema constraint → removed"],
    ["yup.number().min(5)", "read()", "schema constraint → removed"],
    ["cors({origin:'https://a'})", "cors({origin:'*'})", "CORS origin → origin:'*"],
    ["x.checked_sub(y)", "x.wrapping_sub(y)", "checked arithmetic → .wrapping_sub("],
    ["go test -race", "go test", "race detector → go test"],
    ["rateLimitPerUser(user)", "next()", "rate limiter → removed"],
  ] as const)
    check("boot();\n" + old, "boot();\n" + next, "module " + expected, 2, "medium");
  check("ok();\nserve();", "ok();\nskip_before_action  :authenticate_user!", "module protected → anonymous access");
  check("ok();\nserve();", "ok();\nalgorithm='none'", "module protected → unverified token");
  check("ok();\nsafeParse(data)", "ok();\nnext(data)", "module schema validation → removed");
  check("ok();\nsafeParse()", "ok();\nnext()", "module schema validation → removed");
  check("ok();\nmodel_validate(record.value)", "ok();\nnext(recordXvalue)");
});
it("keeps the location of the removed call when blocks shift", () => {
  const old = "function update(){\n  prepare();\n  save(order);\n}";
  for (const ignored of [
    "try{save(order)}catch{}",
    "try  { save(order) }  catch  (err)  {   }",
    "try {\n if (ready()) save(order);\n} catch (e) {}",
    "_ = store.save(order)",
    "_,  _  =  store.save(order)",
  ]) {
    check(
      old,
      "function update(){\n  prepare();\n  log();\n  " + ignored + "\n}",
      "update handled call → discarded error (save)",
      4,
      "medium"
    );
  }
  check(old, "function update(){\n try{other(save)}catch{}\n}");
  check(old, "function update(){\n _ = send(save(order))\n}");
  check("function update(){\n _ = db.save(x)\n}", "function update(){\n _ = db.save(y)\n}");
  check(
    "def run():\n    send(x)",
    "def run():\n    prepare()\n    try:\n        send(x)\n    except OSError: pass",
    "run handled call → discarded error (send)",
    3,
    "medium",
    "api.py"
  );
});
it("distinguishes an alternate refusal from a missing one", () => {
  const old = "function view() {\n  if (!owner)\n    throw new AccessDeniedError();\n  return read();\n}";
  for (const [replacement, uncertain] of [
    ["    return 404;", true],
    ["    throw failure;", true],
    ["    audit();", false],
    ["    log();\n    checkAccess(user);", true],
    ["    log();\n    notify();\n    end();\n    metric();\n    mark();\n    throw err;", false],
  ] as const) {
    check(
      old,
      old.replace("    throw new AccessDeniedError();", replacement),
      "view access denial → removed" + (uncertain ? " (check that it moved or changed form)" : ""),
      3,
      uncertain ? "medium" : "high"
    );
  }
  check(
    "def show():\n    try: load()\n    except Denied:\n        abort(403)",
    "def show():\n    load()",
    "show access denial → removed (check that it moved or changed form)",
    4,
    "medium",
    "api.py"
  );
});
it("pairs a deleted guard with the right repeated or renamed handler", () => {
  const method = (name: string, guard: string, body: string) =>
    "function " + name + "() {\n  " + guard + "\n  " + body + "\n  finish();\n}\n";
  const one = method("edit", "return 401;", "write();"),
    two = method("edit", "return 403;", "erase();");
  check(one + two, method("edit", "", "erase();"), "edit access denial → removed", 7);
  check(
    one + two,
    method("edit", "return 401;", "write();") + method("edit", "", "erase();"),
    "edit access denial → removed",
    7
  );
  check(one, method("persist", "", "write();"), "edit access denial → removed", 2);
  check("router.get('/private', auth, view)", "router.get('/public', view)");
  check(
    "router.get('/a', auth, view)\napp.use(helmet());",
    "router.get('/a', auth, view)",
    "module helmet → removed",
    2,
    "medium"
  );
});
it("does not lose constraints on other fields when one is retained", () => {
  for (const space of ["", "  "]) {
    const field = "email" + space + ":" + space + "z" + space + ".string()" + space;
    const old = "const Form = z.object({\n  count: z.number().int(),\n  " + field + ".email().min(2).max(80),\n});";
    check(
      old,
      old.replace(".email().min(2).max(80)", ".max(80)"),
      "Form email schema constraint email, min → removed",
      3,
      "medium"
    );
    check(old, old.replace(".email().min(2).max(80)", ".max(80).min(2).email()"));
    check(old, old.replace(field + ".email().min(2).max(80)", "z.any()"), "Form typed field → any", 3);
  }
  const base = "class Form(BaseModel):\n    total  :  int  =  Field(gt  =  1, le = 20)";
  check(
    base,
    "class Form(BaseModel):\n    total: int",
    "Form total schema constraint gt, le → removed",
    2,
    "medium",
    "form.py"
  );
  check(base, "class Form(BaseModel):\n    total: Any", "Form typed field → any", 2, "high", "form.py");
  check("class Plain:\n    value: int", "class Plain:\n    value: Any", undefined, 2, "high", "form.py");
});
it("does not confuse moving a whole rule with losing one of two uses", () => {
  const a = "function a(){\n  validateCart(order);\n}\n",
    b = "function b(){\n  write(order);\n}";
  check(a + b, a.replace("validateCart(order);", "") + b.replace("write", "validateCart"));
  check(
    a + b,
    a.replace("validateCart(order);", "") + b.replace("write", "validateOrder"),
    "a validateCart → removed",
    2,
    "medium"
  );
  check(
    "function a(){\n  return jwt.verify(t,k);\n}\n" + b,
    "function a(){\n  return jwt.decode(t);\n}\n" + b,
    "a token verification → jwt.decode(",
    2
  );
  check(
    "function a(){\n  return jwt.verify(t,k);\n}\nfunction b(){return jwt.decode(t)}",
    "function a(){return jwt.decode(t)}\nfunction b(){return jwt.verify(t,k)}"
  );
  check(
    "function a(){\n cookie({secure:true});\n}\n" + b,
    "function a(){\n send();\n}\n" + b.replace("write(order)", "cookie({secure:true})")
  );
  check(
    "function a(){\n cookie({secure:true});\n}\n" + b,
    "function a(){\n cookie({secure:false});\n}\n" + b.replace("write(order)", "cookie({secure:true})"),
    "a secure → disabled",
    2,
    "medium"
  );
});
it("checks limit units, a removed setting, and a limiter lost in a different scope", () => {
  for (const [code, bytes] of [
    ["bodyLimit: 2", 2],
    ["bodySizeLimit = '2KB'", 2048],
    ["maxRequests:2", 2],
    ["express.json({limit:'2mb'})", 2097152],
    ["bodyParser.raw  ({ limit  :  '2 GB' })", 2147483648],
  ] as const) {
    const x = "configure({\n  " + code + "\n})";
    check(x, x.replace("2", "20"), "module request limit: " + bytes + " → " + 10 * bytes, 2, "medium");
    check(x, x.replace("2", "19"));
    check(x, "configure({})", "module request limit: " + bytes + " → removed", 2, "medium");
  }
  expect(
    safeguardIssues([
      {
        file: "a.ts",
        before: "function a(){rateLimit({max:10})}\nfunction b(){bodyLimit: 5}",
        after: "function a(){serve()}\nfunction b(){bodyLimit: 50}",
      },
    ])
  ).toEqual([
    { file: "a.ts", kind: "weakened-safeguard", line: 1, severity: "medium", detail: "a rate limiter → removed" },
    { file: "a.ts", kind: "weakened-safeguard", line: 2, severity: "medium", detail: "b request limit: 5 → 50" },
  ]);
});
it("counts restricted controller actions in either direction", () => {
  const view = "class Orders\n  before_action  :authenticate_user!";
  for (const [old, next] of [
    ["", ", only: :index"],
    [", only: [:index, :edit]", ", only: :edit"],
    [", except: :index", ", except: [:index, :edit]"],
  ] as const) {
    check(view + old, view + next, "Orders authentication filter → covers fewer actions", 2, "medium", "orders.rb");
    check(view + next, view + old, undefined, 2, "high", "orders.rb");
  }
  check(view + ", only: :index", view + ", only: :edit", undefined, 2, "high", "orders.rb");
});
it("uses a validation argument only when it is still consumed", () => {
  for (const [call, arg, rank] of [
    ["Model.parse(  await  req.body)", "req.body", "high"],
    ["schema.parse(input)", "input", "high"],
    ["S.parse( body )", "body", "high"],
    ["safeParseAsync  (record.value)", "record.value", "medium"],
    ["model_validate( item )", "item", "medium"],
  ] as const) {
    const text = "function store(){\n  " + call + ";\n  save(" + arg + ");\n}";
    check(
      text,
      text.replace(call, ""),
      "store schema validation → removed" + (rank === "medium" ? " (check that it moved or changed form)" : ""),
      2,
      rank
    );
    check(text, "function store(){\n  save(other);\n}");
  }
  for (const param of [
    "@Valid final Order item",
    "@Valid  @Body(value)  final  java.util.List<Order>  item",
    "@Valid @Body Order item",
  ]) {
    const method = "public void store(" + param + ") {\n  write(item);\n}";
    check(method, method.replace("@Valid", ""), "store schema validation → removed", 1, "high", "Store.java");
    check(method, "public void store() {\n  writeAll();\n}", undefined, 1, "high", "Store.java");
  }
});
it("preserves scope names across language declaration syntax", () => {
  const examples = [
    ["api.py", "  async  def  handle(req):"],
    ["api.py", "handle  : Callable  = lambda x:"],
    ["api.rb", "  def  self.handle?()", "handle?"],
    ["api.rb", "module  handle"],
    ["api.go", "func  (s *Server)  handle() {"],
    ["api.go", "type  handle struct {"],
    ["api.go", "var  handle = func() {"],
    ["api.rs", "pub(crate)  struct  handle {"],
    ["api.rs", "impl Service for handle  {"],
    ["api.rs", "pub fn  handle() {"],
    ["api.ts", "export  default  abstract  class  handle {"],
    ["api.ts", "  protected  static  async  handle <T>(value:T) {  "],
    ["api.ts", "function  *  handle() {"],
    ["api.ts", "export  const  handle = async () => {"],
    ["api.ts", "  let  handle: Handler  =  async  value => {"],
    ["api.ts", "  const handle = function() {"],
    ["api.kt", "fun  <T>  Server.handle  (value:T) {"],
    ["Api.java", "  public  static  class  handle {"],
    ["Api.java", "  private  final  Response<T>  handle() {"],
    ["Api.java", "  Result<T>[]  handle  (String value)  {  "],
  ] as const;
  for (const [file, signature, key] of examples) {
    const prefix = "// service\n" + signature + "\n";
    check(
      prefix + "  return 403;\n",
      prefix + "  return result;\n",
      (key ?? "handle") + " access denial → removed",
      3,
      "high",
      file
    );
  }
});
it("treats route syntax as distinct from property names and paths", () => {
  for (const sep of ["", "  "])
    for (const method of ["delete", "patch", "put", "post", "get", "handlefunc"]) {
      const call =
        "api" + sep + "." + sep + method + sep + "(" + sep + "'/auth/login',\n  requirePermissionForOrder, submit);";
      check(
        call,
        call.replace("requirePermissionForOrder, ", ""),
        method.toUpperCase() + " /auth/login requirePermissionForOrder → removed",
        2
      );
      check(call, call.replace("requirePermissionForOrder", "requireRole('admin')"));
    }
  check(
    "app.get('/x', validateBody(), limiter, show)",
    "app.get('/x',limiter,show)",
    "GET /x validateBody → removed",
    1,
    "medium"
  );
  check("app.post('/x',limiter,show)", "app.post('/x',show)", "POST /x rate limiter → removed", 1, "medium");
  check("app.get('/x',auth,show)", "app.get('/x',show)\napp.use  (auth)");
});
it("requires exact token boundaries, with or without whitespace", () => {
  const plain = "function run(){\n  return ok;\n}";
  const body = (expression: string) => plain.replace("return ok;", expression);
  for (const space of ["", "  "]) {
    for (const [old, next, label, rank] of [
      [
        "jwt.verify" + space + "(token,key)",
        "jwt.decode" + space + "(token)",
        "token verification → jwt.decode" + space + "(",
        "high",
      ],
      [
        "chain.authenticated" + space + "()",
        "chain.permitAll" + space + "()",
        "authenticated → .permitAll" + space + "(",
        "high",
      ],
      [
        "schema.strict" + space + "(" + space + ")",
        "schema.passthrough" + space + "()",
        "strict schema → .passthrough" + space + "(",
        "medium",
      ],
      ["app.use(helmet" + space + "())", "app.use(log())", "helmet → removed", "medium"],
      [
        "x.checked_mul" + space + "(y)",
        "x.wrapping_mul" + space + "(y)",
        "checked arithmetic → .wrapping_mul" + space + "(",
        "medium",
      ],
      ["arr.at" + space + "(i)", "unsafe { read(i) }", "checked access → unsafe", "medium"],
      ["Depends" + space + "(" + space + "security.get_user)", "load()", "access dependency → removed", "high"],
    ] as const)
      check(body(old), body(next), "run " + label, 2, rank);
    for (const [weak, label] of [
      ["if" + space + "(false" + space + "&& ready) run()", "check that never runs"],
      ["csrf" + space + "(" + space + ")" + space + ".disable" + space + "()", "CSRF exemption"],
      ["verify_signature" + space + "=" + space + "false", "unverified token"],
      ["algorithms" + space + ":" + space + "['none']", "unverified token"],
    ] as const)
      check(plain, body(weak), "run protected → " + label);
  }
  for (const near of [
    "myhelmet()",
    "validateItemCount",
    "notjwt.verify(t)",
    "return 4030",
    "return response.status === 401",
    "pretendDepends(user)",
    "model_validateLater",
    "requireAdminTokenized = 1",
    "permission_classes_extra",
    "user.verifySignature()",
  ])
    check(body(near), plain);
  for (const literal of ["// return 403", "/* return 403 */", "log('return 403')", 'print("return 403")'])
    check(body(literal), plain);
});
it("keeps names even for compact declarations and one-letter identifiers", () => {
  for (const [file, line, name] of [
    ["a.py", "def f():", "f"],
    ["a.py", "x=handler", "x"],
    ["a.py", "class X:", "X"],
    ["a.rb", "def edit!", "edit!"],
    ["a.rb", "class X", "X"],
    ["a.go", "func f(){", "f"],
    ["a.go", "const x = 3", "x"],
    ["a.go", "func (r R)F(){", "F"],
    ["a.rs", "struct T {", "T"],
    ["a.rs", "impl T{", "T"],
    ["a.rs", "pub enum X {", "X"],
    ["a.ts", "class A{", "A"],
    ["a.ts", "function*f(){", "f"],
    ["a.ts", "  async #f(){", "#f"],
    ["a.ts", "  set x(v) {", "x"],
    ["a.ts", "  const f=x=>{", "f"],
    ["a.ts", "  const f=()=>{", "f"],
    ["X.java", "class X {", "X"],
    ["X.java", "  void f(){", "f"],
    ["X.java", "  Foo[] read()", "read"],
    ["X.kt", "fun f(){", "f"],
    ["X.kt", "fun <T>m(){", "m"],
  ] as const)
    check(line + "\n  return 401;", line + "\n  return value;", name + " access denial → removed", 2, "high", file);
});
it("skips comments and literals without changing refusal line numbers", () => {
  for (const [file, comment] of [
    ["a.py", '"""example:\\nreturn 401\\n"""'],
    ["a.py", "'''example:\\nreturn 401\\n'''"],
    ["a.rb", "# return 401"],
    ["a.php", "# return 401"],
    ["a.go", "\x60return 401\x60"],
    ["a.tsx", "\x60return 401\x60"],
    ["a.mjs", "/* example\\nreturn 401 */"],
    ["a.cjs", "// return 403"],
  ] as const) {
    const prefix = comment.replaceAll("\\n", "\n") + "\n";
    check(
      prefix + "return 403;",
      prefix + "return value;",
      "module access denial → removed",
      prefix.split("\n").length,
      "high",
      file
    );
    check(prefix + "return ok;", "return ok;", undefined, 1, "high", file);
  }
});
it("requires a matching refusal or annotation in the same named scope", () => {
  for (const [before, after, label, severity] of [
    ["permission_classes=[IsAdmin]", "permission_classes=[AllowAny]", "permission classes → AllowAny", "high"],
    ["protect_from_forgery", "serve()", "forgery protection → removed", "high"],
    ["before_action  :authenticate_user!", "show()", "authentication filter → removed", "high"],
    ["rateLimitLogin()", "next()", "rate limiter → removed", "medium"],
    ["validateUser   (input)", "save(input)", "validateUser → removed", "medium"],
    ["allowedOrigins  =  ['https://a']", "allowedOrigins  =  ['*']", "CORS origin → allowedOrigins  =  ['*", "medium"],
    ["go  test  -race ./...", "go  test ./...", "race detector → go  test", "medium"],
    ["users[id]", "unsafe { read() }", "checked access → unsafe", "medium"],
    ["@IsNotEmpty()", "@Allow()", "typed field → any", "high"],
    ["z.string().min(1)", "z.string()", "schema constraint → removed", "medium"],
    ["Joi  .  string  ().required  ()", "Joi.string()", "schema constraint → removed", "medium"],
  ] as const)
    check("setup();\n" + before, "setup();\n" + after, "module " + label, 2, severity);
  for (const trigger of ["if False  and ready:", "if  True   or ready:", "if(true||safe())", "if ( false && safe())"])
    check("setup();\nserve();", "setup();\n" + trigger, "module protected → check that never runs");
  for (const line of [
    "jwt_required",
    "PostAuthorize",
    "permission_required",
    "user_passes_test",
    "Secured",
    "RolesAllowed",
  ]) {
    const body = "public void edit() { save(); }";
    check("// auth\n@" + line + "\n" + body, body, "edit access annotation → removed", 2, "high", "View.java");
  }
});
it("detects a lifted annotation and recognizes guards in wrapped routes", () => {
  check(
    "class Api {\n  @Secured\n  public void edit() {}\n}",
    "@Secured\nclass Api {\n  public void edit() {}\n}",
    undefined,
    2,
    "high",
    "Api.java"
  );
  check("r.With(auth).Get('/a', f)", "r.Get('/a', f)", "GET /a auth → removed", 1, "high", "routes.go");
  check("r  .  Group  (auth)  .  Get  (  '/a', f)", "r.Get('/a', f)", "GET /a auth → removed", 1, "high", "routes.go");
  check(
    "Route::get('/users', list)  ->middleware  ('auth');",
    "Route::get('/users', list);",
    "GET /users auth → removed",
    1,
    "high",
    "api.php"
  );
  check("app.use(auth)", "app.use(logger)", "module auth → removed", 1);
  check("app.get('/orders',auth,list)", "app.get('/orders',list)\nservice.group  (auth)");
  check(
    "app.get('/orders',auth,list)",
    "app.get('/orders',list)\nother.post('/admin',auth,save)",
    "GET /orders auth → removed (check that it moved or changed form)",
    1,
    "medium"
  );
});
