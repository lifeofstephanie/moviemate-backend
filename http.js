export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function check(condition, message, status = 400) {
  if (!condition) throw new ApiError(status, message);
}

export async function readBody(req, limit) {
  check(req.headers["content-type"]?.split(";")[0] === "application/json", "Expected JSON.", 415);
  check(!(Number(req.headers["content-length"]) > limit), "The upload is too large.", 413);
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    check(length <= limit, "The upload is too large.", 413);
    chunks.push(chunk);
  }
  let data;
  try { data = JSON.parse(Buffer.concat(chunks).toString()); }
  catch { throw new ApiError(400, "Invalid JSON."); }
  check(data && typeof data === "object" && !Array.isArray(data), "Expected a JSON object.");
  return data;
}

export function send(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}
