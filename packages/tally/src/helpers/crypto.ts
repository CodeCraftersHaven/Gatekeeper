import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const KEY_VERSION = "v1";
const KEY_IV_BYTES = 12;

/** Validates a 64 character hex AES-256 key. */
export function parseTallyEncryptionKey(hexKey: string): Buffer {
    const key = hexKey.trim();
    if (!/^[\da-fA-F]{64}$/.test(key)) {
        throw new Error(
            "Saved Tally keys are unavailable until TALLY_ENCRYPTION_KEY is configured as 64 hexadecimal characters.",
        );
    }

    return Buffer.from(key, "hex");
}

export function encryptTallyKey(apiKey: string, hexKey: string): string {
    const key = parseTallyEncryptionKey(hexKey);
    const iv = randomBytes(KEY_IV_BYTES);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const ciphertext = Buffer.concat([
        cipher.update(apiKey.trim(), "utf8"),
        cipher.final(),
    ]);

    return [
        KEY_VERSION,
        iv.toString("base64url"),
        cipher.getAuthTag().toString("base64url"),
        ciphertext.toString("base64url"),
    ].join(".");
}

export function decryptTallyKey(encrypted: string, hexKey: string): string {
    const [version, encodedIv, encodedTag, encodedCiphertext, ...extra] = encrypted.split(".");
    if (
        version !== KEY_VERSION ||
        !encodedIv ||
        !encodedTag ||
        encodedCiphertext === undefined ||
        extra.length > 0
    ) {
        throw new Error("Saved Tally API key has an unsupported encrypted format.");
    }

    const key = parseTallyEncryptionKey(hexKey);
    try {
        const decipher = createDecipheriv(
            "aes-256-gcm",
            key,
            Buffer.from(encodedIv, "base64url"),
        );
        decipher.setAuthTag(Buffer.from(encodedTag, "base64url"));
        return Buffer.concat([
            decipher.update(Buffer.from(encodedCiphertext, "base64url")),
            decipher.final(),
        ]).toString("utf8");
    } catch {
        throw new Error(
            "Saved Tally API key could not be decrypted. Save a replacement with `/tally-key save`.",
        );
    }
}
