const PART_SIZE = 16 * 1024 * 1024;
const MAX_VIDEO_SIZE = 200 * 1024 * 1024;
const MAX_VIDEO_SECONDS = 120;
const TICKET_TTL_SECONDS = 30 * 60;
const encoder = new TextEncoder();

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers }
  });
}

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Expose-Headers": "Accept-Ranges, Content-Range, Content-Length, ETag",
    "Access-Control-Max-Age": "86400"
  };
}

function b64url(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromB64url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function ticketFor(payload, secret) {
  const body = b64url(encoder.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
  return body + "." + b64url(signature);
}

async function readTicket(value, secret) {
  const [body, signature, extra] = String(value || "").split(".");
  if (!body || !signature || extra) return null;
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("HMAC", key, fromB64url(signature), encoder.encode(body));
  if (!valid) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    return payload.exp > Math.floor(Date.now() / 1000) ? payload : null;
  } catch (_error) {
    return null;
  }
}

function signedBrokerRequest(request, env) {
  return Boolean(env.BROKER_SECRET) && request.headers.get("X-Index-Broker") === env.BROKER_SECRET;
}

async function beginUpload(request, env) {
  if (!signedBrokerRequest(request, env)) return json({ ok: false, erro: "Não autorizado." }, 403);
  if (!env.UPLOAD_TICKET_SECRET) return json({ ok: false, erro: "O Worker não está configurado para emitir tickets." }, 503);
  const body = await request.json();
  const size = Number(body.tamanho);
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_VIDEO_SIZE) {
    return json({ ok: false, erro: "O vídeo deve ter até 200 MB." }, 400);
  }
  if (body.mime !== "video/mp4") return json({ ok: false, erro: "Formato não aceito. Use MP4." }, 400);

  const key = "videos/" + crypto.randomUUID() + ".mp4";
  const upload = await env.VIDEOS.createMultipartUpload(key, {
    httpMetadata: { contentType: "video/mp4", cacheControl: "public, max-age=31536000, immutable" }
  });
  const expires = Math.floor(Date.now() / 1000) + TICKET_TTL_SECONDS;
  const ticket = await ticketFor({ key, uploadId: upload.uploadId, size, exp: expires }, env.UPLOAD_TICKET_SECRET);
  return json({ ok: true, key, uploadId: upload.uploadId, ticket, partSize: PART_SIZE, expires });
}

async function uploadPart(request, env, ticketValue, partValue) {
  if (!env.UPLOAD_TICKET_SECRET) return json({ ok: false, erro: "O Worker não está configurado." }, 503, corsHeaders());
  const ticket = await readTicket(ticketValue, env.UPLOAD_TICKET_SECRET);
  const partNumber = Number(partValue);
  if (!ticket || !/^videos\/[0-9a-f-]{36}\.mp4$/i.test(ticket.key) || !ticket.uploadId || !Number.isSafeInteger(ticket.size)) {
    return json({ ok: false, erro: "Ticket de envio inválido ou expirado." }, 403, corsHeaders());
  }
  const totalParts = Math.ceil(ticket.size / PART_SIZE);
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > totalParts) {
    return json({ ok: false, erro: "Número de parte inválido." }, 400, corsHeaders());
  }
  if (!request.body) return json({ ok: false, erro: "Parte vazia." }, 400, corsHeaders());
  const bytes = await request.arrayBuffer();
  const expected = partNumber === totalParts ? ticket.size - PART_SIZE * (totalParts - 1) : PART_SIZE;
  if (bytes.byteLength !== expected) return json({ ok: false, erro: "O tamanho da parte não confere." }, 400, corsHeaders());
  const upload = env.VIDEOS.resumeMultipartUpload(ticket.key, ticket.uploadId);
  const part = await upload.uploadPart(partNumber, bytes);
  return json({ ok: true, partNumber, etag: part.etag }, 200, corsHeaders());
}

