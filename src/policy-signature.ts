/**
 * Ed25519 signature verification for managed enterprise policy bundles using
 * Node's built-in `node:crypto` (zero external native dependencies).
 * @module dsh-permission-rules/policy-signature
 */

import { sign, verify } from 'node:crypto'

/**
 * Sign a managed policy document with an Ed25519 private key (PEM).
 * @param policyContent - raw UTF-8 policy text or bytes.
 * @param privateKeyPem - PEM-encoded Ed25519 private key.
 * @returns base64-encoded Ed25519 signature.
 */
export function signManagedPolicy(policyContent: string | Uint8Array, privateKeyPem: string): string {
  const data = typeof policyContent === 'string' ? Buffer.from(policyContent, 'utf8') : Buffer.from(policyContent)
  return sign(null, data, privateKeyPem).toString('base64')
}

/**
 * Verify a managed policy document's detached Ed25519 signature.
 * Fails closed (`false`) on malformed keys, malformed base64, or signature mismatch.
 * @param policyContent - raw UTF-8 policy text or bytes.
 * @param signatureBase64 - base64-encoded Ed25519 signature.
 * @param publicKeyPem - PEM-encoded Ed25519 public key.
 * @returns true iff the Ed25519 signature is cryptographically valid.
 */
export function verifyManagedPolicySignature(
  policyContent: string | Uint8Array,
  signatureBase64: string,
  publicKeyPem: string,
): boolean {
  const trimmed = signatureBase64.trim()
  if (trimmed.length === 0) return false
  try {
    const data = typeof policyContent === 'string' ? Buffer.from(policyContent, 'utf8') : Buffer.from(policyContent)
    const signature = Buffer.from(trimmed, 'base64')
    if (signature.length === 0) return false
    return verify(null, data, publicKeyPem, signature)
  } catch {
    return false
  }
}
