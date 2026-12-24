/** Encodings and hashes for the encode plugin. Pure, DOM-free (Web Crypto is in both the view and the test runner). */
import { escapeHtml } from "../../shared/encode";

/** Base64 of the text's UTF-8 bytes. */
export function base64Encode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Text from Base64 (standard or URL-safe, padding optional) of UTF-8 bytes. */
export function base64Decode(encoded: string): string {
  let clean = encoded.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) throw new Error("That is not Base64");
  while (clean.length % 4) clean += "=";
  const binary = atob(clean);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export function urlEncode(text: string): string {
  return encodeURIComponent(text);
}

export function urlDecode(text: string): string {
  try {
    return decodeURIComponent(text.replace(/\+/g, " "));
  } catch {
    throw new Error("That is not URL-encoded text");
  }
}

export function htmlEscape(text: string): string {
  return escapeHtml(text).replace(/'/g, "&#39;");
}

async function digest(algorithm: "SHA-1" | "SHA-256" | "SHA-512", text: string): Promise<string> {
  const hash = await crypto.subtle.digest(algorithm, new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Hex SHA-256 of the text's UTF-8 bytes. */
export function sha256(text: string): Promise<string> {
  return digest("SHA-256", text);
}

export function sha1(text: string): Promise<string> {
  return digest("SHA-1", text);
}

export function sha512(text: string): Promise<string> {
  return digest("SHA-512", text);
}