async function completeUpload(request, env) {
  if (!signedBrokerRequest(request, env)) return json({ ok: false, erro: "Não autorizado." }, 403);
  const body = await request.json();
  const key = String(body.key || "");
  const uploadId = String(body.uploadId || "");
  const size = Number(body.tamanho);
  const parts = Array.isArray(body.parts) ? body.parts : [];
  if (!/^videos\/[0-9a-f-]{36}\.mp4$/i.test(key) || !uploadId || !Number.isSafeInteger(size) || size < 1 || size > MAX_VIDEO_SIZE) {
    return json({ ok: false, erro: "Dados de conclusão inválidos." }, 400);
  }
  const totalParts = Math.ceil(size / PART_SIZE);
  if (parts.length !== totalParts || parts.some((part, index) => Number(part.partNumber) !== index + 1 || !/^[0-9a-f-]{16,128}$/i.test(String(part.etag || "").replaceAll('"', "")))) {
    return json({ ok: false, erro: "A lista de partes do vídeo está incompleta." }, 400);
  }
  const normalizedParts = parts.map((part) => ({ partNumber: Number(part.partNumber), etag: String(part.etag).replaceAll('"', "") }));
  const upload = env.VIDEOS.resumeMultipartUpload(key, uploadId);
  try {
    await upload.complete(normalizedParts);
  } catch (error) {
    // GAS can retry if saving the post row failed after R2 completed the upload.
    // Treat that retry as successful only when the final object matches the session.
    const alreadyCompleted = await env.VIDEOS.head(key);
    if (!alreadyCompleted || alreadyCompleted.size !== size || alreadyCompleted.httpMetadata?.contentType !== "video/mp4") throw error;
  }
  const object = await env.VIDEOS.head(key);
  if (!object || object.size !== size || object.httpMetadata?.contentType !== "video/mp4") {
    await env.VIDEOS.delete(key);
    return json({ ok: false, erro: "O arquivo salvo não corresponde ao envio." }, 400);
  }
  try {
    const duration = await inspectMp4Duration(env.VIDEOS, key, object.size);
    if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_VIDEO_SECONDS) {
      await env.VIDEOS.delete(key);
      return json({ ok: false, erro: "O vídeo precisa ser um MP4 válido de até 2 minutos." }, 400);
    }
    return json({ ok: true, key, size: object.size, duration });
  } catch (_error) {
    await env.VIDEOS.delete(key);
    return json({ ok: false, erro: "Não foi possível validar a duração do MP4." }, 400);
  }
}

async function deleteVideo(request, env) {
  if (!signedBrokerRequest(request, env)) return json({ ok: false, erro: "Não autorizado." }, 403);
  const body = await request.json();
  const key = String(body.key || "");
  if (!/^videos\/[0-9a-f-]{36}\.mp4$/i.test(key)) return json({ ok: false, erro: "Identificador de vídeo inválido." }, 400);
  await env.VIDEOS.delete(key);
  return json({ ok: true });
}

async function readRange(bucket, key, offset, length) {
  const object = await bucket.get(key, { range: { offset, length } });
  if (!object) throw new Error("Arquivo não encontrado.");
  return new Uint8Array(await object.arrayBuffer());
}

function readU32(bytes, offset) {
  return bytes[offset] * 16777216 + bytes[offset + 1] * 65536 + bytes[offset + 2] * 256 + bytes[offset + 3];
}

