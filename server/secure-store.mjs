import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ensureDir, readJson, writeJsonAtomic } from "./util.mjs";

/**
 * Credentials never leave this store in clear text. Electron's safeStorage uses
 * DPAPI on Windows, Keychain on macOS and libsecret on Linux. The AES fallback
 * exists only for development and headless servers where Electron is absent.
 */
export function createSecureStore({ dir, safeStorage = null, logger = null }) {
  ensureDir(dir);
  const keyFile = path.join(dir, "secure.key");

  function readKey() {
    try {
      return Buffer.from(fs.readFileSync(keyFile, "utf8"), "base64");
    } catch {
      const key = crypto.randomBytes(32);
      fs.writeFileSync(keyFile, key.toString("base64"), { mode: 0o600 });
      return key;
    }
  }

  const key = readKey();

  function encryptAes(value) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const enc = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString("base64");
  }

  function decryptAes(payload) {
    const buf = Buffer.from(payload, "base64");
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const data = buf.subarray(28);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8"));
  }

  function canUseOsStore() {
    try {
      if (!safeStorage?.isEncryptionAvailable?.()) return false;
      if (safeStorage.getSelectedStorageBackend?.() === "basic_text") return false;
      return true;
    } catch {
      return false;
    }
  }

  function fileFor(name) {
    return path.join(dir, `${name.replace(/[^a-zA-Z0-9_.-]/g, "_")}.json`);
  }

  return {
    mode: canUseOsStore() ? "os" : "aes-gcm",
    get(name, fallback = null) {
      const envelope = readJson(fileFor(name), null);
      if (!envelope) return fallback;
      try {
        if (envelope.mode === "os") {
          const plain = safeStorage.decryptString(Buffer.from(envelope.data, "base64"));
          return JSON.parse(plain);
        }
        return decryptAes(envelope.data);
      } catch (err) {
        logger?.warn?.({ err, name }, "secure store decrypt failed");
        return fallback;
      }
    },
    set(name, value) {
      const envelope = canUseOsStore()
        ? {
            v: 1,
            mode: "os",
            data: safeStorage.encryptString(JSON.stringify(value)).toString("base64"),
          }
        : { v: 1, mode: "aes", data: encryptAes(value) };
      writeJsonAtomic(fileFor(name), envelope);
      try {
        fs.chmodSync(fileFor(name), 0o600);
      } catch {
        // Windows does not use POSIX modes.
      }
    },
    delete(name) {
      try {
        fs.unlinkSync(fileFor(name));
      } catch {
        // Already absent.
      }
    },
    has(name) {
      return fs.existsSync(fileFor(name));
    },
  };
}
