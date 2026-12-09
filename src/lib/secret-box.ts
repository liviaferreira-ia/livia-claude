import "server-only";

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

// Criptografia própria para segredos guardados no banco (autorização do Google de cada
// professor, chave do cliente OAuth). Se o banco vazar, o segredo não serve sem a chave,
// que fica só no servidor: variável SECRET_BOX_KEY ou arquivo .secret-box-key na raiz do
// app (fora de public_html, não é servido pela web). AES-256-GCM, chave de 32 bytes em base64.
//
// O "contexto" amarra o segredo ao lugar dele (ex.: a autorização de um professor): um
// valor copiado para a linha de outra pessoa não abre.

const PREFIX = "enc:v1:";
const KEY_FILE = ".secret-box-key";

let cachedKey: Buffer | null = null;

function loadKey(): Buffer {
  if (cachedKey) return cachedKey;
  let raw = process.env.SECRET_BOX_KEY?.trim() ?? "";
  if (!raw) {
    try {
      raw = readFileSync(path.join(process.cwd(), KEY_FILE), "utf8").trim();
    } catch {
      raw = "";
    }
  }
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new Error("Chave de criptografia do servidor ausente ou inválida (SECRET_BOX_KEY / .secret-box-key).");
  }
  cachedKey = key;
  return key;
}

export function isSealed(value: string | null | undefined) {
  return typeof value === "string" && value.startsWith(PREFIX);
}

export function sealSecret(plain: string, context: string): string {
  const key = loadKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return PREFIX + Buffer.concat([iv, tag, body]).toString("base64");
}

/** Abre um segredo guardado. Valor antigo, ainda sem criptografia, volta como está (até ser cifrado). */
export function openSecret(stored: string, context: string): string {
  if (!isSealed(stored)) return stored;
  const raw = Buffer.from(stored.slice(PREFIX.length), "base64");
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const body = raw.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", loadKey(), iv);
  decipher.setAAD(Buffer.from(context, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
}

export const tokenContext = (teacherId: string) => `teacher_google_connections:${teacherId}`;
export const appSecretContext = (key: string) => `app_secrets:${key}`;
