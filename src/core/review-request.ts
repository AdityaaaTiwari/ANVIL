/** Only used after the request-flow engine has established an origin. */
export const requestRules = [
  {
    id: "ANVIL-R014",
    title: "A request chooses a file path",
    recommendation:
      "Use path.basename, secure_filename or filepath.Base for a file name. Resolve the path and check that it stays inside the allowed folder.",
  },
  {
    id: "ANVIL-R015",
    title: "A request chooses the server to contact",
    recommendation:
      "Build the URL from a fixed host and encode the path with encodeURIComponent or urllib.parse.quote. Check redirects against an allowlist.",
  },
  {
    id: "ANVIL-R016",
    title: "Request text is sent as HTML",
    recommendation:
      "Escape the value with html.escape or htmlspecialchars, use an escaping template, or send data with res.json.",
  },
  {
    id: "ANVIL-R017",
    title: "Request data goes to an unsafe object loader",
    recommendation:
      "Use yaml.safe_load for YAML, and a data-only format such as JSON instead of pickle, Marshal or Java serialization.",
  },
];

interface Sink {
  path?: RegExp;
  url?: RegExp;
  html?: RegExp;
  loader?: RegExp;
}

const java: Sink = {
  path: /\b(?:Files\.(?:readString|readAllBytes|write|writeString|newInputStream|newOutputStream)|FileInputStream|FileOutputStream|FileReader|FileWriter|FileCopyUtils\.copyToByteArray|FileUtils\.(?:readFileToString|readFileToByteArray|writeStringToFile))\s*\(/g,
  url: /\b(?:new\s+URL|RestTemplate\.getForObject|restTemplate\.getForObject)\s*\(/g,
  html: /\b(?:response|resp)\.getWriter\(\)\.(?:write|print|println)\s*\(/g,
  loader: /\bObjectInputStream\s*\(/g,
};

export const requestSinks: Record<string, Sink> = {
  ".java": java,
  ".kt": java,
  ".kts": java,
  ".js": {
    path: /\b(?:readFile(?:Sync)?|writeFile(?:Sync)?|appendFile(?:Sync)?|createReadStream|createWriteStream|sendFile|download)\s*\(/g,
    url: /(?:(?<![.\w$])(?:(?:window|globalThis|self|undici)\.)?fetch|\b(?:axios(?:\.(?:get|post|put|delete|patch|head|request))?|(?:needle|superagent|undici)\.(?:get|post|put|request|head)|got(?:\.(?:get|post|stream))?|https?\.(?:get|request)))\s*\(/g,
    html: /\b(?:res|response|reply)(?:\.(?:status|type|set|header|contentType)\([^()]*\))*\.(?:send|write|end)\s*\(/g,
  },
  ".py": {
    path: /(?<![\w.])(?:open|send_file)\s*\(/g,
    url: /\b(?:requests\.(?:get|post|put|delete|patch)|httpx\.(?:get|post)|urlopen)\s*\(/g,
    html: /\b(?:HttpResponse|HTMLResponse|Response)\s*\(/g,
    loader:
      /\b(?:yaml\.(?:load|load_all|unsafe_load|unsafe_load_all)|(?:c?[pP]ickle|dill|marshal|jsonpickle)\.(?:loads?|decode))\s*\(/g,
  },
  ".go": {
    path: /\b(?:(?:os|ioutil)\.(?:ReadFile|WriteFile|Open|OpenFile|Create)|c\.File)\s*\(/g,
    url: /\bhttp\.(?:Get|Post|Head)\s*\(/g,
  },
  ".rb": {
    path: /\b(?:File\.(?:read|write|open|binread)|IO\.read|send_file)\s*\(/g,
    url: /\b(?:URI\.open|Net::HTTP\.get)\s*\(/g,
    loader: /\bMarshal\.load\s*\(/g,
  },
  ".php": {
    path: /\b(?:file_get_contents|file_put_contents|readfile|fopen|include(?:_once)?|require(?:_once)?)\s*\(/g,
    url: /\bcurl_init\s*\(/g,
  },
  ".cs": {
    path: /\bFile\.(?:ReadAllText|ReadAllBytes|WriteAllText|WriteAllBytes|OpenRead)\s*\(/g,
    url: /\b(?:client|httpClient)\.(?:GetAsync|GetStringAsync|PostAsync)\s*\(/g,
    html: /\bResponse\.Write(?:Async)?\s*\(/g,
  },
};

// A literal authority ending before the first interpolation cannot be selected by the request.
export const fixedHost = /^(?:f)?["'\x60]https?:\/\/[a-z0-9.-]+(?::\d+)?(?:["'\x60]\s*\+\s*["'\x60])?[/?#]/i;
