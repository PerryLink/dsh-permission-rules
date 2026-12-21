/**
 * Ed25519 signature verification for managed enterprise policy bundles using
 * Node's built-in `node:crypto` (zero external native dependencies).
 * @module dsh-permission-rules/policy-signature
 */
/**
 * Sign a managed policy document with an Ed25519 private key (PEM).
 * @param policyContent - raw UTF-8 policy text or bytes.
 * @param privateKeyPem - PEM-encoded Ed25519 private key.
 * @returns base64-encoded Ed25519 signature.
 */
export declare function signManagedPolicy(policyContent: string | Uint8Array, privateKeyPem: string): string;
/**
 * Verify a managed policy document's detached Ed25519 signature.
 * Fails closed (`false`) on malformed keys, malformed base64, or signature mismatch.
 * @param policyContent - raw UTF-8 policy text or bytes.
 * @param signatureBase64 - base64-encoded Ed25519 signature.
 * @param publicKeyPem - PEM-encoded Ed25519 public key.
 * @returns true iff the Ed25519 signature is cryptographically valid.
 */
export declare function verifyManagedPolicySignature(policyContent: string | Uint8Array, signatureBase64: string, publicKeyPem: string): boolean;
//# sourceMappingURL=policy-signature.d.ts.map