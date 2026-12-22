/**
 * Python's `json.dumps(value, indent=N)` (ensure_ascii, the default separators), so a file the page writes is byte
 * for byte the file jtx-remote writes (bank.json). Integers, strings, booleans, null, arrays and plain objects.
 */
function pyStr(s: string): string {
  return JSON.stringify(s).replace(/[^\x20-\x7e]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}

export function pyJson(v: unknown, indent = 1, level = 0): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") {
    if (!Number.isInteger(v)) throw new TypeError("pyJson: integers only");
    return String(v);
  }
  if (typeof v === "string") return pyStr(v);
  const pad = (n: number) => " ".repeat(indent * n);
  if (Array.isArray(v)) {
    if (!v.length) return "[]";
    return "[\n" + v.map((x) => pad(level + 1) + pyJson(x, indent, level + 1)).join(",\n") + "\n" + pad(level) + "]";
  }
  const entries = Object.entries(v as Record<string, unknown>);
  if (!entries.length) return "{}";
  return (
    "{\n" +
    entries.map(([k, x]) => `${pad(level + 1)}${pyStr(k)}: ${pyJson(x, indent, level + 1)}`).join(",\n") +
    "\n" +
    pad(level) +
    "}"
  );
}

/** Python's repr() of a str (single quotes unless it holds one and no double quote). */
export function pyRepr(s: string): string {
  const q = s.includes("'") && !s.includes('"') ? '"' : "'";
  return q + s.replace(/\\/g, "\\\\").replace(new RegExp(q, "g"), "\\" + q).replace(/\n/g, "\\n").replace(/\t/g, "\\t") + q;
}

/** Python's repr() of a list of ints: [1, 2, 3]. */
export function pyList(xs: number[]): string {
  return "[" + xs.join(", ") + "]";
}
