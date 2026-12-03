import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function mailVault(directory, hasAccounts) {
  const path = join(directory, "imap-key.bin");
  let privateKey;
  function key(create = false) {
    if (privateKey) return privateKey;
    try {
      const stat = lstatSync(path);
      if (!stat.isFile() || (stat.mode & 0o077) || stat.size !== 32) throw Error("mail_credentials_unavailable");
      privateKey = readFileSync(path);
    } catch (error) {
      if (error.code !== "ENOENT" || !create || hasAccounts()) throw Error("mail_credentials_unavailable");
      const generated = randomBytes(32);
      writeFileSync(path, generated, { flag: "wx", mode: 0o600 });
      privateKey = generated;
    }
    return privateKey;
  }
  return {
    seal(id, text) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key(true), iv);
      cipher.setAAD(Buffer.from(id));
      const value = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
      return [iv, cipher.getAuthTag(), value].map(item => item.toString("base64url")).join(".");
    },
    open(id, value) {
      try {
        const [iv, tag, bytes] = value.split(".").map(item => Buffer.from(item, "base64url"));
        const cipher = createDecipheriv("aes-256-gcm", key(), iv);
        cipher.setAAD(Buffer.from(id));
        cipher.setAuthTag(tag);
        return Buffer.concat([cipher.update(bytes), cipher.final()]).toString("utf8");
      } catch { throw Error("mail_credentials_unavailable"); }
    },
  };
}