async function inspectMp4Duration(bucket, key, fileSize) {
  let position = 0;
  let foundFtyp = false;
  let steps = 0;
  while (position + 8 <= fileSize && steps++ < 4096) {
    const header = await readRange(bucket, key, position, Math.min(16, fileSize - position));
    let size = readU32(header, 0);
    const type = String.fromCharCode(...header.slice(4, 8));
    let headerSize = 8;
    if (size === 1) {
      if (header.length < 16) throw new Error("Cabeçalho MP4 truncado.");
      size = readU32(header, 8) * 4294967296 + readU32(header, 12);
      headerSize = 16;
    } else if (size === 0) size = fileSize - position;
    if (!Number.isSafeInteger(size) || size < headerSize || position + size > fileSize) throw new Error("Caixa MP4 inválida.");
    if (position === 0 && type !== "ftyp") throw new Error("Arquivo sem caixa ftyp.");
    if (type === "ftyp") foundFtyp = true;
    if (type === "moov") {
      let child = position + headerSize;
      const moovEnd = position + size;
      let childSteps = 0;
      while (child + 8 <= moovEnd && childSteps++ < 4096) {
        const childHeader = await readRange(bucket, key, child, Math.min(16, moovEnd - child));
        let childSize = readU32(childHeader, 0);
        const childType = String.fromCharCode(...childHeader.slice(4, 8));
        let childHeaderSize = 8;
        if (childSize === 1) {
          if (childHeader.length < 16) throw new Error("Cabeçalho mvhd truncado.");
          childSize = readU32(childHeader, 8) * 4294967296 + readU32(childHeader, 12);
          childHeaderSize = 16;
        } else if (childSize === 0) childSize = moovEnd - child;
        if (!Number.isSafeInteger(childSize) || childSize < childHeaderSize || child + childSize > moovEnd) throw new Error("Caixa moov inválida.");
        if (childType === "mvhd") {
          const info = await readRange(bucket, key, child + childHeaderSize, Math.min(32, childSize - childHeaderSize));
          const version = info[0];
          if (version === 0 && info.length >= 20) return readU32(info, 16) / readU32(info, 12);
          if (version === 1 && info.length >= 32) {
            const duration = readU32(info, 24) * 4294967296 + readU32(info, 28);
            return duration / readU32(info, 20);
          }
          throw new Error("Duração MP4 inválida.");
        }
        child += childSize;
      }
      throw new Error("O MP4 não contém mvhd.");
    }
    position += size;
  }
  if (!foundFtyp || steps >= 4096) throw new Error("Estrutura MP4 inválida.");
  throw new Error("O MP4 não contém moov.");
}

async function serveVideo(request, env, key) {
  if (!/^videos\/[0-9a-f-]{36}\.mp4$/i.test(key)) return new Response("Não encontrado.", { status: 404, headers: corsHeaders() });
  let object;
  try {
    const rangeHeaders = request.headers.has("If-Range") ? undefined : request.headers;
    object = request.method === "HEAD"
      ? await env.VIDEOS.head(key)
      : await env.VIDEOS.get(key, { range: rangeHeaders });
  } catch (error) {
    if (error instanceof Error && error.message.endsWith("(10039)")) {
      const head = await env.VIDEOS.head(key);
      return new Response("Intervalo fora do arquivo.", { status: 416, headers: { ...corsHeaders(), "Content-Range": "bytes */" + (head?.size || 0) } });
    }
    throw error;
  }
  if (!object) return new Response("Não encontrado.", { status: 404, headers: corsHeaders() });
  const headers = new Headers(corsHeaders());
  if (request.method === "HEAD") {
    headers.set("Content-Type", object.httpMetadata?.contentType || "video/mp4");
    headers.set("Content-Length", String(object.size));
    headers.set("Accept-Ranges", "bytes");
    headers.set("ETag", object.httpEtag);
    return new Response(null, { headers });
  }
  object.writeHttpMetadata(headers);
  headers.set("Content-Type", "video/mp4");
  headers.set("Accept-Ranges", "bytes");
  headers.set("ETag", object.httpEtag);
  const range = object.range;
  if (range && typeof range.offset === "number" && typeof range.length === "number" && range.length > 0 && range.length < object.size) {
    headers.set("Content-Range", "bytes " + range.offset + "-" + (range.offset + range.length - 1) + "/" + object.size);
    return new Response(object.body, { status: 206, headers });
  }
  return new Response(object.body, { headers });
}

export default {
  async fetch(request, env) {
    try {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders() });
      const url = new URL(request.url);
      if (url.pathname === "/internal/uploads/start" && request.method === "POST") return beginUpload(request, env);
      if (url.pathname === "/internal/uploads/complete" && request.method === "POST") return completeUpload(request, env);
      if (url.pathname === "/internal/videos/delete" && request.method === "POST") return deleteVideo(request, env);
      if (url.pathname.startsWith("/upload/") && request.method === "PUT") {
        const [, , ticket, partNumber] = url.pathname.split("/");
        return uploadPart(request, env, ticket, partNumber);
      }
      if (url.pathname.startsWith("/v/") && ["GET", "HEAD"].includes(request.method)) {
        return serveVideo(request, env, decodeURIComponent(url.pathname.slice(3)));
      }
      return new Response("Não encontrado.", { status: 404 });
    } catch (_error) {
      return json({ ok: false, erro: "O Worker não conseguiu concluir a solicitação." }, 500, corsHeaders());
    }
  }
};
